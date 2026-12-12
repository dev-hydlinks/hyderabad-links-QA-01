using System.Data;
using System.Security.Claims;
using BusinessDirectory.Api.Auth;
using BusinessDirectory.Api.Data;
using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Endpoints;

/// <summary>
/// Roles and what they may do, under /api/v1/super-admin/roles.
///
/// <para>
/// Until this file there were two roles, both written by a reference seed, and the only thing a
/// super admin could change was which of them an account held. A platform with one moderator who
/// should see the queue and nothing else had no way to express that.
/// </para>
///
/// <para>
/// <b>Revoking is the part that needed a database change.</b> `R003_roles_permissions.sql` re-runs
/// on every deployment and grants "unless already present", which cannot tell a permission nobody
/// has thought about from one a super admin deliberately took away -- so every revocation came back
/// silently. S0043 adds `role_permission_revocations`, the seed skips what is tombstoned, and
/// <see cref="SetPermissions"/> writes and clears those tombstones in the same transaction as the
/// grant itself, so the two can never disagree.
/// </para>
///
/// <para>
/// <b>What a permission still cannot do.</b> Nothing here changes the surface rule:
/// <see cref="AdminAccess.Authorize"/> refuses a super-admin-only code on /api/v1/admin even to an
/// account that holds it, so putting <c>listings.edit</c> on a custom role does not make it usable
/// with an admin token. What it does do is make the holder eligible for the super-admin token --
/// see the warning on <c>admins.manage</c> below -- which is why this screen says so rather than
/// leaving it to be discovered.
/// </para>
/// </summary>
public static class SuperAdminRoleEndpoints
{
    public const int MaxNameLength = 120;
    public const int MaxDescriptionLength = 400;

    /// <summary>One permission, as the screen that assigns it needs to understand it.</summary>
    public sealed record PermissionDto(
        string Code,
        string Description,
        /// <summary>"admin" or "super_admin": which surface may check it (<see cref="AdminPermissions"/>).</summary>
        string Surface,
        /// <summary>
        /// True for <c>admins.manage</c> alone. An account holding it is issued a super-admin token
        /// at sign-in, so granting it through a custom role makes that account a super admin in
        /// everything but name. Said here so the screen can say it out loud.
        /// </summary>
        bool GrantsSuperAdmin,
        /// <summary>True when no endpoint checks it any more, so nobody grants it by accident.</summary>
        bool Obsolete);

    public sealed record CreateRoleRequest(string? Name, string? Description, string[]? Permissions);

    public sealed record UpdateRoleRequest(string? Name, string? Description);

    public sealed record PermissionsRequest(string[]? Permissions);

    public sealed record CreatedRoleDto(string Slug);

    public static RouteGroupBuilder MapSuperAdminRoleEndpoints(this RouteGroupBuilder super)
    {
        super.MapGet("/permissions", ListPermissions);
        super.MapPost("/roles", CreateRole);
        super.MapPut("/roles/{slug}", UpdateRole);
        super.MapPut("/roles/{slug}/permissions", SetPermissions);
        return super;
    }

    private static async Task<(AdminIdentity? Admin, IResult? Refusal)> Gate(
        ClaimsPrincipal principal, SqlDatabase db, CancellationToken ct)
    {
        var admin = await AdminAccess.Load(db, principal, ct);
        if (admin is null)
        {
            return (null, Results.Unauthorized());
        }
        return (admin, AdminAccess.AuthorizeSuper(admin, AdminPermissions.AdminsManage));
    }

    /// <summary>
    /// A role slug from the name somebody typed: lower case, words joined by underscores, nothing
    /// else kept. The format is the one `roles_slug_format` enforces (S0003) -- it must start with a
    /// letter and hold only letters, digits and underscores -- so a name that cannot produce one is
    /// refused here with a sentence rather than at the constraint with an error number.
    /// </summary>
    public static string SlugFor(string name)
    {
        var slug = new string(name.ToLowerInvariant()
            .Select(c => char.IsAsciiLetterOrDigit(c) ? c : '_')
            .ToArray());

        while (slug.Contains("__", StringComparison.Ordinal))
        {
            slug = slug.Replace("__", "_", StringComparison.Ordinal);
        }

        slug = slug.Trim('_');
        return slug.Length > 60 ? slug[..60].TrimEnd('_') : slug;
    }

    // ---- what there is to grant -------------------------------------------------------------

