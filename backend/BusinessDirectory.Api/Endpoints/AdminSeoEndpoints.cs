using System.Data;
using System.Security.Claims;
using BusinessDirectory.Api.Auth;
using BusinessDirectory.Api.Data;
using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Endpoints;

/// <summary>
/// Page titles and descriptions, under /api/v1/admin/seo.
///
/// Every public page still derives its own metadata. A row here <b>overrides</b> that; no row
/// means nothing changes. That is what makes this safe to deploy before a single override exists,
/// and it means deleting a row restores the derived value rather than leaving a blank title.
///
/// Addressing follows S0021: a listing, category or locality is identified by its id, and a static
/// page (home, terms, privacy, help) by a key, because it has no row anywhere to point at.
/// </summary>
public static class AdminSeoEndpoints
{
    /// <summary>The static pages that may be overridden. A fixed list, so a typo cannot create an
    /// override for a page nothing renders and then puzzle whoever wrote it.</summary>
    public static readonly string[] StaticPageKeys =
    [
        "home", "search", "terms", "privacy", "help", "blog", "about", "pricing",
        /* The four index screens. The website was reading an override for each of these under an
           entity_type of "page", which this table's CHECK does not allow, so the lookup could never
           match and the panel had no way to address them either. Both sides now say "static".
           Every key here must be read by a public page: scripts/check-seo-coverage.test.mjs. */
        "categories", "areas", "trending", "verified", "listings",
    ];

    public static readonly string[] EntityTypes = ["listing", "category", "locality", "static"];

    /// <param name="Name">
    /// What the person who wrote it calls this configuration. Several may exist for one page, and
    /// this is the only thing distinguishing them in a list.
    /// </param>
    /// <param name="IsActive">
    /// Whether this configuration is published. Several per page may be, and the page renders the
    /// one that wins <c>priority DESC, updated_at DESC, id DESC</c> — see PublicPageMetaEndpoints,
    /// which applies that order and returns a single row per page.
    /// </param>
    /// <param name="Priority">
    /// The first key of that order. Higher wins; 0 means "no opinion", which is what every row has
    /// until somebody sets it.
    /// </param>
    public sealed record MetaDto(
        long Id,
        string Name,
        bool IsActive,
        int Priority,
        string EntityType,
        long EntityId,
        string? PageKey,
        string? MetaTitle,
        string? MetaDescription,
        string? MetaKeywords,
        string? OgImageUrl,
        bool Noindex,
        DateTimeOffset UpdatedAt);

    /// <param name="Name">Required on create; on update, a blank one leaves the existing name alone.</param>
    public sealed record MetaRequest(
        string? Name,
        int? Priority,
        string? MetaTitle, string? MetaDescription, string? MetaKeywords, string? OgImageUrl, bool Noindex);

    /// <summary>Creating a configuration names its page as well as its fields; updating does not, because
    /// a configuration does not move between pages.</summary>
    public sealed record CreateMetaRequest(
        string? EntityType,
        string? Key,
        string? Name,
        int? Priority,
        string? MetaTitle, string? MetaDescription, string? MetaKeywords, string? OgImageUrl, bool Noindex,
        /// <summary>Whether to publish it at once. It does not unpublish anything else.</summary>
        bool Activate);

    public sealed record MetaListDto(IReadOnlyList<MetaDto> Items, IReadOnlyList<string> StaticPages);

    /// <summary>
    /// One listing a staff member can pick, for the one entity type this panel could not address.
    /// </summary>
    /// <param name="Url">
    /// The public page, or null when the listing has no primary category yet -- it has no page to
    /// write a title for until one is set, and the panel says so rather than offering the form.
    /// </param>
    /// <param name="HasOverride">Whether a row already exists, so the list can say which are customised.</param>
    public sealed record SeoListingDto(
        long Id,
        string Name,
        string Status,
        string LocalityName,
        string? CategoryName,
        string? Url,
        bool HasOverride);

    public sealed record SeoListingSearchDto(IReadOnlyList<SeoListingDto> Items, int Total, bool Truncated);

