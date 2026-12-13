using System.Data;
using System.Security.Claims;
using BusinessDirectory.Api.Auth;
using BusinessDirectory.Api.Data;
using BusinessDirectory.Api.Listings;
using BusinessDirectory.Api.Media;
using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Endpoints;

/// <summary>
/// The two things staff curate on the public homepage, under /api/v1/admin. Gated on
/// <c>homepage.manage</c> (S0025).
///
///   /popular-categories — which categories lead the homepage. A flag on `categories`, so there is
///                         no second list to fall out of step with the directory: retire a category
///                         and it leaves the homepage with it.
///   /scrolling-text     — the strip across the top. Rows staff write, replacing a list the
///                         frontend derived from the category tree and nobody could change.
///
/// One permission covers both: they are the same editorial job, and splitting them would allow a
/// role that can curate half a page.
///
/// The URL rule in <see cref="NormaliseUrl"/> is the one piece of real care in this file. A line
/// here is written in an admin panel and rendered as a link on the public site, which is exactly
/// the shape of an open redirect — and of a `javascript:` payload. Only a site-relative path is
/// accepted. The database CHECK says the same thing (S0025), so a row that skipped this endpoint
/// still cannot hold one.
/// </summary>
public static class AdminHomepageEndpoints
{
    /// <summary>Longest line the strip accepts, matching `scrolling_texts.message`.</summary>
    public const int MaxMessageLength = 200;

    /// <summary>Longest path, matching `scrolling_texts.url`.</summary>
    public const int MaxUrlLength = 300;

    public sealed record ScrollingTextDto(
        int Id, string Message, string? Url, int SortOrder, bool IsActive, DateTimeOffset UpdatedAt);

    public sealed record ScrollingTextRequest(string? Message, string? Url, int? SortOrder, bool? IsActive);

    /// <summary>A category as the curation screen shows it: enough to recognise and to order.</summary>
    public sealed record PopularCategoryDto(
        int Id,
        short Level,
        string Slug,
        string Name,
        /// <summary>The top-level category this sits under, so two "Dentists" can be told apart.</summary>
        string? ParentName,
        int SortOrder,
        bool IsActive,
        bool IsPopular,
        /// <summary>Live listings on it. A popular category with none is an empty shelf, and staff should see that before choosing it.</summary>
        int ListingCount,
        /// <summary>The icon name on its homepage card (S0042), or null for the automatic default.</summary>
        string? IconKey,
        /// <summary>
        /// The address of the icon image staff uploaded (S0047), or null when there is none. It
        /// wins over <c>IconKey</c> and over the automatic default, so a row with one of these is
        /// drawn from the bucket on both the homepage and this screen.
        /// </summary>
        string? IconUrl,
        /// <summary>What that image weighs. Shown so staff can see they are near the 100 KB limit.</summary>
        int? IconByteSize);

    public static RouteGroupBuilder MapAdminHomepageEndpoints(this RouteGroupBuilder admin)
    {
        var popular = admin.MapGroup("/popular-categories");
        popular.MapGet("", ListPopularCategories);
        popular.MapGet("/icons", ListIcons);
        popular.MapPut("/{id:int}", SetPopular);
        /* The uploaded icon (S0047). The same per-IP limiter as the listing upload routes: a
           multipart body is buffered and read before any of the cheap refusals can fire, and that
           cost is worth bounding whoever the caller claims to be. */
        popular.MapPost("/{id:int}/icon-image", UploadIcon)
            .RequireRateLimiting(MediaRateLimitPolicy.Upload);
        popular.MapDelete("/{id:int}/icon-image", RemoveIcon);

        var strip = admin.MapGroup("/scrolling-text");
        strip.MapGet("", ListScrollingText);
        strip.MapPost("", CreateScrollingText);
        strip.MapPut("/{id:int}", UpdateScrollingText);
        strip.MapDelete("/{id:int}", DeleteScrollingText);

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
        return (admin, AdminAccess.Authorize(admin, AdminPermissions.HomepageManage));
    }

