using System.Data;
using System.Security.Claims;
using BusinessDirectory.Api.Auth;
using BusinessDirectory.Api.Data;
using BusinessDirectory.Api.Media;
using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Endpoints;

/// <summary>
/// Staff managing a listing's logo, photos, video and awards, under
/// /api/v1/super-admin/listings/{id}/media.
///
/// The same reason <see cref="SuperAdminListingFacilitiesEndpoints"/> exists: most listings on a
/// directory like this are entered by staff for a business that walked in or phoned, and that
/// business has no account. Until now a staff member holding the shop's logo on a USB stick had
/// nowhere to put it — media was the one section with an owner route and no staff route.
///
/// <para>
/// <b>What is the same as the owner's version, deliberately.</b> The file's type is decided from
/// its first bytes by <see cref="MediaFile.SniffContentType"/>, never from the name or the
/// Content-Type the caller sent. The size limit is <see cref="MediaFile.MaxBytesFor"/>. The plan's
/// allowance is counted inside the transaction that inserts the row, with the listing locked, so
/// two uploads racing cannot both take the last slot. Nothing is deleted to make room.
/// </para>
/// <para>
/// <b>The allowance is enforced on staff too</b>, and that is worth stating because the temptation
/// is the other way: staff are trusted, so why stop them. Because <c>dbo.listing_visible_media</c>
/// applies the plan's current allowance when the public page is read (S0012, D10). A bypass here
/// would not publish anything — it would buy a staff member who believes they have added a photo
/// nobody can see. The honest refusal is the one that says which plan would carry it.
/// </para>
/// <para>
/// <b>What differs.</b> There is no ownership check: a super admin acts on any listing. The
/// permission is <see cref="AdminPermissions.ListingsEdit"/>, so this is the super-admin surface,
/// not the moderated admin one. The writes are not routed through a staged copy, for the reason
/// given in <see cref="SuperAdminListingFacilitiesEndpoints"/> — a super admin is the moderator,
/// and making their correction wait for their own approval is a queue with one person in it twice.
/// Every change writes an audit row with the admin's id, which is the real control.
/// </para>
/// <para>
/// <b>Hiding, which is new.</b> <c>listing_media.is_hidden</c> has existed since S0005 and S0012
/// describes it as "a moderator's or an owner's deliberate <i>do not show this</i>" — but nothing
/// in the API has ever written to it. A moderator who needed a photo off a public page had only
/// deletion, which destroys the file and cannot be undone if the complaint turns out to be wrong.
/// <see cref="SetVisibility"/> is the writer that column was added for: the row and the bytes stay,
/// the public page stops showing it, and putting it back is one more press.
/// </para>
/// <para>
/// <b>When storage is not configured</b> the upload route answers 503 and writes no database row,
/// exactly as the owner's does: a row pointing at bytes that were never stored is a permanently
/// broken image. Listing, hiding, reordering, relabelling and deleting a row all keep working,
/// because they are database operations — so staff can still take a photo off a page on a
/// deployment that cannot accept new ones.
/// </para>
/// </summary>
public static class SuperAdminListingMediaEndpoints
{
    public sealed record VisibilityRequest(bool? Hidden);

    public sealed record LabelRequest(string? Label);

    public static RouteGroupBuilder MapSuperAdminListingMediaEndpoints(this RouteGroupBuilder listings)
    {
        var group = listings.MapGroup("/{id:long}/media");
        group.MapGet("", List);
        // Read from HttpRequest by hand, as the owner's upload is, which also keeps the endpoint
        // clear of minimal-API antiforgery metadata: this API is authenticated by a bearer token,
        // so a cross-site form post cannot carry the caller's credentials in the first place.
        // Per-IP, on top of the budget's per-owner counter -- which staff uploads do not reach,
        // because staff are not a `users` row. See Program.cs.
        group.MapPost("", Upload).RequireRateLimiting(MediaRateLimitPolicy.Upload);
        group.MapPost("/{mediaId:long}/move", Move);
        group.MapPut("/{mediaId:long}/visibility", SetVisibility);
        group.MapPut("/{mediaId:long}/label", SetLabel);
        group.MapDelete("/{mediaId:long}", Delete);
        return listings;
    }