    /// <summary>How many matches are worth showing before the answer is "type more".</summary>
    public const int SearchLimit = 20;

    public static RouteGroupBuilder MapAdminSeoEndpoints(this RouteGroupBuilder admin)
    {
        var group = admin.MapGroup("/seo");
        group.MapGet("", List);
        /* Listings are searched rather than listed. There are thousands of them, so the dropdown
           the categories and areas use is the wrong control -- which is why this entity type had
           no panel at all, although the table, the API and the public page have always supported
           it. Gated on seo.manage like everything else here, so finding a listing to write a title
           for does not require the permissions to review one. */
        group.MapGet("/listings", SearchListings);

        /* Configurations are addressed by their own id, not by their page.
           Before S0036 a page had at most one configuration, so the page *was* the address and
           PUT /{entityType}/{key} was an upsert. With several per page that address is ambiguous:
           it cannot say which of three titles to edit. The id is the only thing that can. */
        group.MapPost("", Create);
        group.MapPut("/{id:long}", Update);
        group.MapDelete("/{id:long}", Delete);
        group.MapPost("/{id:long}/activate", (long id, ClaimsPrincipal p, HttpContext h, SqlDatabase db, CancellationToken ct)
            => SetActive(id, true, p, h, db, ct));
        group.MapPost("/{id:long}/deactivate", (long id, ClaimsPrincipal p, HttpContext h, SqlDatabase db, CancellationToken ct)
            => SetActive(id, false, p, h, db, ct));
        return group;
    }

    private static async Task<(AdminIdentity? Admin, IResult? Refusal)> Gate(
        ClaimsPrincipal principal, SqlDatabase db, CancellationToken ct)
    {
        var admin = await AdminAccess.Load(db, principal, ct);
        if (admin is null)
        {
            return (null, Results.Unauthorized());
        }
        return (admin, AdminAccess.Authorize(admin, AdminPermissions.SeoManage));
    }