    // ---- popular categories --------------------------------------------------------------------

    /// <summary>
    /// Every category, flagged or not, so the screen is one list with toggles rather than a list of
    /// what is chosen plus a separate picker for what is not.
    /// </summary>
    private static async Task<IResult> ListPopularCategories(
        ClaimsPrincipal principal, SqlDatabase db, IMediaStorage storage, CancellationToken ct)
    {
        var (_, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var command = new SqlCommand(
            @"SELECT c.id, c.level, c.slug, c.name, parent.name AS parent_name,
                     c.sort_order, c.is_active, c.is_popular,
                     (SELECT COUNT(*) FROM dbo.listing_categories lc
                      JOIN dbo.listings li ON li.id = lc.listing_id AND li.status = 'active'
                      WHERE lc.category_id = c.id) AS listing_count,
                     c.icon_key, c.icon_storage_key, c.icon_byte_size
              FROM dbo.categories c
              LEFT JOIN dbo.categories parent ON parent.id = c.parent_id
              -- Categories and subcategories only. A segment (level 0, S0030) is a grouping for the
              -- menu, not a card: the homepage strip is a shortcut to a page full of businesses,
              -- and a segment's page is a page full of categories.
              WHERE c.level IN (1, 2)
              -- Popular first so the chosen set reads as a block at the top, then the directory's
              -- own order, which is what staff already know their way around.
              ORDER BY c.is_popular DESC, c.level, parent.sort_order, c.sort_order, c.name", conn);

        var items = new List<PopularCategoryDto>();
        await using var reader = await command.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            items.Add(new PopularCategoryDto(
                reader.GetInt32(0),
                reader.GetInt16(1),
                reader.GetString(2),
                reader.GetString(3),
                reader.IsDBNull(4) ? null : reader.GetString(4),
                reader.GetInt32(5),
                reader.GetBoolean(6),
                reader.GetBoolean(7),
                reader.GetInt32(8),
                reader.IsDBNull(9) ? null : reader.GetString(9),
                reader.IsDBNull(10) ? null : storage.PublicUrl(reader.GetString(10)),
                reader.IsDBNull(11) ? null : reader.GetInt32(11)));
        }

        return Results.Ok(items);
    }

    /// <summary>One choosable icon. The drawing is the website's business; this is its name.</summary>
    public sealed record IconDto(string Key);

    /// <summary>
    /// Every icon that may be saved, so the staff panel's picker and the API's allow-list cannot
    /// disagree about what exists.
    ///
    /// Gated like the rest of the group: this says what this installation offers, and an unauthorised
    /// caller has no business enumerating it.
    /// </summary>
    private static async Task<IResult> ListIcons(
        ClaimsPrincipal principal, SqlDatabase db, CancellationToken ct)
    {
        var (_, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        return Results.Ok(CategoryIcons.Keys.Select(key => new IconDto(key)).ToList());
    }

    /// <summary>
    /// <c>IconKey</c> follows the rule the scrolling strip's URL already follows: absent means
    /// "leave it alone", and present-but-blank means "take it off". A form always sends the field,
    /// so a cleared dropdown has to mean what it looks like it means.
    /// </summary>
    public sealed record SetPopularRequest(bool? IsPopular, int? SortOrder, string? IconKey);

    /// <summary>
    /// Flags or unflags one category, and optionally moves it. `sort_order` is the category's own,
    /// shared with the directory tree — deliberately, so there is one order to understand rather
    /// than a homepage order that disagrees with the menu.
    /// </summary>
    private static async Task<IResult> SetPopular(
        int id, SetPopularRequest? request, ClaimsPrincipal principal, HttpContext http, SqlDatabase db,
        CancellationToken ct)
    {
        var (admin, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        if (request?.IsPopular is null && request?.SortOrder is null && request?.IconKey is null)
        {
            return Results.BadRequest(new { message = "Send isPopular, sortOrder, iconKey, or any of them." });
        }

        /* The icon is checked here rather than trusted from the panel, because the panel is a
           client: `AdminPermissions` decides who may call this, and `CategoryIcons` decides what a
           caller may say. A key the website cannot draw would render as nothing at all on the
           homepage, which is why an unknown one is a 400 and not a stored row. */
        string? iconKey = null;
        var clearIcon = false;
        if (request.IconKey is not null)
        {
            var (key, clear, error) = CategoryIcons.Read(request.IconKey);
            if (error is not null)
            {
                return Results.BadRequest(new { message = error });
            }
            iconKey = key;
            clearIcon = clear;
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = (SqlTransaction)await conn.BeginTransactionAsync(ct);
        await using var command = new SqlCommand(
            /* `@setIcon` separates "leave the icon alone" from "clear it", which a COALESCE alone
               cannot: both arrive as NULL. The flag is set only when the request carried the field. */
            @"UPDATE dbo.categories
                 SET is_popular = COALESCE(@isPopular, is_popular),
                     sort_order = COALESCE(@sortOrder, sort_order),
                     icon_key   = CASE WHEN @setIcon = 1 THEN @iconKey ELSE icon_key END
               WHERE id = @id;
              SELECT @@ROWCOUNT;", conn, tx);
        command.Parameters.AddWithValue("id", id);
        command.Parameters.AddWithValue("isPopular", (object?)request.IsPopular ?? DBNull.Value);
        command.Parameters.AddWithValue("sortOrder", (object?)request.SortOrder ?? DBNull.Value);
        command.Parameters.AddWithValue("setIcon", request.IconKey is not null);
        command.Parameters.AddWithValue("iconKey", clearIcon ? DBNull.Value : (object?)iconKey ?? DBNull.Value);

        var changed = (int)(await command.ExecuteScalarAsync(ct) ?? 0);
        if (changed == 0)
        {
            return Results.NotFound(new { message = "No such category." });
        }

        await AuditLog.WriteAsync(
            conn, tx, admin!.Id, "category.popular", "category", id.ToString(), http,
            new
            {
                isPopular = request.IsPopular,
                sortOrder = request.SortOrder,
                // Recorded as the stored value, so a cleared icon reads as a change and not as an
                // absent field: "" in the request, null in the row.
                iconKey = request.IconKey is null ? null : (clearIcon ? null : iconKey),
                iconChanged = request.IconKey is not null,
            }, ct);
        await tx.CommitAsync(ct);

        return Results.NoContent();
    }

    // ---- the uploaded icon (S0047) --------------------------------------------------------------

    /// <summary>
    /// Replaces a category's icon with an image from the staff member's own computer.
    ///
    /// <para>
    /// <b>Why this exists.</b> Until Phase 4 an icon was a <i>name</i> out of a list of forty-one
    /// drawings, and that list was the whole choice: a category either looked like one of the forty
    /// one or it looked like the first letter of its name. The forty-one are still there as the
    /// automatic default, chosen from the slug with no staff action at all, and this is the override
    /// -- the one case the list cannot serve, which is a brand, a logo or a drawing somebody made.
    /// </para>
    ///
    /// <para>
    /// <b>What it reuses.</b> Everything. The same <see cref="IMediaStorage"/> that holds listing
    /// photos, the same <see cref="MediaFile.Validate"/> that reads the file's own bytes rather than
    /// its name, the same <see cref="MediaBudget"/> ledger that keeps the bucket inside R2's free
    /// allowance, and the same <c>homepage.manage</c> permission that already decides who may choose
    /// an icon at all. The only thing new is the limit: 100 KB, five times tighter than a photo.
    /// </para>
    ///
    /// <para>
    /// <b>Order of operations.</b> Reserve, store, then record -- the same order as a listing
    /// upload, for the same reason: a row that points at an object which was never written is a
    /// broken image on the homepage, and bytes in the bucket that no row references are found and
    /// removed by <c>media-reconcile</c>. The old object is deleted *after* the new one is
    /// committed, so a failure anywhere leaves the category wearing something.
    /// </para>
    /// </summary>
    private static async Task<IResult> UploadIcon(
        int id,
        HttpRequest request,
        ClaimsPrincipal principal,
        SqlDatabase db,
        IMediaStorage storage,
        MediaStorageSettings budget,
        ILogger<CategoryIconUpload> logger,
        CancellationToken ct)
    {
        var (admin, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        if (!storage.IsConfigured)
        {
            return Results.Problem(
                "Uploads are not available right now: no media storage is configured.",
                statusCode: StatusCodes.Status503ServiceUnavailable);
        }

        if (budget.UploadsDisabled)
        {
            return Results.Problem(
                "Uploads are paused at the moment.",
                statusCode: StatusCodes.Status503ServiceUnavailable);
        }

        if (!request.HasFormContentType)
        {
            return Results.Problem(
                "Send the file as multipart/form-data.",
                statusCode: StatusCodes.Status415UnsupportedMediaType);
        }

        var form = await request.ReadFormAsync(ct);
        var file = form.Files["file"];
        if (file is null)
        {
            return Results.ValidationProblem(new Dictionary<string, string[]>
            {
                ["file"] = ["Choose an image file."],
            });
        }

        /* The gate. `MediaKind.Logo` because an icon *is* a logo as far as the format rules go --
           PNG or JPEG, no SVG, no WebP, and the container walked through rather than trusted from
           twelve bytes of header. The limit is the icon's own. */
        MediaValidation inspection;
        await using (var inspect = file.OpenReadStream())
        {
            inspection = MediaFile.Validate(
                inspect, MediaKind.Logo, file.Length, MediaFile.MaxCategoryIconBytes);
        }

        if (!inspection.Ok)
        {
            return Results.Problem(inspection.Message, statusCode: inspection.StatusCode);
        }

        var contentType = inspection.ContentType!;
        var byteSize = file.Length;
        var storageKey = MediaFile.NewCategoryIconKey(id, contentType);

        /* That the category exists is checked before the bytes are stored, not only by the UPDATE's
           row count below. A 404 after a successful write would leave an object in the bucket for a
           category that was never going to hold it. */
        await using (var preflight = await db.OpenConnectionAsync(ct))
        await using (var exists = new SqlCommand("SELECT 1 FROM dbo.categories WHERE id = @id", preflight))
        {
            exists.Parameters.AddWithValue("id", id);
            if (await exists.ExecuteScalarAsync(ct) is null)
            {
                return Results.NotFound(new { message = "No such category." });
            }
        }

        /* `listingId: null` -- an icon belongs to a category, not a listing. `userId: null` -- the
           per-owner upload rate limit counts reservations by `users.id` and staff are not a `users`
           row; the per-IP limiter on the route is what covers them. */
        var reservation = await MediaBudget.ReserveAsync(
            db, budget, storageKey, byteSize, MediaBudget.CategoryIconLedgerKind,
            listingId: null, userId: null, ct);

        switch (reservation.Outcome)
        {
            case MediaBudget.Outcome.StorageFull:
                logger.LogWarning(
                    "Category icon upload refused: the media storage cap would be exceeded. Used {Used} of {Cap} bytes.",
                    reservation.UsedBytes, reservation.CapBytes);
                return Results.Problem(
                    MediaBudget.StorageFullMessage,
                    statusCode: StatusCodes.Status507InsufficientStorage);

            case MediaBudget.Outcome.RateLimited:
                return Results.Problem(
                    "That is a lot of uploads in a short time. Please wait a moment and try again.",
                    statusCode: StatusCodes.Status429TooManyRequests);

            case MediaBudget.Outcome.Disabled:
                return Results.Problem(
                    "Uploads are paused at the moment.",
                    statusCode: StatusCodes.Status503ServiceUnavailable);
        }

        try
        {
            await using var content = file.OpenReadStream();
            await storage.SaveAsync(storageKey, contentType, content, ct);
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Storing the icon for category {CategoryId} failed.", id);
            await MediaBudget.ReleaseAsync(db, reservation.Id, "storage write failed");
            return Results.Problem(
                "The image could not be stored. Please try again.",
                statusCode: StatusCodes.Status502BadGateway);
        }

        string? previousKey;
        int? previousSize;
        try
        {
            await using var conn = await db.OpenConnectionAsync(ct);
            await using var tx = await conn.BeginSqlTransactionAsync(ct);

            var swap = await SwapIconAsync(conn, tx, id, storageKey, (int)byteSize, ct);
            if (!swap.Found)
            {
                await tx.RollbackAsync(CancellationToken.None);
                await AbandonIcon(db, storage, reservation.Id, storageKey, "category gone at commit");
                return Results.NotFound(new { message = "No such category." });
            }

            previousKey = swap.OldKey;
            previousSize = swap.OldSize;

            await AuditLog.WriteAsync(
                conn, tx, admin!.Id, "category.icon.uploaded", "category", id.ToString(),
                request.HttpContext,
                new { contentType, bytes = byteSize, replaced = previousKey is not null }, ct);

            if (!await MediaBudget.CommitAsync(conn, tx, reservation.Id, ct))
            {
                await tx.RollbackAsync(CancellationToken.None);
                await AbandonIcon(db, storage, reservation.Id, storageKey, "reservation expired before commit");
                logger.LogWarning(
                    "Category icon upload abandoned: reservation {Reservation} expired mid-upload.",
                    reservation.Id);
                return Results.Problem(
                    "That upload took too long and was not saved. Please try again.",
                    statusCode: StatusCodes.Status409Conflict);
            }

            await tx.CommitAsync(ct);
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Recording the uploaded icon for category {CategoryId} failed.", id);
            await AbandonIcon(db, storage, reservation.Id, storageKey, "recording the row failed");
            throw;
        }

        // The icon it replaced, now that the new one is safely recorded.
        await DiscardIconObject(db, storage, logger, previousKey, previousSize);

        return Results.Ok(new { iconUrl = storage.PublicUrl(storageKey), iconByteSize = byteSize });
    }

    /// <summary>
    /// Takes the uploaded icon off a category. It then falls back to its chosen
    /// <c>icon_key</c> if it has one, and to the automatic default for its slug if it does not --
    /// so there is no state in which a card has nothing to draw.
    /// </summary>
    private static async Task<IResult> RemoveIcon(
        int id,
        ClaimsPrincipal principal,
        HttpContext http,
        SqlDatabase db,
        IMediaStorage storage,
        ILogger<CategoryIconUpload> logger,
        CancellationToken ct)
    {
        var (admin, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        string? removedKey;
        int? removedSize;
        await using (var conn = await db.OpenConnectionAsync(ct))
        {
            await using var tx = await conn.BeginSqlTransactionAsync(ct);

            var swap = await SwapIconAsync(conn, tx, id, null, null, ct);
            if (!swap.Found)
            {
                await tx.RollbackAsync(CancellationToken.None);
                return Results.NotFound(new { message = "No such category." });
            }

            removedKey = swap.OldKey;
            removedSize = swap.OldSize;

            /* Written even when there was nothing to remove. "Staff pressed the button and the
               category had no uploaded icon" is a true and occasionally useful line; a silent
               no-op is not. */
            await AuditLog.WriteAsync(
                conn, tx, admin!.Id, "category.icon.removed", "category", id.ToString(), http,
                new { removed = removedKey is not null, bytes = removedSize }, ct);

            await tx.CommitAsync(ct);
        }

        await DiscardIconObject(db, storage, logger, removedKey, removedSize);
        return Results.NoContent();
    }

    /// <summary>
    /// Points a category at a new icon object, or at none, and says what it was pointing at before.
    /// </summary>
    /// <remarks>
    /// <c>OUTPUT ... INTO</c> rather than a bare <c>OUTPUT</c>: <c>dbo.categories</c> carries the
    /// <c>categories_trigrams</c> trigger (S0008), and SQL Server refuses a bare OUTPUT clause on a
    /// table with a trigger on it. The old key has to come back from the same statement that
    /// overwrites it -- reading it first and updating second is a race that loses an object in the
    /// bucket with nothing left pointing at it.
    /// </remarks>
    private static async Task<(bool Found, string? OldKey, int? OldSize)> SwapIconAsync(
        SqlConnection conn, SqlTransaction tx, int id, string? newKey, int? newSize, CancellationToken ct)
    {
        await using var command = new SqlCommand(
            @"DECLARE @prior TABLE (storage_key nvarchar(400), byte_size int);

              UPDATE dbo.categories
              SET icon_storage_key = @key,
                  icon_byte_size   = @size
              OUTPUT DELETED.icon_storage_key, DELETED.icon_byte_size INTO @prior (storage_key, byte_size)
              WHERE id = @id;

              SELECT storage_key, byte_size FROM @prior;", conn, tx);
        command.Parameters.AddWithValue("id", id);
        command.Parameters.Add(new SqlParameter("key", SqlDbType.NVarChar, 400)
        {
            Value = (object?)newKey ?? DBNull.Value,
        });
        command.Parameters.AddWithValue("size", (object?)newSize ?? DBNull.Value);

        await using var reader = await command.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct))
        {
            return (false, null, null);
        }

        return (
            true,
            reader.IsDBNull(0) ? null : reader.GetString(0),
            reader.IsDBNull(1) ? null : reader.GetInt32(1));
    }

    /// <summary>
    /// Removes an icon object that no row points at any more, and gives its bytes back to the
    /// ledger.
    /// </summary>
    /// <remarks>
    /// Never throws. The row is already correct at this point, so a failed delete is an orphaned
    /// object and not a broken screen -- and an orphan is exactly what <c>media-reconcile</c> is for.
    /// Telling staff their icon did not save because a stale file could not be deleted would be the
    /// wrong answer to the wrong question.
    /// </remarks>
    private static async Task DiscardIconObject(
        SqlDatabase db, IMediaStorage storage, ILogger logger, string? storageKey, int? byteSize)
    {
        if (storageKey is null)
        {
            return;
        }

        try
        {
            await storage.DeleteAsync(storageKey, CancellationToken.None);
            if (byteSize is { } bytes)
            {
                await MediaBudget.RecordDeletionAsync(db, bytes, CancellationToken.None);
            }
        }
        catch (Exception ex)
        {
            logger.LogError(
                ex,
                "The replaced category icon could not be deleted from storage. media-reconcile will find it.");
        }
    }

    /// <summary>
    /// Undoes a reservation and the object it covered, after the row that would have referenced it
    /// could not be written.
    /// </summary>
    private static async Task AbandonIcon(
        SqlDatabase db, IMediaStorage storage, long reservationId, string storageKey, string reason)
    {
        await MediaBudget.ReleaseAsync(db, reservationId, reason);
        try
        {
            await storage.DeleteAsync(storageKey, CancellationToken.None);
        }
        catch
        {
            // An orphan, which media-reconcile reports. Losing the real error would be worse.
        }
    }

    // ---- the scrolling strip -------------------------------------------------------------------

    private static async Task<IResult> ListScrollingText(
        ClaimsPrincipal principal, SqlDatabase db, CancellationToken ct)
    {
        var (_, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        // Inactive rows included: this is the editing screen, and a line that is switched off is
        // still something staff need to see to switch back on.
        await using var command = new SqlCommand(
            @"SELECT id, message, url, sort_order, is_active, updated_at
              FROM dbo.scrolling_texts
              ORDER BY sort_order, id", conn);

        var items = new List<ScrollingTextDto>();
        await using var reader = await command.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            items.Add(new ScrollingTextDto(
                reader.GetInt32(0),
                reader.GetString(1),
                reader.IsDBNull(2) ? null : reader.GetString(2),
                reader.GetInt32(3),
                reader.GetBoolean(4),
                reader.GetDateTimeOffset(5)));
        }

        return Results.Ok(items);
    }

    /// <summary>
    /// The message, trimmed, or the reason it was refused.
    /// </summary>
    public static (string? Message, string? Error) NormaliseMessage(string? raw)
    {
        var message = raw?.Trim();
        if (string.IsNullOrEmpty(message))
        {
            return (null, "A line of text is required.");
        }
        if (message.Length > MaxMessageLength)
        {
            return (null, $"Keep the line to {MaxMessageLength} characters or fewer.");
        }
        return (message, null);
    }

    /// <summary>
    /// The link, or the reason it was refused. Null in and null out means "no link", which is a
    /// valid line.
    ///
    /// Only a site-relative path is allowed: it must start with a single "/". That rules out
    /// `javascript:`, `data:`, and `//evil.example` — which a browser reads as another host, not as
    /// a path — without needing a list of schemes to keep up to date. Someone who genuinely wants to
    /// point the strip off-site has to add that capability deliberately rather than by typing a URL.
    /// </summary>
    public static (string? Url, string? Error) NormaliseUrl(string? raw)
    {
        var url = raw?.Trim();
        if (string.IsNullOrEmpty(url))
        {
            return (null, null);
        }
        if (url.Length > MaxUrlLength)
        {
            return (null, $"Keep the link to {MaxUrlLength} characters or fewer.");
        }
        if (!url.StartsWith('/') || url.StartsWith("//", StringComparison.Ordinal) || url.Length < 2)
        {
            return (null, "A link must be a path on this site, starting with a single \"/\" — for example /verified.");
        }
        return (url, null);
    }

    private static async Task<IResult> CreateScrollingText(
        ScrollingTextRequest? request, ClaimsPrincipal principal, HttpContext http, SqlDatabase db,
        CancellationToken ct)
    {
        var (admin, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        var (message, messageError) = NormaliseMessage(request?.Message);
        if (messageError is not null)
        {
            return Results.BadRequest(new { message = messageError });
        }
        var (url, urlError) = NormaliseUrl(request?.Url);
        if (urlError is not null)
        {
            return Results.BadRequest(new { message = urlError });
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = (SqlTransaction)await conn.BeginTransactionAsync(ct);
        await using var command = new SqlCommand(
            @"INSERT INTO dbo.scrolling_texts (message, url, sort_order, is_active)
              VALUES (@message, @url, @sortOrder, @isActive);
              SELECT CAST(SCOPE_IDENTITY() AS int);", conn, tx);
        command.Parameters.AddWithValue("message", message!);
        command.Parameters.AddWithValue("url", (object?)url ?? DBNull.Value);
        command.Parameters.AddWithValue("sortOrder", request?.SortOrder ?? 0);
        command.Parameters.AddWithValue("isActive", request?.IsActive ?? true);

        var id = (int)(await command.ExecuteScalarAsync(ct) ?? 0);
        await AuditLog.WriteAsync(
            conn, tx, admin!.Id, "scrollingText.create", "scrollingText", id.ToString(), http,
            new { message, url, isActive = request?.IsActive ?? true }, ct);
        await tx.CommitAsync(ct);

        return Results.Created($"/api/v1/admin/scrolling-text/{id}", new { id });
    }

    private static async Task<IResult> UpdateScrollingText(
        int id, ScrollingTextRequest? request, ClaimsPrincipal principal, HttpContext http, SqlDatabase db,
        CancellationToken ct)
    {
        var (admin, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        // Each field is optional on an update, so switching a line off does not mean retyping it.
        string? message = null;
        if (request?.Message is not null)
        {
            var (checkedMessage, messageError) = NormaliseMessage(request.Message);
            if (messageError is not null)
            {
                return Results.BadRequest(new { message = messageError });
            }
            message = checkedMessage;
        }

        /* An empty string clears the link; a missing field leaves it alone. The two have to be told
           apart, because "remove the link" is a thing staff will want and `null` already means
           "unchanged" for every other field here. */
        var clearUrl = request?.Url is not null && request.Url.Trim().Length == 0;
        string? url = null;
        if (request?.Url is not null && !clearUrl)
        {
            var (checkedUrl, urlError) = NormaliseUrl(request.Url);
            if (urlError is not null)
            {
                return Results.BadRequest(new { message = urlError });
            }
            url = checkedUrl;
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = (SqlTransaction)await conn.BeginTransactionAsync(ct);
        await using var command = new SqlCommand(
            @"UPDATE dbo.scrolling_texts
                 SET message    = COALESCE(@message, message),
                     url        = CASE WHEN @clearUrl = 1 THEN NULL ELSE COALESCE(@url, url) END,
                     sort_order = COALESCE(@sortOrder, sort_order),
                     is_active  = COALESCE(@isActive, is_active),
                     updated_at = SYSDATETIMEOFFSET()
               WHERE id = @id;
              SELECT @@ROWCOUNT;", conn, tx);
        command.Parameters.AddWithValue("id", id);
        command.Parameters.AddWithValue("message", (object?)message ?? DBNull.Value);
        command.Parameters.AddWithValue("url", (object?)url ?? DBNull.Value);
        command.Parameters.AddWithValue("clearUrl", clearUrl);
        command.Parameters.AddWithValue("sortOrder", (object?)request?.SortOrder ?? DBNull.Value);
        command.Parameters.AddWithValue("isActive", (object?)request?.IsActive ?? DBNull.Value);

        var changed = (int)(await command.ExecuteScalarAsync(ct) ?? 0);
        if (changed == 0)
        {
            return Results.NotFound(new { message = "No such line." });
        }

        await AuditLog.WriteAsync(
            conn, tx, admin!.Id, "scrollingText.update", "scrollingText", id.ToString(), http,
            new { message, url, clearUrl, sortOrder = request?.SortOrder, isActive = request?.IsActive }, ct);
        await tx.CommitAsync(ct);

        return Results.NoContent();
    }

    /// <summary>
    /// Removes a line. Deleting is offered here, unlike for a category or a locality: nothing points
    /// at one of these rows, so there is nothing to orphan. Switching it off is still the gentler
    /// option and the screen offers both.
    /// </summary>
    private static async Task<IResult> DeleteScrollingText(
        int id, ClaimsPrincipal principal, HttpContext http, SqlDatabase db, CancellationToken ct)
    {
        var (admin, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = (SqlTransaction)await conn.BeginTransactionAsync(ct);
        await using var command = new SqlCommand(
            "DELETE FROM dbo.scrolling_texts WHERE id = @id; SELECT @@ROWCOUNT;", conn, tx);
        command.Parameters.AddWithValue("id", id);

        var changed = (int)(await command.ExecuteScalarAsync(ct) ?? 0);
        if (changed == 0)
        {
            return Results.NotFound(new { message = "No such line." });
        }

        await AuditLog.WriteAsync(
            conn, tx, admin!.Id, "scrollingText.delete", "scrollingText", id.ToString(), http,
            new { deleted = true }, ct);
        await tx.CommitAsync(ct);

        return Results.NoContent();
    }
}

/// <summary>Log category for the category-icon upload. A class, because `ILogger&lt;T&gt;` needs one.</summary>
public sealed class CategoryIconUpload;