    private static async Task<IResult> ListPermissions(
        ClaimsPrincipal principal, SqlDatabase db, CancellationToken ct)
    {
        var (_, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        /* Read from the table rather than from AdminPermissions, because the table is what a grant
           points at: a permission row that no constant names is still grantable and should be
           visible. The surface and the two flags come from the code, which is where that knowledge
           lives. */
        await using var command = db.CreateCommand(
            "SELECT code, description FROM dbo.permissions ORDER BY code");
        await using var reader = await command.ExecuteReaderAsync(ct);

        var items = new List<PermissionDto>();
        while (await reader.ReadAsync(ct))
        {
            var code = reader.GetString(0);
            items.Add(new PermissionDto(
                code,
                reader.GetString(1),
                AdminPermissions.IsAdminSurface(code) ? "admin" : "super_admin",
                code == AdminPermissions.AdminsManage,
                code == AdminPermissions.ListingsVerify));
        }

        return Results.Ok(items);
    }

    // ---- making and naming a role -------------------------------------------------------------

    private static async Task<IResult> CreateRole(
        CreateRoleRequest? request, ClaimsPrincipal principal, HttpContext http, SqlDatabase db,
        CancellationToken ct)
    {
        var (admin, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        var name = request?.Name?.Trim() ?? "";
        if (name.Length == 0)
        {
            return Fail("name", "Give the role a name.");
        }
        if (name.Length > MaxNameLength)
        {
            return Fail("name", $"A role name cannot be longer than {MaxNameLength} characters.");
        }

        var description = request?.Description?.Trim();
        if (description is { Length: > MaxDescriptionLength })
        {
            return Fail("description", $"Keep the description under {MaxDescriptionLength} characters.");
        }

        var slug = SlugFor(name);
        if (slug.Length == 0 || !char.IsAsciiLetterLower(slug[0]))
        {
            return Fail("name", "Use a name that starts with a letter, such as \"Moderator\".");
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        await using (var exists = new SqlCommand("SELECT 1 FROM dbo.roles WHERE slug = @slug", conn, tx))
        {
            exists.Parameters.AddWithValue("slug", slug);
            if (await exists.ExecuteScalarAsync(ct) is not null)
            {
                return Fail("name", "There is already a role with that name.");
            }
        }

        int roleId;
        await using (var insert = new SqlCommand(
            @"INSERT INTO dbo.roles (slug, name, description, is_system)
              OUTPUT INSERTED.id
              VALUES (@slug, @name, @description, 0)", conn, tx))
        {
            insert.Parameters.AddWithValue("slug", slug);
            insert.Parameters.AddWithValue("name", name);
            insert.Parameters.AddWithValue("description", (object?)description ?? DBNull.Value);
            roleId = (int)(await insert.ExecuteScalarAsync(ct))!;
        }

        var wanted = Clean(request?.Permissions);
        var resolved = await Resolve(conn, tx, wanted, ct);
        if (resolved.Unknown.Length > 0)
        {
            return Fail("permissions", $"Unknown permission: {string.Join(", ", resolved.Unknown)}.");
        }

        if (resolved.Ids.Count > 0)
        {
            await GrantAsync(conn, tx, roleId, resolved.Ids, ct);
        }

        await AuditLog.WriteAsync(
            conn, tx, admin!.Id, "role.created", "role", slug, http,
            new { name, permissions = wanted }, ct);
        await tx.CommitAsync(ct);

        return Results.Created($"/api/v1/super-admin/roles/{slug}", new CreatedRoleDto(slug));
    }

    /// <summary>
    /// Renames a role or rewrites its description. The slug never changes: it is what
    /// <c>admin_user_roles</c>, the seed and every assignment are keyed on, and renaming "Moderator"
    /// to "Reviewer" should not detach the people who hold it.
    /// </summary>
    private static async Task<IResult> UpdateRole(
        string slug, UpdateRoleRequest? request, ClaimsPrincipal principal, HttpContext http,
        SqlDatabase db, CancellationToken ct)
    {
        var (admin, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        var name = request?.Name?.Trim() ?? "";
        if (name.Length == 0)
        {
            return Fail("name", "Give the role a name.");
        }
        if (name.Length > MaxNameLength)
        {
            return Fail("name", $"A role name cannot be longer than {MaxNameLength} characters.");
        }

        var description = request?.Description?.Trim();
        if (description is { Length: > MaxDescriptionLength })
        {
            return Fail("description", $"Keep the description under {MaxDescriptionLength} characters.");
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);
        await using var update = new SqlCommand(
            @"UPDATE dbo.roles SET name = @name, description = @description WHERE slug = @slug;
              SELECT @@ROWCOUNT;", conn, tx);
        update.Parameters.AddWithValue("slug", slug);
        update.Parameters.AddWithValue("name", name);
        update.Parameters.AddWithValue("description", (object?)description ?? DBNull.Value);

        if ((int)(await update.ExecuteScalarAsync(ct) ?? 0) == 0)
        {
            return Results.NotFound(new { message = "No such role." });
        }

        await AuditLog.WriteAsync(
            conn, tx, admin!.Id, "role.renamed", "role", slug, http, new { name }, ct);
        await tx.CommitAsync(ct);
        return Results.NoContent();
    }

    // ---- what a role may do -------------------------------------------------------------------

    /// <summary>
    /// Replaces a role's permissions with the set given, and records every removal as a tombstone so
    /// the reference seed cannot grant it back.
    /// </summary>
    private static async Task<IResult> SetPermissions(
        string slug, PermissionsRequest? request, ClaimsPrincipal principal, HttpContext http,
        SqlDatabase db, CancellationToken ct)
    {
        var (admin, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        /* The super admin role is not editable here, and the reason is narrow: `admins.manage` is
           what issues a super-admin token at sign-in, and this very endpoint is gated on it.
           Narrowing that role is the one edit that can lock every remaining person out of the
           screen that would undo it. The seed honours a tombstone on it regardless, so a database
           repaired by hand still behaves -- this is a refusal in the panel, not a loophole. */
        if (string.Equals(slug, "super_admin", StringComparison.Ordinal))
        {
            return Results.Problem(
                "The super admin role holds everything by design. Make a custom role instead, and give people that.",
                statusCode: StatusCodes.Status409Conflict);
        }

        var wanted = Clean(request?.Permissions);

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        int roleId;
        await using (var find = new SqlCommand(
            "SELECT id FROM dbo.roles WITH (UPDLOCK, HOLDLOCK, ROWLOCK) WHERE slug = @slug", conn, tx))
        {
            find.Parameters.AddWithValue("slug", slug);
            if (await find.ExecuteScalarAsync(ct) is not int found)
            {
                return Results.NotFound(new { message = "No such role." });
            }
            roleId = found;
        }

        var resolved = await Resolve(conn, tx, wanted, ct);
        if (resolved.Unknown.Length > 0)
        {
            return Fail("permissions", $"Unknown permission: {string.Join(", ", resolved.Unknown)}.");
        }

        var held = new List<int>();
        await using (var current = new SqlCommand(
            "SELECT permission_id FROM dbo.role_permissions WHERE role_id = @role", conn, tx))
        {
            current.Parameters.AddWithValue("role", roleId);
            await using var reader = await current.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
            {
                held.Add(reader.GetInt32(0));
            }
        }

        var granting = resolved.Ids.Where(id => !held.Contains(id)).ToList();
        var revoking = held.Where(id => !resolved.Ids.Contains(id)).ToList();

        if (granting.Count == 0 && revoking.Count == 0)
        {
            await tx.CommitAsync(ct);
            return Results.NoContent();
        }

        /* Would anybody still be able to open this screen afterwards? Asked inside the transaction,
           against the rows as they are about to be. `admins.manage` is what issues a super-admin
           token, so taking it off the last role that confers it on an active account strands the
           platform exactly as removing the last super admin would -- and that case is already
           refused in SetRoles. The question is deliberately about people and not about roles: a
           role nobody holds may lose it freely. */
        if (revoking.Count > 0 && !wanted.Contains(AdminPermissions.AdminsManage))
        {
            await using var others = new SqlCommand(
                @"SELECT COUNT_BIG(*)
                  FROM dbo.admin_users au
                  JOIN dbo.admin_user_roles aur ON aur.admin_user_id = au.id
                  JOIN dbo.role_permissions rp ON rp.role_id = aur.role_id
                  JOIN dbo.permissions p ON p.id = rp.permission_id AND p.code = @code
                  WHERE au.status = 'active' AND aur.role_id <> @role", conn, tx);
            others.Parameters.AddWithValue("code", AdminPermissions.AdminsManage);
            others.Parameters.AddWithValue("role", roleId);

            var heldHere = held.Contains(
                resolved.Known.TryGetValue(AdminPermissions.AdminsManage, out var manageId) ? manageId : -1);
            if (heldHere && (long)(await others.ExecuteScalarAsync(ct))! == 0)
            {
                return Results.Problem(
                    "This is the only role that still lets anyone manage admins. Give that permission to another role first.",
                    statusCode: StatusCodes.Status409Conflict);
            }
        }

        if (revoking.Count > 0)
        {
            await using (var remove = new SqlCommand(
                @"DELETE FROM dbo.role_permissions
                  WHERE role_id = @role
                    AND permission_id IN (SELECT CAST(value AS int) FROM STRING_SPLIT(@ids, ','))", conn, tx))
            {
                remove.Parameters.AddWithValue("role", roleId);
                remove.Parameters.Add(new SqlParameter("ids", SqlDbType.NVarChar) { Value = string.Join(",", revoking) });
                await remove.ExecuteNonQueryAsync(ct);
            }

            // The tombstone. Without this row the next deployment grants it straight back.
            await using var tombstone = new SqlCommand(
                @"INSERT INTO dbo.role_permission_revocations (role_id, permission_id, revoked_by_admin_id)
                  SELECT @role, CAST(s.value AS int), @by
                  FROM STRING_SPLIT(@ids, ',') s
                  WHERE NOT EXISTS (
                      SELECT 1 FROM dbo.role_permission_revocations rev
                      WHERE rev.role_id = @role AND rev.permission_id = CAST(s.value AS int))", conn, tx);
            tombstone.Parameters.AddWithValue("role", roleId);
            tombstone.Parameters.AddWithValue("by", admin!.Id);
            tombstone.Parameters.Add(new SqlParameter("ids", SqlDbType.NVarChar) { Value = string.Join(",", revoking) });
            await tombstone.ExecuteNonQueryAsync(ct);
        }

        if (granting.Count > 0)
        {
            await GrantAsync(conn, tx, roleId, granting, ct);
        }

        await AuditLog.WriteAsync(
            conn, tx, admin!.Id, "role.permissions_changed", "role", slug, http,
            new
            {
                permissions = wanted,
                granted = resolved.Known.Where(kv => granting.Contains(kv.Value)).Select(kv => kv.Key).ToArray(),
                revoked = revoking.Count,
            }, ct);
        await tx.CommitAsync(ct);
        return Results.NoContent();
    }

    // ---- shared ------------------------------------------------------------------------------

    /// <summary>Grants the permissions, and clears any tombstone that said they were taken away.</summary>
    private static async Task GrantAsync(
        SqlConnection conn, SqlTransaction tx, int roleId, IReadOnlyCollection<int> permissionIds,
        CancellationToken ct)
    {
        var ids = string.Join(",", permissionIds);

        await using (var insert = new SqlCommand(
            @"INSERT INTO dbo.role_permissions (role_id, permission_id)
              SELECT @role, CAST(s.value AS int)
              FROM STRING_SPLIT(@ids, ',') s
              WHERE NOT EXISTS (
                  SELECT 1 FROM dbo.role_permissions rp
                  WHERE rp.role_id = @role AND rp.permission_id = CAST(s.value AS int))", conn, tx))
        {
            insert.Parameters.AddWithValue("role", roleId);
            insert.Parameters.Add(new SqlParameter("ids", SqlDbType.NVarChar) { Value = ids });
            await insert.ExecuteNonQueryAsync(ct);
        }

        /* Granting it back means it is no longer revoked. If the tombstone stayed, the row would
           survive here and the seed would still skip the pair -- harmless today, because the grant
           is already in place, and wrong the moment anyone reasons from the table. */
        await using var clear = new SqlCommand(
            @"DELETE FROM dbo.role_permission_revocations
              WHERE role_id = @role
                AND permission_id IN (SELECT CAST(value AS int) FROM STRING_SPLIT(@ids, ','))", conn, tx);
        clear.Parameters.AddWithValue("role", roleId);
        clear.Parameters.Add(new SqlParameter("ids", SqlDbType.NVarChar) { Value = ids });
        await clear.ExecuteNonQueryAsync(ct);
    }

    private static string[] Clean(string[]? codes) =>
        (codes ?? [])
            .Select(code => code?.Trim().ToLowerInvariant() ?? "")
            .Where(code => code.Length > 0)
            .Distinct(StringComparer.Ordinal)
            .ToArray();

    /// <summary>
    /// Turns permission codes into ids, and names the ones that do not exist. An unknown code is
    /// refused rather than dropped: silently ignoring a typo would save a role that does less than
    /// the screen says it does.
    /// </summary>
    private static async Task<(Dictionary<string, int> Known, List<int> Ids, string[] Unknown)> Resolve(
        SqlConnection conn, SqlTransaction tx, string[] codes, CancellationToken ct)
    {
        var known = new Dictionary<string, int>(StringComparer.Ordinal);
        if (codes.Length == 0)
        {
            return (known, [], []);
        }

        /* A permission code cannot contain a comma: `permissions_code_format` (S0003, fixed in
           S0010) allows only lower-case letters, underscores and dots. The same reasoning as
           SetRoles, and the same reason this is safe to split on. */
        await using var command = new SqlCommand(
            "SELECT p.code, p.id FROM dbo.permissions p JOIN STRING_SPLIT(@codes, ',') s ON s.value = p.code",
            conn, tx);
        command.Parameters.Add(new SqlParameter("codes", SqlDbType.NVarChar) { Value = string.Join(",", codes) });

        await using var reader = await command.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            known[reader.GetString(0)] = reader.GetInt32(1);
        }

        var unknown = codes.Where(code => !known.ContainsKey(code)).ToArray();
        return (known, [.. known.Values], unknown);
    }

    private static IResult Fail(string field, string message) =>
        Results.ValidationProblem(new Dictionary<string, string[]> { [field] = [message] });
}
