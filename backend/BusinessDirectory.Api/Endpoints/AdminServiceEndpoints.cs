using System.Data;
using System.Security.Claims;
using BusinessDirectory.Api.Auth;
using BusinessDirectory.Api.Data;
using BusinessDirectory.Api.Notifications;
using BusinessDirectory.Api.Services;
using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Endpoints;

/// <summary>
/// Answering owners who asked us for something, under /api/v1/admin/service-requests (S0044).
///
/// <para>
/// Gated on <c>services.manage</c>, which is an admin-surface permission: a request is somebody
/// waiting for a reply, and making every reply wait on a super admin is how a queue stops being
/// answered. It grants no authority over the listing -- accepting a promotion request does not put
/// anybody on the homepage, which stays <c>listings.feature</c> and super-admin only. Accepting is
/// a promise to talk to somebody, not an act on the directory.
/// </para>
///
/// <para>
/// Every change writes an audit row and notifies the owner through the same <see cref="Notifier"/>
/// every other notification uses. The note staff write is shown to the owner, so the endpoint
/// treats it as something a person will read rather than an internal comment -- there is no second,
/// private field, deliberately: one note that is known to be visible is safer than two where the
/// wrong one can be sent.
/// </para>
/// </summary>
public static class AdminServiceEndpoints
{
    public sealed record RequestDto(
        long Id,
        string ServiceKey,
        string ServiceName,
        long? ListingId,
        string? ListingName,
        long UserId,
        string? OwnerName,
        string? OwnerPhone,
        string Status,
        string? Note,
        string? AdminNote,
        string? HandledBy,
        DateTimeOffset CreatedAt,
        DateTimeOffset UpdatedAt);

    public sealed record DecisionRequest(string? Status, string? AdminNote);

    public static RouteGroupBuilder MapAdminServiceEndpoints(this RouteGroupBuilder admin)
    {
        var group = admin.MapGroup("/service-requests");
        group.MapGet("", List);
        group.MapPut("/{id:long}", Decide);
        return admin;
    }

    private static async Task<(AdminIdentity? Admin, IResult? Refusal)> Gate(
        ClaimsPrincipal principal, SqlDatabase db, CancellationToken ct)
    {
        var admin = await AdminAccess.Load(db, principal, ct);
        if (admin is null)
        {
            return (null, Results.Unauthorized());
        }
        return (admin, AdminAccess.Authorize(admin, AdminPermissions.ServicesManage));
    }