    private static async Task<(AdminIdentity? Admin, IResult? Refusal)> Gate(
        ClaimsPrincipal principal, SqlDatabase db, CancellationToken ct)
    {
        var admin = await AdminAccess.Load(db, principal, ct);
        if (admin is null)
        {
            return (null, Results.Unauthorized());
        }
        return (admin, AdminAccess.AuthorizeSuper(admin, AdminPermissions.ListingsEdit));
    }

    /// <summary>
    /// True when the listing exists and is a listing rather than a staged copy or an unsaved
    /// placeholder (S0034). With a transaction it also locks the row, which is what makes the
    /// allowance count taken afterwards reliable.
    /// </summary>
    private static async Task<bool> ListingExists(
        SqlConnection conn, SqlTransaction? tx, long listingId, CancellationToken ct)
    {
        var lockHint = tx is null ? string.Empty : " WITH (UPDLOCK, ROWLOCK)";
        await using var command = new SqlCommand(
            $@"SELECT TOP (1) 1 FROM dbo.listings{lockHint}
               WHERE id = @listing AND staged_for_listing_id IS NULL AND is_placeholder = 0
                 AND status <> 'archived'",
            conn, tx);
        command.Parameters.AddWithValue("listing", listingId);
        return await command.ExecuteScalarAsync(ct) is not null;
    }

    // ---- what this listing has -----------------------------------------------------------------