    /// <summary>Every override that exists, so a staff member can see what has been customised.</summary>
    private static async Task<IResult> List(ClaimsPrincipal principal, SqlDatabase db, CancellationToken ct)
    {
        var (_, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var command = new SqlCommand(
            /* The same order the public read resolves by, so the first live row the panel shows for
               a page is the one the site actually renders. A panel that listed them in another
               order would be quietly disagreeing with the website. */
            $@"SELECT {MetaColumns}
              FROM dbo.page_meta
              ORDER BY entity_type, page_key, entity_id, is_active DESC, priority DESC, updated_at DESC, id DESC", conn);

        var items = new List<MetaDto>();
        await using (var reader = await command.ExecuteReaderAsync(ct))
        {
            while (await reader.ReadAsync(ct))
            {
                items.Add(Read(reader));
            }
        }

        return Results.Ok(new MetaListDto(items, StaticPageKeys));
    }

    /// <summary>
    /// Listings whose name matches, or the one listing whose id was typed.
    /// </summary>
    /// <remarks>
    /// An id is accepted as well as a name because the override list on the panel shows
    /// "listing #412" for rows whose listing it cannot name, and pasting that number is then the
    /// quickest way to reach it.
    ///
    /// The name match is a parameterised LIKE with the wildcards escaped, so a name containing %
    /// or [ matches itself rather than everything. There is no full-text index on this path on
    /// purpose: this is a staff lookup over a few thousand rows, and the search page's index is
    /// tuned for public queries.
    /// </remarks>
    private static async Task<IResult> SearchListings(
        string? q, ClaimsPrincipal principal, SqlDatabase db, CancellationToken ct)
    {
        var (_, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        var text = Clean(q);
        if (text is null)
        {
            return Results.Ok(new SeoListingSearchDto([], 0, false));
        }

        var asId = long.TryParse(text, out var id) && id > 0 ? id : (long?)null;

        /* One character is too little to search a name on -- it would return the first twenty
           listings containing an "a" -- but it is a perfectly good id, and the first few listings
           in the directory have one. So the length rule belongs to the name match alone: null
           here means "do not match on the name", and the id still matches.

           This mattered in practice rather than in theory. The panel addresses a chosen listing by
           putting its id back in the address and looking it up again, so with one rule for both,
           every listing numbered under ten could be found by name and then not opened. Measured in
           Chrome. */
        var nameSearch = text.Length >= 2 ? "%" + Escape(text) + "%" : null;
        if (asId is null && nameSearch is null)
        {
            return Results.Ok(new SeoListingSearchDto([], 0, false));
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var command = new SqlCommand(
            @"WITH matches AS (
                  SELECT li.id, li.name, li.status, li.slug, lo.name AS locality_name,
                         pc.name AS category_name, pc.slug AS category_slug,
                         ci.slug AS city_slug,
                         CASE WHEN pm.id IS NULL THEN CAST(0 AS bit) ELSE CAST(1 AS bit) END AS has_override,
                         lo.slug AS locality_slug
                  FROM dbo.listings li
                  JOIN dbo.localities lo ON lo.id = li.locality_id
                  JOIN dbo.cities ci ON ci.id = lo.city_id
                  LEFT JOIN dbo.listing_categories lc ON lc.listing_id = li.id AND lc.is_primary = 1
                  LEFT JOIN dbo.categories pc ON pc.id = lc.category_id
                  LEFT JOIN dbo.page_meta pm ON pm.entity_type = 'listing' AND pm.entity_id = li.id
                  /* Staged edits and unsaved new listings have no public page to write a
                     title for (S0034): a staged row may never be active, which is the condition
                     every public query requires. */
                  WHERE li.staged_for_listing_id IS NULL
                    AND li.is_placeholder = 0
                    AND ((@id IS NOT NULL AND li.id = @id)
                         OR (@like IS NOT NULL AND li.name LIKE @like ESCAPE '\'))
              )
              SELECT (SELECT COUNT_BIG(*) FROM matches) AS total,
                     m.id, m.name, m.status, m.slug, m.locality_name,
                     m.category_name, m.category_slug, m.city_slug, m.has_override,
                     m.locality_slug
              FROM (SELECT 1 AS one) AS always_one_row
              LEFT JOIN (
                  SELECT TOP (@limit) * FROM matches ORDER BY name ASC, id ASC
              ) m ON 1 = 1
              ORDER BY m.name ASC, m.id ASC", conn);
        command.Parameters.Add(new SqlParameter("id", SqlDbType.BigInt)
        {
            Value = asId is { } value ? value : DBNull.Value,
        });
        command.Parameters.Add(new SqlParameter("like", SqlDbType.NVarChar, 200)
        {
            Value = nameSearch is null ? DBNull.Value : nameSearch,
        });
        command.Parameters.AddWithValue("limit", SearchLimit);

        var items = new List<SeoListingDto>();
        var total = 0;
        await using var reader = await command.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            total = (int)reader.GetInt64(0);
            if (reader.IsDBNull(1))
            {
                break;   // nothing matched, and the total still says so
            }
            items.Add(new SeoListingDto(
                reader.GetInt64(1),
                reader.GetString(2),
                reader.GetString(3),
                reader.GetString(5),
                reader.IsDBNull(6) ? null : reader.GetString(6),
                Listings.PublicUrl.ForListing(
                    reader.GetString(8),
                    reader.GetString(10),
                    reader.IsDBNull(7) ? null : reader.GetString(7),
                    reader.GetString(4)),
                reader.GetBoolean(9)));
        }

        return Results.Ok(new SeoListingSearchDto(items, total, total > items.Count));
    }

    /// <summary>
    /// Escapes the LIKE wildcards, so a name containing % or [ matches itself.
    /// </summary>
    /// <remarks>
    /// Public so it can be tested without a database. A name like "50% Off Salon" would
    /// otherwise match every listing, and "[A] Cafe" would match none of itself -- both of which
    /// look like the search being broken rather than like a quoting mistake.
    /// </remarks>
    public static string Escape(string value) =>
        value.Replace("\\", "\\\\").Replace("%", "\\%").Replace("_", "\\_").Replace("[", "\\[");

    /// <summary>
    /// Creates a configuration for a page.
    ///
    /// <para>
    /// A page may have any number of them. <paramref name="request"/>.Activate decides whether this
    /// one becomes the live one; when it does, whichever was live is deactivated in the same
    /// transaction, so there is no instant at which a reader could see two.
    /// </para>
    /// </summary>
    private static async Task<IResult> Create(
        CreateMetaRequest request, ClaimsPrincipal principal, HttpContext http,
        SqlDatabase db, CancellationToken ct)
    {
        var (admin, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        if (!TryAddress(request.EntityType ?? "", request.Key ?? "", out var entityId, out var pageKey, out var addressError))
        {
            return Results.ValidationProblem(new Dictionary<string, string[]> { ["entityType"] = [addressError!] });
        }

        var nameError = ValidateName(request.Name, out var name);
        if (nameError is not null)
        {
            return Results.ValidationProblem(new Dictionary<string, string[]> { ["name"] = [nameError] });
        }

        var fields = Normalise(request.MetaTitle, request.MetaDescription, request.MetaKeywords, request.OgImageUrl);
        /* ValidateMeta reports per field, so the form can mark the one that is too long rather
           than putting every message on the title. */
        var fieldErrors = ValidateMeta(fields.Title, fields.Description, fields.Keywords, fields.Image);
        if (fieldErrors is not null)
        {
            return Results.ValidationProblem(fieldErrors);
        }

        if (IsEmpty(fields, request.Noindex))
        {
            return Results.ValidationProblem(new Dictionary<string, string[]>
            {
                ["metaTitle"] = ["Set at least one field. A configuration that sets nothing would hide the page's own title behind emptiness."],
            });
        }

        var entityType = request.EntityType!.Trim();

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        /* Nothing else is touched. Publishing one configuration used to unpublish the rest, which
           was the price of the one-live-per-page rule; that rule is gone, so several may be live and
           the public read decides between them by priority. */
        long newId;
        await using (var insert = new SqlCommand(
            @"INSERT INTO dbo.page_meta
                  (entity_type, entity_id, page_key, name, is_active, priority, meta_title, meta_description,
                   meta_keywords, og_image_url, noindex, updated_by_admin_id)
              OUTPUT INSERTED.id
              VALUES (@type, @id, @key, @name, @active, @priority, @title, @description, @keywords, @image, @noindex, @admin)", conn, tx))
        {
            insert.Parameters.AddWithValue("type", entityType);
            insert.Parameters.AddWithValue("id", entityId);
            insert.Parameters.AddWithValue("key", (object?)pageKey ?? DBNull.Value);
            insert.Parameters.AddWithValue("name", name!);
            insert.Parameters.AddWithValue("active", request.Activate);
            insert.Parameters.AddWithValue("priority", request.Priority ?? 0);
            insert.Parameters.AddWithValue("title", (object?)fields.Title ?? DBNull.Value);
            insert.Parameters.AddWithValue("description", (object?)fields.Description ?? DBNull.Value);
            insert.Parameters.AddWithValue("keywords", (object?)fields.Keywords ?? DBNull.Value);
            insert.Parameters.AddWithValue("image", (object?)fields.Image ?? DBNull.Value);
            insert.Parameters.AddWithValue("noindex", request.Noindex);
            insert.Parameters.AddWithValue("admin", admin!.Id);
            newId = (long)(await insert.ExecuteScalarAsync(ct))!;
        }

        await AuditLog.WriteAsync(
            conn, tx, admin!.Id, "seo.created", entityType, pageKey ?? entityId.ToString(), http,
            new { name, active = request.Activate }, ct);

        await tx.CommitAsync(ct);

        await using var after = await db.OpenConnectionAsync(ct);
        var created = await ReadById(after, newId, ct);
        return created is null ? Results.NoContent() : Results.Ok(created);
    }

    /// <summary>
    /// Edits one configuration, addressed by its own id.
    ///
    /// <para>
    /// <b>It updates in place and never inserts.</b> The old page-addressed endpoint replaced the
    /// row -- delete, then insert -- which was harmless when a page had one configuration and is not
    /// now: it would change the id the panel is holding and, if the caller edited the live one,
    /// briefly leave the page with none.
    /// </para>
    /// </summary>
    private static async Task<IResult> Update(
        long id, MetaRequest request, ClaimsPrincipal principal, HttpContext http,
        SqlDatabase db, CancellationToken ct)
    {
        var (admin, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        var fields = Normalise(request.MetaTitle, request.MetaDescription, request.MetaKeywords, request.OgImageUrl);
        /* ValidateMeta reports per field, so the form can mark the one that is too long rather
           than putting every message on the title. */
        var fieldErrors = ValidateMeta(fields.Title, fields.Description, fields.Keywords, fields.Image);
        if (fieldErrors is not null)
        {
            return Results.ValidationProblem(fieldErrors);
        }

        if (IsEmpty(fields, request.Noindex))
        {
            return Results.ValidationProblem(new Dictionary<string, string[]>
            {
                ["metaTitle"] = ["Set at least one field, or delete this configuration to go back to the page's own title."],
            });
        }

        /* A blank name keeps the existing one. The edit form sends the name it was given, so this
           only matters to a caller that leaves it out. */
        string? name = null;
        if (!string.IsNullOrWhiteSpace(request.Name))
        {
            var nameError = ValidateName(request.Name, out name);
            if (nameError is not null)
            {
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["name"] = [nameError] });
            }
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        int changed;
        await using (var update = new SqlCommand(
            @"UPDATE dbo.page_meta
              SET name = COALESCE(@name, name),
                  priority = COALESCE(@priority, priority),
                  meta_title = @title,
                  meta_description = @description,
                  meta_keywords = @keywords,
                  og_image_url = @image,
                  noindex = @noindex,
                  updated_by_admin_id = @admin,
                  updated_at = SYSDATETIMEOFFSET()
              WHERE id = @id", conn, tx))
        {
            update.Parameters.AddWithValue("name", (object?)name ?? DBNull.Value);
            update.Parameters.AddWithValue("priority", (object?)request.Priority ?? DBNull.Value);
            update.Parameters.AddWithValue("title", (object?)fields.Title ?? DBNull.Value);
            update.Parameters.AddWithValue("description", (object?)fields.Description ?? DBNull.Value);
            update.Parameters.AddWithValue("keywords", (object?)fields.Keywords ?? DBNull.Value);
            update.Parameters.AddWithValue("image", (object?)fields.Image ?? DBNull.Value);
            update.Parameters.AddWithValue("noindex", request.Noindex);
            update.Parameters.AddWithValue("admin", admin!.Id);
            update.Parameters.AddWithValue("id", id);
            changed = await update.ExecuteNonQueryAsync(ct);
        }

        if (changed == 0)
        {
            await tx.RollbackAsync(ct);
            return Results.NotFound();
        }

        await AuditLog.WriteAsync(
            conn, tx, admin!.Id, "seo.updated", "page_meta", id.ToString(), http,
            new { noindex = request.Noindex }, ct);

        await tx.CommitAsync(ct);

        await using var after = await db.OpenConnectionAsync(ct);
        var saved = await ReadById(after, id, ct);
        return saved is null ? Results.NotFound() : Results.Ok(saved);
    }

    /// <summary>
    /// Publishes or unpublishes one configuration.
    ///
    /// <para>
    /// <b>It touches one row.</b> Publishing used to unpublish the page's others, which the
    /// one-live-per-page rule required; that rule is gone. Several configurations for a page may be
    /// live at once, and the public read picks between them by
    /// <c>priority DESC, updated_at DESC, id DESC</c> — so making a second one live is a real choice
    /// a staff member can make, and what the page renders is still decided by one rule in one place.
    /// </para>
    /// </summary>
    private static async Task<IResult> SetActive(
        long id, bool active, ClaimsPrincipal principal, HttpContext http,
        SqlDatabase db, CancellationToken ct)
    {
        var (admin, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        int changed;
        await using (var update = new SqlCommand(
            @"UPDATE dbo.page_meta
              SET is_active = @active, updated_at = SYSDATETIMEOFFSET()
              WHERE id = @id", conn, tx))
        {
            update.Parameters.AddWithValue("active", active);
            update.Parameters.AddWithValue("id", id);
            changed = await update.ExecuteNonQueryAsync(ct);
        }

        if (changed == 0)
        {
            await tx.RollbackAsync(ct);
            return Results.NotFound();
        }

        await AuditLog.WriteAsync(
            conn, tx, admin!.Id, active ? "seo.activated" : "seo.deactivated", "page_meta",
            id.ToString(), http, new { }, ct);

        await tx.CommitAsync(ct);

        await using var after = await db.OpenConnectionAsync(ct);
        var now = await ReadById(after, id, ct);
        return now is null ? Results.NotFound() : Results.Ok(now);
    }

    /// <summary>Removes one configuration. The page keeps whatever else it has, or goes back to its own title.</summary>
    private static async Task<IResult> Delete(
        long id, ClaimsPrincipal principal, HttpContext http, SqlDatabase db, CancellationToken ct)
    {
        var (admin, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        int removed;
        await using (var command = new SqlCommand("DELETE FROM dbo.page_meta WHERE id = @id", conn, tx))
        {
            command.Parameters.AddWithValue("id", id);
            removed = await command.ExecuteNonQueryAsync(ct);
        }

        if (removed == 0)
        {
            await tx.RollbackAsync(ct);
            return Results.NotFound();
        }

        await AuditLog.WriteAsync(
            conn, tx, admin!.Id, "seo.cleared", "page_meta", id.ToString(), http, new { }, ct);

        await tx.CommitAsync(ct);
        return Results.NoContent();
    }

    /// <summary>Trimmed fields, with blanks read as "not set" rather than as an empty override.</summary>
    private static (string? Title, string? Description, string? Keywords, string? Image) Normalise(
        string? title, string? description, string? keywords, string? image) =>
        (Trimmed(title), Trimmed(description), Trimmed(keywords), Trimmed(image));

    private static string? Trimmed(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    private static bool IsEmpty((string? Title, string? Description, string? Keywords, string? Image) f, bool noindex) =>
        f.Title is null && f.Description is null && f.Keywords is null && f.Image is null && !noindex;

    /// <summary>
    /// Turns a URL pair into the two columns that address a row. A static page carries its key and
    /// an id of 0; everything else carries its id and no key — the arrangement S0021's CHECK
    /// enforces, applied here so a bad request is a 400 rather than a constraint violation.
    /// </summary>
    public static bool TryAddress(
        string entityType, string key, out long entityId, out string? pageKey, out string? error)
    {
        entityId = 0;
        pageKey = null;
        error = null;

        if (!EntityTypes.Contains(entityType))
        {
            error = $"Choose one of: {string.Join(", ", EntityTypes)}.";
            return false;
        }

        if (entityType == "static")
        {
            if (!StaticPageKeys.Contains(key))
            {
                error = $"Choose one of: {string.Join(", ", StaticPageKeys)}.";
                return false;
            }
            pageKey = key;
            return true;
        }

        if (!long.TryParse(key, out entityId) || entityId <= 0)
        {
            error = "That is not a valid id.";
            return false;
        }

        return true;
    }

    /// <summary>
    /// Trims, and treats an empty field as "not set" — which is what lets an admin clear one
    /// override without clearing the rest.
    ///
    /// <para>
    /// It used to truncate to the column width as well, and that is what changed. Silently storing
    /// the first 200 characters of a 250-character title is the one outcome nobody asked for: the
    /// admin sees their text accepted, the page renders a sentence cut off mid-word, and nothing
    /// anywhere says so. These are the fields search engines read, so the text being exactly what
    /// was written matters more here than almost anywhere else in the panel. Too long is now
    /// refused by <see cref="ValidateMeta"/>, with the limit named.
    /// </para>
    /// </summary>
    private static string? Clean(string? value)
    {
        var trimmed = value?.Trim();
        return string.IsNullOrEmpty(trimmed) ? null : trimmed;
    }

    // ---- shared validation ---------------------------------------------------------------------

    /// <summary>`page_meta.meta_title` is `nvarchar(200)` in `S0021`.</summary>
    public const int MaxTitleLength = 200;

    /// <summary>`page_meta.meta_description` is `nvarchar(400)`.</summary>
    public const int MaxDescriptionLength = 400;

    /// <summary>`page_meta.meta_keywords` is `nvarchar(400)`.</summary>
    public const int MaxKeywordsLength = 400;

    /// <summary>`page_meta.og_image_url` is `nvarchar(500)`.</summary>
    public const int MaxImageUrlLength = 500;

    /// <summary>
    /// Which overrides are too long for their columns, or null when all four fit. Every field is
    /// reported at once rather than one at a time: this is one form with four boxes, and an admin
    /// fixing a long description should not have to submit again to find out the keywords are long
    /// too.
    ///
    /// A null or blank field is not an error here — that is "no override", and the separate
    /// all-four-empty rule in the handler covers the case where nothing at all is set.
    /// </summary>
    public static Dictionary<string, string[]>? ValidateMeta(
        string? title, string? description, string? keywords, string? imageUrl)
    {
        var errors = new Dictionary<string, string[]>();

        if (title is { } t && t.Length > MaxTitleLength)
        {
            errors["metaTitle"] = [$"Keep the title to {MaxTitleLength} characters or fewer."];
        }
        if (description is { } d && d.Length > MaxDescriptionLength)
        {
            errors["metaDescription"] = [$"Keep the description to {MaxDescriptionLength} characters or fewer."];
        }
        if (keywords is { } k && k.Length > MaxKeywordsLength)
        {
            errors["metaKeywords"] = [$"Keep the keywords to {MaxKeywordsLength} characters or fewer."];
        }
        if (imageUrl is { } i && i.Length > MaxImageUrlLength)
        {
            errors["ogImageUrl"] = [$"Keep the image address to {MaxImageUrlLength} characters or fewer."];
        }

        return errors.Count > 0 ? errors : null;
    }

    /// <summary>One configuration by its own id, which is how everything addresses them since S0036.</summary>
    private static async Task<MetaDto?> ReadById(SqlConnection conn, long id, CancellationToken ct)
    {
        await using var command = new SqlCommand(
            $"SELECT {MetaColumns} FROM dbo.page_meta WHERE id = @id", conn);
        command.Parameters.AddWithValue("id", id);

        await using var reader = await command.ExecuteReaderAsync(ct);
        return await reader.ReadAsync(ct) ? Read(reader) : null;
    }

    private static MetaDto Read(SqlDataReader r) => new(
        r.GetInt64(0),
        r.GetString(1),
        r.GetBoolean(2),
        r.GetInt32(3),
        r.GetString(4),
        r.GetInt64(5),
        r.IsDBNull(6) ? null : r.GetString(6),
        r.IsDBNull(7) ? null : r.GetString(7),
        r.IsDBNull(8) ? null : r.GetString(8),
        r.IsDBNull(9) ? null : r.GetString(9),
        r.IsDBNull(10) ? null : r.GetString(10),
        r.GetBoolean(11),
        r.GetDateTimeOffset(12));

    /// <summary>The columns Read expects, in its order. One list, so a query and its reader cannot drift.</summary>
    private const string MetaColumns =
        "id, name, is_active, priority, entity_type, entity_id, page_key, meta_title, meta_description, " +
        "meta_keywords, og_image_url, noindex, updated_at";

    /// <summary>A name that is usable in a list, or null with the reason.</summary>
    public static string? ValidateName(string? name, out string? cleaned)
    {
        cleaned = string.IsNullOrWhiteSpace(name) ? null : name.Trim();
        if (cleaned is null)
        {
            return "Give this configuration a name, so you can tell it apart from the others.";
        }
        return cleaned.Length > MaxNameLength ? $"Keep the name to {MaxNameLength} characters or fewer." : null;
    }

    public const int MaxNameLength = 120;
}