    /// <summary>
    /// The queue. Open requests first, because those are the ones somebody has to do something
    /// about; settled ones stay listed so a decision can be read back and changed.
    /// </summary>
    private static async Task<IResult> List(
        string? status, ClaimsPrincipal principal, SqlDatabase db, CancellationToken ct)
    {
        var (_, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        var filter = status?.Trim().ToLowerInvariant();
        if (filter is { Length: > 0 } && filter != "all" && !OwnerServices.Statuses.Contains(filter))
        {
            return Results.BadRequest(new { message = "That is not a status a request can hold." });
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var command = new SqlCommand(
            @"SELECT sr.id, sr.service_key, sr.listing_id, li.name, sr.user_id, u.name, u.phone_e164,
                     sr.status, sr.note, sr.admin_note, au.display_name, sr.created_at, sr.updated_at
              FROM dbo.service_requests sr
              LEFT JOIN dbo.listings li ON li.id = sr.listing_id
              JOIN dbo.users u ON u.id = sr.user_id
              LEFT JOIN dbo.admin_users au ON au.id = sr.handled_by_admin_id
              WHERE (@status IS NULL OR sr.status = @status)
              ORDER BY CASE WHEN sr.status IN ('new', 'in_review') THEN 0 ELSE 1 END,
                       sr.created_at DESC", conn);
        command.Parameters.AddWithValue(
            "status",
            filter is null or "" or "all" ? DBNull.Value : filter);

        var items = new List<RequestDto>();
        await using var reader = await command.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            var key = reader.GetString(1);
            items.Add(new RequestDto(
                reader.GetInt64(0),
                key,
                OwnerServices.Find(key)?.Name ?? key,
                reader.IsDBNull(2) ? null : reader.GetInt64(2),
                reader.IsDBNull(3) ? null : reader.GetString(3),
                reader.GetInt64(4),
                reader.IsDBNull(5) ? null : reader.GetString(5),
                reader.IsDBNull(6) ? null : reader.GetString(6),
                reader.GetString(7),
                reader.IsDBNull(8) ? null : reader.GetString(8),
                reader.IsDBNull(9) ? null : reader.GetString(9),
                reader.IsDBNull(10) ? null : reader.GetString(10),
                reader.GetDateTimeOffset(11),
                reader.GetDateTimeOffset(12)));
        }

        return Results.Ok(items);
    }

    private static async Task<IResult> Decide(
        long id, DecisionRequest? request, ClaimsPrincipal principal, HttpContext http, SqlDatabase db,
        Notifier notifier, CancellationToken ct)
    {
        var (admin, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        var status = request?.Status?.Trim().ToLowerInvariant() ?? "";
        if (!OwnerServices.StaffStatuses.Contains(status))
        {
            /* 'withdrawn' is deliberately not in this set. Changing your mind is the owner's to do,
               and staff recording it for them would put words in somebody's mouth. */
            return Results.ValidationProblem(new Dictionary<string, string[]>
            {
                ["status"] = ["Choose in review, accepted or declined."],
            });
        }

        var note = request?.AdminNote?.Trim();
        if (note is { Length: > OwnerServices.MaxNoteLength })
        {
            return Results.ValidationProblem(new Dictionary<string, string[]>
            {
                ["adminNote"] = [$"Keep it under {OwnerServices.MaxNoteLength} characters."],
            });
        }

        /* Declining with no reason is refused. The owner is told the answer either way, and a bare
           "no" is the kind of message that produces a phone call rather than an understanding. */
        if (status == "declined" && string.IsNullOrEmpty(note))
        {
            return Results.ValidationProblem(new Dictionary<string, string[]>
            {
                ["adminNote"] = ["Say why, briefly. The owner is shown this."],
            });
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = (SqlTransaction)await conn.BeginTransactionAsync(ct);

        string serviceKey;
        string? listingName;
        long userId;
        string? ownerEmail;
        await using (var find = new SqlCommand(
            @"SELECT sr.service_key, li.name, sr.user_id, u.email
              FROM dbo.service_requests sr WITH (UPDLOCK, HOLDLOCK, ROWLOCK)
              LEFT JOIN dbo.listings li ON li.id = sr.listing_id
              JOIN dbo.users u ON u.id = sr.user_id
              WHERE sr.id = @id", conn, tx))
        {
            find.Parameters.AddWithValue("id", id);
            await using var reader = await find.ExecuteReaderAsync(ct);
            if (!await reader.ReadAsync(ct))
            {
                return Results.NotFound(new { message = "No such request." });
            }
            serviceKey = reader.GetString(0);
            listingName = reader.IsDBNull(1) ? null : reader.GetString(1);
            userId = reader.GetInt64(2);
            ownerEmail = reader.IsDBNull(3) ? null : reader.GetString(3);
        }

        await using (var update = new SqlCommand(
            @"UPDATE dbo.service_requests
                 SET status = @status,
                     admin_note = @note,
                     handled_by_admin_id = @admin,
                     updated_at = SYSDATETIMEOFFSET()
               WHERE id = @id", conn, tx))
        {
            update.Parameters.AddWithValue("id", id);
            update.Parameters.AddWithValue("status", status);
            update.Parameters.Add(new SqlParameter("note", SqlDbType.NVarChar, OwnerServices.MaxNoteLength)
            {
                Value = (object?)note ?? DBNull.Value,
            });
            update.Parameters.AddWithValue("admin", admin!.Id);
            await update.ExecuteNonQueryAsync(ct);
        }

        // Tell the owner, inside the transaction that records the decision -- so a request can never
        // be answered without a record of what we tried to send.
        long? notificationId = null;
        EmailMessage? email = null;
        if (ownerEmail is { Length: > 0 } && EmailAddress.TryNormalize(ownerEmail, out var to))
        {
            notificationId = await Notifier.RecordPendingEmailAsync(
                conn, tx, NotificationKinds.ServiceRequestUpdated, to, userId, "service_request", id, ct);
            email = EmailTemplates.ServiceRequestUpdatedEmail(
                to,
                new EmailTemplates.ServiceDecision(
                    OwnerServices.Find(serviceKey)?.Name ?? serviceKey, listingName, status, note),
                notifier.SiteBaseUrl);
        }

        await AuditLog.WriteAsync(
            conn, tx, admin.Id, "service_request.decided", "service_request", id.ToString(), http,
            new { status, service = serviceKey, hasNote = note is { Length: > 0 } }, ct);

        await tx.CommitAsync(ct);

        if (notificationId is not null)
        {
            await notifier.DeliverAsync(conn, notificationId.Value, email!, ct);
        }

        return Results.NoContent();
    }
}