    private static async Task<IResult> List(
        long id, ClaimsPrincipal principal, SqlDatabase db, IMediaStorage storage, CancellationToken ct)
    {
        var (_, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        var allowance = await ReadAllowance(conn, null, id, storage.IsConfigured, ct);
        if (allowance is null)
        {
            return Results.NotFound();
        }

        // The same shape the owner's screen reads, through the same projection, so one display
        // component serves both and the public URL cannot drift between them.
        return Results.Ok(new OwnerMediaEndpoints.MediaDto(
            allowance,
            await OwnerMediaEndpoints.ReadItems(conn, id, storage, ct)));
    }

    // ---- adding a file -------------------------------------------------------------------------

    private static async Task<IResult> Upload(
        long id,
        HttpRequest request,
        ClaimsPrincipal principal,
        SqlDatabase db,
        IMediaStorage storage,
        MediaStorageSettings budget,
        ILogger<SuperAdminMediaUpload> logger,
        CancellationToken ct)
    {
        var (admin, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        if (!storage.IsConfigured)
        {
            /* Nothing is written to the database either. This is the state QA is in: no Media:*
               configuration at all, so IMediaStorage is UnconfiguredMediaStorage. The screen reads
               this from the allowance and says so, rather than offering a button that cannot work. */
            return Results.Problem(
                "Uploads are not available right now: no media storage is configured.",
                statusCode: StatusCodes.Status503ServiceUnavailable);
        }

        if (budget.UploadsDisabled)
        {
            // The kill switch (Media:UploadsDisabled). Separate from "nothing configured" so the
            // message says which of the two it is.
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
        if (!Enum.TryParse<MediaKind>(form["kind"], ignoreCase: true, out var kind))
        {
            return Results.ValidationProblem(new Dictionary<string, string[]>
            {
                ["kind"] = ["Choose logo, photo, video or award."],
            });
        }

        // An award's heading, on the same rule as the owner's upload: required for an award,
        // ignored for everything else. A certificate with no caption is a picture of a piece of
        // paper, which is the one thing the feature is not.
        var label = form["label"].ToString().Trim();
        if (kind == MediaKind.Award)
        {
            if (label.Length == 0)
            {
                return Results.ValidationProblem(new Dictionary<string, string[]>
                {
                    ["label"] = ["Give this award or certification a heading."],
                });
            }
            if (label.Length > OwnerMediaEndpoints.MaxLabelLength)
            {
                return Results.ValidationProblem(new Dictionary<string, string[]>
                {
                    ["label"] = [$"Keep the heading under {OwnerMediaEndpoints.MaxLabelLength} characters."],
                });
            }
        }
        else
        {
            label = string.Empty;
        }

        var file = form.Files["file"];
        if (file is null)
        {
            return Results.ValidationProblem(new Dictionary<string, string[]> { ["file"] = ["Choose a file."] });
        }

        // ---- what the file actually is ---------------------------------------------------------
        /* The same gate as the owner's route, through the same method: size from the stream, format
           from the bytes, container structure walked. Staff are trusted with moderation, not with
           putting a file in the bucket that a browser cannot play. */
        MediaValidation inspection;
        await using (var inspect = file.OpenReadStream())
        {
            inspection = MediaFile.Validate(inspect, kind, file.Length);
        }

        if (!inspection.Ok)
        {
            return Results.Problem(inspection.Message, statusCode: inspection.StatusCode);
        }

        var contentType = inspection.ContentType!;
        var size = inspection.Size;
        var byteSize = file.Length;
        var storageKey = MediaFile.NewStorageKey(id, kind, contentType);

        // ---- the allowance, read cheaply so a full gallery reserves nothing --------------------
        await using (var preflightConn = await db.OpenConnectionAsync(ct))
        {
            var preflight = await ReadAllowance(preflightConn, null, id, uploadsAvailable: true, ct);
            if (preflight is null)
            {
                return Results.NotFound();
            }

            if (AllowanceRefusal(preflight, kind) is { } early)
            {
                return early;
            }
        }

        // ---- the storage budget -----------------------------------------------------------------
        /* userId is null: staff are not a `users` row (see the INSERT below), so the per-owner
           upload rate limit does not apply to them. They are a handful of named accounts behind an
           MFA gate, and the per-IP limiter in Program.cs still covers the route. The *budget* is
           not optional for anybody -- a staff upload fills the same bucket. */
        var reservation = await MediaBudget.ReserveAsync(
            db, budget, storageKey, byteSize, MediaBudget.LedgerKind(kind), id, userId: null, ct);

        switch (reservation.Outcome)
        {
            case MediaBudget.Outcome.StorageFull:
                logger.LogWarning(
                    "Staff upload refused: the media storage cap would be exceeded. Used {Used} of {Cap} bytes.",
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

        // ---- the bytes --------------------------------------------------------------------------
        try
        {
            await using var content = file.OpenReadStream();
            await storage.SaveAsync(storageKey, contentType, content, ct);
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Staff upload to media storage failed for listing {ListingId}.", id);
            await MediaBudget.ReleaseAsync(db, reservation.Id, "storage write failed");
            return Results.Problem(
                "The file could not be stored. Please try again.",
                statusCode: StatusCodes.Status502BadGateway);
        }

        // ---- the row, the audit entry and the committed bytes -----------------------------------
        try
        {
            await using var conn = await db.OpenConnectionAsync(ct);
            await using var tx = await conn.BeginSqlTransactionAsync(ct);

            // Re-read under a lock on the listing: between the cheap check and here, another upload
            // may have taken the last slot. This is the check that counts.
            var allowance = await ReadAllowance(conn, tx, id, uploadsAvailable: true, ct);
            if (allowance is null)
            {
                await Abandon(db, storage, reservation.Id, storageKey, "listing not found at commit");
                return Results.NotFound();
            }

            if (AllowanceRefusal(allowance, kind) is { } refusedLate)
            {
                await Abandon(db, storage, reservation.Id, storageKey, "allowance full at commit");
                return refusedLate;
            }

            long mediaId;
            await using (var insert = new SqlCommand(
                @"INSERT INTO dbo.listing_media (listing_id, kind, storage_key, content_type, byte_size, width, height, sort_order, label, created_by_user_id)
                  OUTPUT inserted.id
                  VALUES (@listing, @kind, @key, @type, @size, @width, @height,
                          COALESCE((SELECT max(sort_order) + 1 FROM dbo.listing_media WHERE listing_id = @listing AND kind = @kind), 0),
                          @label,
                          /* No user id: staff are not a `users` row, and the column is a foreign key to
                             one. Who added it is in the audit row below, with the admin's id. */
                          NULL)", conn, tx))
            {
                insert.Parameters.AddWithValue("listing", id);
                insert.Parameters.AddWithValue("kind", kind.ToString().ToLowerInvariant());
                insert.Parameters.AddWithValue("key", storageKey);
                insert.Parameters.AddWithValue("type", contentType);
                insert.Parameters.AddWithValue("size", byteSize);
                insert.Parameters.AddWithValue("width", (object?)size?.Width ?? DBNull.Value);
                insert.Parameters.AddWithValue("height", (object?)size?.Height ?? DBNull.Value);
                insert.Parameters.Add(new SqlParameter("label", SqlDbType.NVarChar, OwnerMediaEndpoints.MaxLabelLength)
                {
                    Value = label.Length == 0 ? DBNull.Value : label,
                });
                mediaId = (long)(await insert.ExecuteScalarAsync(ct))!;
            }

            await AuditLog.WriteAsync(
                conn, tx, admin!.Id, "listing.media.added", "listing", id.ToString(), request.HttpContext,
                new { mediaId, kind = kind.ToString().ToLowerInvariant(), contentType, bytes = byteSize }, ct);

            if (!await MediaBudget.CommitAsync(conn, tx, reservation.Id, ct))
            {
                await tx.RollbackAsync(CancellationToken.None);
                await Abandon(db, storage, reservation.Id, storageKey, "reservation expired before commit");
                logger.LogWarning("Staff upload abandoned: reservation {Reservation} expired mid-upload.", reservation.Id);
                return Results.Problem(
                    "That upload took too long and was not saved. Please try again.",
                    statusCode: StatusCodes.Status409Conflict);
            }

            await tx.CommitAsync(ct);

            return Results.Created(
                $"/api/v1/super-admin/listings/{id}/media/{mediaId}",
                new OwnerMediaEndpoints.MediaItemDto(
                    mediaId, kind.ToString().ToLowerInvariant(), storage.PublicUrl(storageKey), contentType,
                    byteSize, size?.Width, size?.Height, 0, false, DateTimeOffset.UtcNow,
                    label.Length == 0 ? null : label));
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Recording the staff-uploaded file failed for listing {ListingId}.", id);
            await Abandon(db, storage, reservation.Id, storageKey, "recording the row failed");
            throw;
        }
    }

    /// <summary>Why this kind cannot be added under the listing's plan, or null when it can.</summary>
    /// <remarks>
    /// The wording is the owner route's, deliberately: staff and owner see the same sentence about
    /// the same plan. It is duplicated rather than shared because the two allowance DTOs are read
    /// by different queries -- one with an ownership join, one without.
    /// </remarks>
    private static IResult? AllowanceRefusal(OwnerMediaEndpoints.MediaAllowanceDto allowance, MediaKind kind)
    {
        var (limit, used) = kind switch
        {
            MediaKind.Logo => (allowance.LogoLimit, allowance.LogosUsed),
            MediaKind.Photo => (allowance.PhotoLimit, allowance.PhotosUsed),
            MediaKind.Award => (allowance.AwardLimit, allowance.AwardsUsed),
            _ => (allowance.VideoLimit, allowance.VideosUsed),
        };

        if (used < limit)
        {
            return null;
        }

        var what = kind.ToString().ToLowerInvariant();
        return Results.Problem(
            limit == 0
                ? $"The {allowance.PlanName} plan does not include {what}s."
                : $"The {allowance.PlanName} plan allows {limit} {what}{(limit == 1 ? "" : "s")}. Remove one first.",
            statusCode: StatusCodes.Status409Conflict);
    }

    /// <summary>
    /// Undoes an upload that was stored but could not be recorded: the object goes and the
    /// reservation is released. Neither step may throw -- the original error is the one worth
    /// reporting, and an object left behind is what `media-reconcile` reports as an orphan.
    /// </summary>
    private static async Task Abandon(
        SqlDatabase db, IMediaStorage storage, long reservationId, string storageKey, string reason)
    {
        try
        {
            await storage.DeleteAsync(storageKey, CancellationToken.None);
        }
        catch (Exception)
        {
            // Left for media-reconcile to report as an orphan.
        }

        try
        {
            await MediaBudget.ReleaseAsync(db, reservationId, reason);
        }
        catch (Exception)
        {
            // Expires by itself; see MediaStorageSettings.ReservationMinutes.
        }
    }

    // ---- ordering ------------------------------------------------------------------------------

    /// <summary>
    /// Moves one file one place earlier or later among its own kind, by swapping positions with its
    /// neighbour.
    /// </summary>
    /// <remarks>
    /// A swap rather than a renumbering, as on the owner's route: it touches two rows, so two people
    /// reordering at once cannot leave the gallery half-renumbered.
    /// </remarks>
    private static async Task<IResult> Move(
        long id, long mediaId, string? direction, ClaimsPrincipal principal, SqlDatabase db,
        HttpContext http, CancellationToken ct)
    {
        var (admin, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        var earlier = direction switch
        {
            "up" => true,
            "down" => false,
            _ => (bool?)null,
        };
        if (earlier is null)
        {
            return Results.ValidationProblem(new Dictionary<string, string[]> { ["direction"] = ["Send up or down."] });
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        string kind;
        int sortOrder;
        await using (var find = new SqlCommand(
            // UPDLOCK on the media row only: the listing is read, not changed.
            @"SELECT m.kind, m.sort_order
              FROM dbo.listing_media m WITH (UPDLOCK, ROWLOCK)
              JOIN dbo.listings li ON li.id = m.listing_id
              WHERE m.id = @media AND m.listing_id = @listing
                AND li.staged_for_listing_id IS NULL AND li.is_placeholder = 0", conn, tx))
        {
            find.Parameters.AddWithValue("media", mediaId);
            find.Parameters.AddWithValue("listing", id);
            await using var reader = await find.ExecuteReaderAsync(ct);
            if (!await reader.ReadAsync(ct))
            {
                return Results.NotFound();
            }
            kind = reader.GetString(0);
            sortOrder = reader.GetInt32(1);
        }

        long? neighbourId = null;
        var neighbourOrder = 0;
        await using (var neighbour = new SqlCommand(
            /* "the row just before this one, in (sort_order, id) order". SQL Server cannot compare
               the pair directly, so it is written out: a smaller sort_order, or the same one and a
               smaller id. */
            $@"SELECT TOP (1) id, sort_order
               FROM dbo.listing_media WITH (UPDLOCK, ROWLOCK)
               WHERE listing_id = @listing AND kind = @kind
                 AND (sort_order {(earlier.Value ? "<" : ">")} @order
                      OR (sort_order = @order AND id {(earlier.Value ? "<" : ">")} @media))
               ORDER BY sort_order {(earlier.Value ? "DESC" : "ASC")}, id {(earlier.Value ? "DESC" : "ASC")}",
            conn, tx))
        {
            neighbour.Parameters.AddWithValue("listing", id);
            neighbour.Parameters.AddWithValue("kind", kind);
            neighbour.Parameters.AddWithValue("order", sortOrder);
            neighbour.Parameters.AddWithValue("media", mediaId);
            await using var reader = await neighbour.ExecuteReaderAsync(ct);
            if (await reader.ReadAsync(ct))
            {
                neighbourId = reader.GetInt64(0);
                neighbourOrder = reader.GetInt32(1);
            }
        }

        if (neighbourId is null)
        {
            /* Already first or last. Not an error: the button had nothing to do, and nothing is
               audited because nothing happened. The rollback waits until here because the reader
               has to be closed before the connection can carry another statement. */
            await tx.RollbackAsync(ct);
            return Results.NoContent();
        }

        // Equal sort_order values can exist (a tie broken by id); swapping those would change
        // nothing, so the moved row is pushed past its neighbour instead.
        var (mine, theirs) = sortOrder == neighbourOrder
            ? (earlier.Value ? neighbourOrder - 1 : neighbourOrder + 1, neighbourOrder)
            : (neighbourOrder, sortOrder);

        await using (var update = new SqlCommand(
            @"UPDATE dbo.listing_media SET sort_order = CASE id WHEN @media THEN @mine ELSE @theirs END
              WHERE id IN (@media, @neighbour)", conn, tx))
        {
            update.Parameters.AddWithValue("media", mediaId);
            update.Parameters.AddWithValue("neighbour", neighbourId.Value);
            update.Parameters.AddWithValue("mine", mine);
            update.Parameters.AddWithValue("theirs", theirs);
            await update.ExecuteNonQueryAsync(ct);
        }

        await AuditLog.WriteAsync(
            conn, tx, admin!.Id, "listing.media.reordered", "listing", id.ToString(), http,
            new { mediaId, kind, direction }, ct);

        await tx.CommitAsync(ct);
        return Results.NoContent();
    }

    // ---- hiding --------------------------------------------------------------------------------

    /// <summary>
    /// Takes one file off the public page, or puts it back, without destroying it.
    /// </summary>
    /// <remarks>
    /// The writer <c>listing_media.is_hidden</c> was added for. Before this, a moderator who needed
    /// a photo off a listing had only deletion — which removes the bytes and cannot be undone when
    /// the complaint turns out to be mistaken. Hiding keeps the row and the file; the public page
    /// stops showing it because <c>dbo.listing_visible_media</c> filters on this column, and the
    /// staff screen still lists it so somebody can put it back.
    ///
    /// <para>
    /// Hiding does not free an allowance slot. <c>ReadAllowance</c> counts rows where
    /// <c>is_hidden = 0</c>, so a hidden photo stops costing a slot and a plan's worth of visible
    /// photos is what the plan actually allows. That falls out of the owner's own counting and is
    /// asserted in the database check rather than restated here.
    /// </para>
    /// </remarks>
    private static async Task<IResult> SetVisibility(
        long id, long mediaId, VisibilityRequest? request, ClaimsPrincipal principal, SqlDatabase db,
        HttpContext http, CancellationToken ct)
    {
        var (admin, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        if (request?.Hidden is null)
        {
            return Results.ValidationProblem(new Dictionary<string, string[]>
            {
                ["hidden"] = ["Send hidden: true to take this off the page, or false to put it back."],
            });
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        /* The UPDATE is the authorisation and the existence check at once: a media id on a staged
           copy, a placeholder or another listing matches nothing and changes nothing. OUTPUT tells
           us what it was, so an audit row can record a change that actually happened. */
        string? kind = null;
        var wasHidden = false;
        await using (var update = new SqlCommand(
            @"UPDATE m
              SET is_hidden = @hidden
              OUTPUT deleted.kind, deleted.is_hidden
              FROM dbo.listing_media m
              JOIN dbo.listings li ON li.id = m.listing_id
              WHERE m.id = @media AND m.listing_id = @listing
                AND li.staged_for_listing_id IS NULL AND li.is_placeholder = 0", conn, tx))
        {
            update.Parameters.AddWithValue("hidden", request.Hidden.Value);
            update.Parameters.AddWithValue("media", mediaId);
            update.Parameters.AddWithValue("listing", id);
            await using var reader = await update.ExecuteReaderAsync(ct);
            if (await reader.ReadAsync(ct))
            {
                kind = reader.GetString(0);
                wasHidden = reader.GetBoolean(1);
            }
        }

        if (kind is null)
        {
            return Results.NotFound();
        }

        if (wasHidden == request.Hidden.Value)
        {
            // It was already in the state asked for. Nothing changed, so nothing is audited; the
            // answer is still success, because the caller's intent holds.
            await tx.RollbackAsync(ct);
            return Results.NoContent();
        }

        await AuditLog.WriteAsync(
            conn, tx, admin!.Id,
            request.Hidden.Value ? "listing.media.hidden" : "listing.media.shown",
            "listing", id.ToString(), http, new { mediaId, kind }, ct);

        await tx.CommitAsync(ct);
        return Results.NoContent();
    }

    // ---- an award's heading --------------------------------------------------------------------

    /// <summary>
    /// Corrects the heading on an award or certification.
    /// </summary>
    /// <remarks>
    /// Only an award carries one (S0041), so this refuses any other kind rather than quietly
    /// writing a label nothing will ever display. A misspelt award heading was otherwise a
    /// delete-and-re-upload, which on a deployment with no storage configured was no fix at all.
    /// </remarks>
    private static async Task<IResult> SetLabel(
        long id, long mediaId, LabelRequest? request, ClaimsPrincipal principal, SqlDatabase db,
        HttpContext http, CancellationToken ct)
    {
        var (admin, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        var label = request?.Label?.Trim() ?? string.Empty;
        if (label.Length == 0)
        {
            return Results.ValidationProblem(new Dictionary<string, string[]>
            {
                ["label"] = ["Give this award or certification a heading."],
            });
        }
        if (label.Length > OwnerMediaEndpoints.MaxLabelLength)
        {
            return Results.ValidationProblem(new Dictionary<string, string[]>
            {
                ["label"] = [$"Keep the heading under {OwnerMediaEndpoints.MaxLabelLength} characters."],
            });
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        var changed = 0;
        await using (var update = new SqlCommand(
            @"UPDATE m
              SET label = @label
              FROM dbo.listing_media m
              JOIN dbo.listings li ON li.id = m.listing_id
              WHERE m.id = @media AND m.listing_id = @listing AND m.kind = 'award'
                AND li.staged_for_listing_id IS NULL AND li.is_placeholder = 0", conn, tx))
        {
            update.Parameters.Add(new SqlParameter("label", SqlDbType.NVarChar, OwnerMediaEndpoints.MaxLabelLength)
            {
                Value = label,
            });
            update.Parameters.AddWithValue("media", mediaId);
            update.Parameters.AddWithValue("listing", id);
            changed = await update.ExecuteNonQueryAsync(ct);
        }

        if (changed == 0)
        {
            return Results.NotFound();
        }

        await AuditLog.WriteAsync(
            conn, tx, admin!.Id, "listing.media.relabelled", "listing", id.ToString(), http,
            new { mediaId, label }, ct);

        await tx.CommitAsync(ct);
        return Results.NoContent();
    }

    // ---- removing a file -----------------------------------------------------------------------

    private static async Task<IResult> Delete(
        long id, long mediaId, ClaimsPrincipal principal, SqlDatabase db, IMediaStorage storage,
        HttpContext http, CancellationToken ct)
    {
        var (admin, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        string? storageKey = null;
        string? kind = null;
        var byteSize = 0L;
        await using (var command = new SqlCommand(
            // byte_size comes out with the key because the storage ledger has to be told how much
            // room was freed, and after this statement the row is gone.
            @"DELETE m
              OUTPUT deleted.storage_key, deleted.kind, deleted.byte_size
              FROM dbo.listing_media m
              JOIN dbo.listings li ON li.id = m.listing_id
              WHERE m.id = @media AND m.listing_id = @listing
                AND li.staged_for_listing_id IS NULL AND li.is_placeholder = 0", conn, tx))
        {
            command.Parameters.AddWithValue("media", mediaId);
            command.Parameters.AddWithValue("listing", id);
            await using var reader = await command.ExecuteReaderAsync(ct);
            if (await reader.ReadAsync(ct))
            {
                storageKey = reader.GetString(0);
                kind = reader.GetString(1);
                byteSize = reader.GetInt64(2);
            }
        }

        if (storageKey is null)
        {
            return Results.NotFound();
        }

        await AuditLog.WriteAsync(
            conn, tx, admin!.Id, "listing.media.deleted", "listing", id.ToString(), http,
            new { mediaId, kind }, ct);

        await tx.CommitAsync(ct);

        /* The bytes go only when no row points at them any more (S0034). A staged copy of a
           published listing shares each photo's storage key with the published row, so deleting one
           side must not take the file the other side is serving. Asked after the commit, so "still
           referenced" means a row that survives this delete.

           If removing the bytes fails the consequence is a file nobody references, which is better
           than a listing still showing a photo staff deleted. */
        if (storage.IsConfigured && !await OwnerMediaEndpoints.StillReferenced(db, storageKey, ct))
        {
            await storage.DeleteAsync(storageKey, ct);

            // The ledger gives the room back only once the object itself has gone -- a staged copy
            // still pointing at the key means the bytes are still there and still counted.
            await MediaBudget.RecordDeletionAsync(db, byteSize, ct);
        }

        return Results.NoContent();
    }

    // ---- shared reads --------------------------------------------------------------------------

    /// <summary>
    /// The listing's plan and what it has used, with no ownership join — the one real difference
    /// from <c>OwnerMediaEndpoints.ReadAllowance</c>. Passed a transaction it also locks the listing
    /// row, which is what makes the allowance count reliable against a concurrent upload.
    /// </summary>
    private static async Task<OwnerMediaEndpoints.MediaAllowanceDto?> ReadAllowance(
        SqlConnection conn, SqlTransaction? tx, long listingId, bool uploadsAvailable, CancellationToken ct)
    {
        await using var command = new SqlCommand(
            /* The allowance comes from listing_entitlements, never from li.plan_slug: that column
               says what was bought, the view says what is still paid for. Reading the column here is
               how a lapsed listing would keep its four banner slots. */
            @"SELECT e.effective_plan_slug, e.effective_plan_name, e.photo_limit, e.video_limit, e.logo_limit,
                     e.media_limits_confirmed,
                     (SELECT COUNT_BIG(*) FROM dbo.listing_media m WHERE m.listing_id = li.id AND m.kind = 'photo' AND m.is_hidden = 0),
                     (SELECT COUNT_BIG(*) FROM dbo.listing_media m WHERE m.listing_id = li.id AND m.kind = 'video' AND m.is_hidden = 0),
                     (SELECT COUNT_BIG(*) FROM dbo.listing_media m WHERE m.listing_id = li.id AND m.kind = 'logo' AND m.is_hidden = 0),
                     e.paid_until, e.is_verified,
                     e.award_limit,
                     (SELECT COUNT_BIG(*) FROM dbo.listing_media m WHERE m.listing_id = li.id AND m.kind = 'award' AND m.is_hidden = 0)
              FROM dbo.listings li" + (tx is null ? "" : " WITH (UPDLOCK, ROWLOCK)") + @"
              JOIN dbo.listing_entitlements e ON e.listing_id = li.id
              WHERE li.id = @listing AND li.status <> 'archived'
                AND li.staged_for_listing_id IS NULL AND li.is_placeholder = 0",
            conn, tx);
        command.Parameters.AddWithValue("listing", listingId);

        await using var reader = await command.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct))
        {
            return null;
        }

        return new OwnerMediaEndpoints.MediaAllowanceDto(
            reader.GetString(0),
            reader.GetString(1),
            reader.GetInt32(2),
            reader.GetInt32(3),
            reader.GetInt32(4),
            AwardLimit: reader.GetInt32(11),
            PhotosUsed: (int)reader.GetInt64(6),
            VideosUsed: (int)reader.GetInt64(7),
            LogosUsed: (int)reader.GetInt64(8),
            AwardsUsed: (int)reader.GetInt64(12),
            LimitsConfirmed: reader.GetBoolean(5),
            UploadsAvailable: uploadsAvailable,
            PaidUntil: reader.IsDBNull(9) ? null : reader.GetDateTimeOffset(9),
            Verified: reader.GetBoolean(10));
    }
}

/// <summary>Only a name for the upload logger, so the log category reads sensibly.</summary>
public sealed class SuperAdminMediaUpload;
