using System.Data;
using BusinessDirectory.Api.Data;
using BusinessDirectory.Api.Listings;
using System.Security.Claims;
using BusinessDirectory.Api.Media;
using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Endpoints;

/// <summary>
/// A listing's photos, logo and video, under /api/v1/me/listings/{id}/media.
///
/// Three things are enforced here and nowhere else:
///   * ownership — every statement joins business_members, so another owner's listing is "not found";
///   * the plan's allowance — counted inside the same transaction that inserts the row, so two
///     uploads racing cannot both slip past the last free slot;
///   * what the file actually is — decided from its first bytes, never from the name or the
///     Content-Type the caller sent.
/// </summary>
public static class OwnerMediaEndpoints
{
    /// <summary>`listing_media.label` is `nvarchar(120)` in S0041, and the owner form says so.</summary>
    public const int MaxLabelLength = 120;

    public sealed record MediaItemDto(
        long Id,
        string Kind,
        string Url,
        string ContentType,
        long ByteSize,
        int? Width,
        int? Height,
        int SortOrder,
        /// <summary>D10: over-allowance media after a downgrade. Kept, not deleted, and not shown publicly.</summary>
        bool IsHidden,
        DateTimeOffset CreatedAt,
        /// <summary>The heading an award carries (S0041). Null for a logo, a photo and a video.</summary>
        string? Label = null);

    /// <param name="LimitsConfirmed">
    /// False while the per-tier allowances are still provisional (see V0008). The owner screens say so
    /// rather than presenting an unconfirmed number as a promise.
    /// </param>
    /// <param name="UploadsAvailable">
    /// False when no storage is configured; the UI then explains it instead of offering a button that cannot work.
    /// </param>
    public sealed record MediaAllowanceDto(
        string PlanSlug,
        string PlanName,
        int PhotoLimit,
        int VideoLimit,
        int LogoLimit,
        /// <summary>
        /// Awards and certifications (S0041). Its own column on `plans`, so it is enforced
        /// independently of <paramref name="PhotoLimit"/> -- a full gallery never costs an award slot.
        /// </summary>
        int AwardLimit,
        int PhotosUsed,
        int VideosUsed,
        int LogosUsed,
        int AwardsUsed,
        bool LimitsConfirmed,
        bool UploadsAvailable,
        /// <summary>
        /// When the paid period runs out, or null on the free plan. The owner screen shows this so a
        /// listing that is about to lapse says so before the allowance drops.
        /// </summary>
        DateTimeOffset? PaidUntil = null,
        /// <summary>True while a paid period is running, which is also what puts the badge on the listing.</summary>
        bool Verified = false);

    public sealed record MediaDto(MediaAllowanceDto Allowance, List<MediaItemDto> Items);

    public static RouteGroupBuilder MapOwnerMediaEndpoints(this RouteGroupBuilder listings)
    {
        /* Uploading, moving and deleting media is refused for a listing that is on the site:
           it is edited through a staged copy (S0034). On the group, so a route added here later is
           covered without anybody remembering. */
        var group = listings.MapGroup("/{id:long}/media").RefuseWritesToPublishedListings();
        group.MapGet("", List);
        /* The form is read from HttpRequest by hand, which also keeps the endpoint clear of minimal-API
           antiforgery metadata: this API is authenticated by a bearer token, not by a cookie, so a
           cross-site form post cannot carry the caller's credentials in the first place.

           The per-IP upload limit is on top of the per-owner one MediaBudget counts: the cheap
           refusals happen before a reservation exists, so they leave nothing for a per-owner counter
           to see. See Program.cs. */
        group.MapPost("", Upload).RequireRateLimiting(MediaRateLimitPolicy.Upload);
        group.MapPost("/{mediaId:long}/move", Move);
        group.MapDelete("/{mediaId:long}", Delete);
        return group;
    }

    // ------------------------------------------------------------------ list
    private static async Task<IResult> List(
        long id, ClaimsPrincipal principal, SqlDatabase db, IMediaStorage storage, CancellationToken ct)
    {
        if (!MeEndpoints.TryGetUserId(principal, out var userId))
        {
            return Results.Unauthorized();
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        var allowance = await ReadAllowance(conn, null, userId, id, storage.IsConfigured, ct);
        if (allowance is null)
        {
            return Results.NotFound();
        }

        var items = await ReadItems(conn, id, storage, ct);
        return Results.Ok(new MediaDto(allowance, items));
    }

    // ------------------------------------------------------------------ upload
    /// <summary>
    /// Adds one file to a listing.
    ///
    /// <para>
    /// Five gates, in this order, and the order is the point: the cheap refusals happen before
    /// anything is written or sent anywhere.
    /// </para>
    ///
    /// <list type="number">
    ///   <item><b>What the file is</b> -- <see cref="MediaFile.Validate"/>, from the bytes. Size,
    ///   format and container structure. Nothing has been reserved or stored yet.</item>
    ///   <item><b>The plan's allowance</b> -- read without a lock, purely to fail fast. The
    ///   authoritative check is gate 5.</item>
    ///   <item><b>The storage budget and the rate limit</b> -- <see cref="MediaBudget.ReserveAsync"/>.
    ///   From here on there is a reservation to release if anything goes wrong.</item>
    ///   <item><b>The bytes</b> -- into the bucket, under a key nothing can collide with.</item>
    ///   <item><b>The row</b> -- allowance re-checked under a lock on the listing, the
    ///   <c>listing_media</c> row inserted and the reservation committed, all in one transaction.</item>
    /// </list>
    /// </summary>
    private static async Task<IResult> Upload(
        long id,
        HttpRequest request,
        ClaimsPrincipal principal,
        SqlDatabase db,
        IMediaStorage storage,
        MediaStorageSettings budget,
        ILogger<OwnerMediaUpload> logger,
        CancellationToken ct)
    {
        if (!MeEndpoints.TryGetUserId(principal, out var userId))
        {
            return Results.Unauthorized();
        }

        if (!storage.IsConfigured)
        {
            // Nothing is written to the database either: a row pointing at bytes that were never
            // stored would show as a permanently broken image.
            return Results.Problem("Uploads are not available right now.", statusCode: StatusCodes.Status503ServiceUnavailable);
        }

        if (budget.UploadsDisabled)
        {
            // The kill switch (Media:UploadsDisabled). Separate from "no storage configured" so the
            // log and the message say which of the two it is.
            return Results.Problem(
                "Uploads are paused at the moment. Please try again later.",
                statusCode: StatusCodes.Status503ServiceUnavailable);
        }

        if (!request.HasFormContentType)
        {
            return Results.Problem("Send the file as multipart/form-data.", statusCode: StatusCodes.Status415UnsupportedMediaType);
        }

        var form = await request.ReadFormAsync(ct);
        if (!Enum.TryParse<MediaKind>(form["kind"], ignoreCase: true, out var kind))
        {
            return Results.ValidationProblem(new Dictionary<string, string[]> { ["kind"] = ["Choose logo, photo, video or award."] });
        }

        /* An award's heading. Required for an award and ignored for everything else: a certificate
           with no caption is a picture of a piece of paper, which is the one thing this feature is
           not. Checked here rather than by a constraint, because which kinds carry a heading is the
           API's rule -- the same division as the link labels (S0029). */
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
            if (label.Length > MaxLabelLength)
            {
                return Results.ValidationProblem(new Dictionary<string, string[]>
                {
                    ["label"] = [$"Keep the heading under {MaxLabelLength} characters."],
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

        // ---- gate 1: what the file actually is -------------------------------------------------
        /* The whole of it: the real length from the stream, the format from the bytes, and the
           container structure walked through. The declared length and the filename are not
           consulted, so a renamed .svg, a 6 MB photo with Content-Length lying about it, and a MOV
           called .mp4 are all refused here. */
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
        var byteSize = file.Length;
        var storageKey = MediaFile.NewStorageKey(id, kind, contentType);

        // ---- gate 2: the allowance, read cheaply so a full gallery costs nothing ----------------
        await using (var conn = await db.OpenConnectionAsync(ct))
        {
            var preflight = await ReadAllowance(conn, null, userId, id, uploadsAvailable: true, ct);
            if (preflight is null)
            {
                return Results.NotFound();
            }

            if (AllowanceRefusal(preflight, kind) is { } refusal)
            {
                return refusal;
            }
        }

        // ---- gate 3: the storage budget and the rate limit --------------------------------------
        var reservation = await MediaBudget.ReserveAsync(
            db, budget, storageKey, byteSize, MediaBudget.LedgerKind(kind), id, userId, ct);

        switch (reservation.Outcome)
        {
            case MediaBudget.Outcome.StorageFull:
                logger.LogWarning(
                    "Upload refused: the media storage cap would be exceeded. Used {Used} of {Cap} bytes.",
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
                    "Uploads are paused at the moment. Please try again later.",
                    statusCode: StatusCodes.Status503ServiceUnavailable);
        }

        // ---- gate 4: the bytes ------------------------------------------------------------------
        /* The reservation is held from here, so every exit below releases it. The bucket is written
           before the row exists, which is the opposite of the old order -- it has to be, because the
           budget is taken outside the row's transaction now. The cost is an object with no row if
           the next step fails, and that is cleaned up both immediately (below) and by
           `media-reconcile`, which is why an orphan is a tidiness problem and not a correctness one. */
        try
        {
            await using var content = file.OpenReadStream();
            await storage.SaveAsync(storageKey, contentType, content, ct);
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Upload to media storage failed for listing {ListingId}.", id);
            await MediaBudget.ReleaseAsync(db, reservation.Id, "storage write failed");
            return Results.Problem("The file could not be stored. Please try again.", statusCode: StatusCodes.Status502BadGateway);
        }

        // ---- gate 5: the row, the allowance under a lock, and the committed bytes ---------------
        try
        {
            await using var conn = await db.OpenConnectionAsync(ct);
            await using var tx = await conn.BeginSqlTransactionAsync(ct);

            // Re-read under a lock on the listing row: between gate 2 and here, another upload may
            // have taken the last slot. This is the check that counts.
            var allowance = await ReadAllowance(conn, tx, userId, id, uploadsAvailable: true, ct);
            if (allowance is null)
            {
                await Abandon(db, storage, reservation.Id, storageKey, "listing not found at commit");
                return Results.NotFound();
            }

            if (AllowanceRefusal(allowance, kind) is { } refusal)
            {
                await Abandon(db, storage, reservation.Id, storageKey, "allowance full at commit");
                return refusal;
            }

            long mediaId;
            await using (var insert = new SqlCommand(
                @"INSERT INTO dbo.listing_media (listing_id, kind, storage_key, content_type, byte_size, width, height, sort_order, label, created_by_user_id)
                  OUTPUT inserted.id
                  VALUES (@listing, @kind, @key, @type, @size, @width, @height,
                          COALESCE((SELECT max(sort_order) + 1 FROM dbo.listing_media WHERE listing_id = @listing AND kind = @kind), 0),
                          @label, @user)", conn, tx))
            {
                insert.Parameters.AddWithValue("listing", id);
                insert.Parameters.AddWithValue("kind", kind.ToString().ToLowerInvariant());
                insert.Parameters.AddWithValue("key", storageKey);
                insert.Parameters.AddWithValue("type", contentType);
                insert.Parameters.AddWithValue("size", byteSize);
                insert.Parameters.AddWithValue("width", (object?)inspection.Size?.Width ?? DBNull.Value);
                insert.Parameters.AddWithValue("height", (object?)inspection.Size?.Height ?? DBNull.Value);
                insert.Parameters.Add(new SqlParameter("label", SqlDbType.NVarChar, MaxLabelLength)
                {
                    Value = label.Length == 0 ? DBNull.Value : label,
                });
                insert.Parameters.AddWithValue("user", userId);
                mediaId = (long)(await insert.ExecuteScalarAsync(ct))!;
            }

            /* The reservation becomes committed bytes in the same transaction as the row, so the
               ledger and the gallery commit or roll back together. False means the reservation had
               already expired and been swept -- the budget it was holding is gone, so the upload
               cannot be allowed to stand on it. */
            if (!await MediaBudget.CommitAsync(conn, tx, reservation.Id, ct))
            {
                await tx.RollbackAsync(CancellationToken.None);
                await Abandon(db, storage, reservation.Id, storageKey, "reservation expired before commit");
                logger.LogWarning("Upload abandoned: reservation {Reservation} expired mid-upload.", reservation.Id);
                return Results.Problem(
                    "That upload took too long and was not saved. Please try again.",
                    statusCode: StatusCodes.Status409Conflict);
            }

            await tx.CommitAsync(ct);

            return Results.Created($"/api/v1/me/listings/{id}/media/{mediaId}", new MediaItemDto(
                mediaId, kind.ToString().ToLowerInvariant(), storage.PublicUrl(storageKey), contentType,
                byteSize, inspection.Size?.Width, inspection.Size?.Height, 0, false, DateTimeOffset.UtcNow,
                label.Length == 0 ? null : label));
        }
        catch (Exception ex)
        {
            // The bytes are in the bucket and no row will ever reference them, so both the object and
            // the reservation go. Logged rather than swallowed: it is the path that leaves an orphan
            // if the delete also fails.
            logger.LogError(ex, "Recording the uploaded file failed for listing {ListingId}.", id);
            await Abandon(db, storage, reservation.Id, storageKey, "recording the row failed");
            throw;
        }
    }

    /// <summary>
    /// Why this kind cannot be added under the listing's plan, or null when it can.
    /// </summary>
    /// <remarks>
    /// One method because the check runs twice -- once cheaply before anything is reserved, once
    /// under a lock before the row is written -- and two copies of the wording would drift.
    /// </remarks>
    private static IResult? AllowanceRefusal(MediaAllowanceDto allowance, MediaKind kind)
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
    /// Undoes an upload that was stored but could not be recorded: the reservation goes back and the
    /// object is removed.
    /// </summary>
    /// <remarks>
    /// Neither step may throw -- this runs on failure paths, where the original error is the one
    /// worth reporting. A delete that fails leaves an orphaned object, which `media-reconcile`
    /// finds; a reservation that fails to release expires on its own.
    /// </remarks>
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

    // ------------------------------------------------------------------ reorder
    /// <summary>
    /// Moves one photo one place earlier or later, by swapping its position with its neighbour of
    /// the same kind. A swap rather than a renumbering: it touches two rows, so two owners reordering
    /// at once cannot leave the gallery in a half-renumbered state.
    /// </summary>
    private static async Task<IResult> Move(
        long id, long mediaId, string? direction, ClaimsPrincipal principal, SqlDatabase db, CancellationToken ct)
    {
        if (!MeEndpoints.TryGetUserId(principal, out var userId))
        {
            return Results.Unauthorized();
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

        // The business_members join is the authorisation, exactly as in the other handlers.
        string kind;
        int sortOrder;
        await using (var find = new SqlCommand(
            /* UPDLOCK on the media row only, which is what FOR NO KEY UPDATE OF m said: the
               listing and the membership are read, not changed. */
            @"SELECT m.kind, m.sort_order
              FROM dbo.listing_media m WITH (UPDLOCK, ROWLOCK)
              JOIN dbo.listings li ON li.id = m.listing_id
              JOIN dbo.business_members bm ON bm.business_id = li.business_id AND bm.user_id = @user
              WHERE m.id = @media AND m.listing_id = @listing", conn, tx))
        {
            find.Parameters.AddWithValue("user", userId);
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
            /* "the row just before this one, in (sort_order, id) order". PostgreSQL could compare
               the pair directly -- (sort_order, id) < (@order, @media) -- which SQL Server cannot, so
               it is written out: a smaller sort_order, or the same one and a smaller id. */
            $@"SELECT TOP (1) id, sort_order
               FROM dbo.listing_media WITH (UPDLOCK, ROWLOCK)
               WHERE listing_id = @listing AND kind = @kind
                 AND (sort_order {(earlier.Value ? "<" : ">")} @order
                      OR (sort_order = @order AND id {(earlier.Value ? "<" : ">")} @media))
               ORDER BY sort_order {(earlier.Value ? "DESC" : "ASC")}, id {(earlier.Value ? "DESC" : "ASC")}", conn, tx))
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
            // Already first or last. Not an error: the button simply had nothing to do. The rollback
            // waits until here because the reader above has to be closed before the connection is
            // free to carry another statement.
            await tx.RollbackAsync(ct);
            return Results.NoContent();
        }

        // Equal sort_order values can exist (a tie broken by id), and swapping those would change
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

        await tx.CommitAsync(ct);
        return Results.NoContent();
    }

    // ------------------------------------------------------------------ delete
    private static async Task<IResult> Delete(
        long id, long mediaId, ClaimsPrincipal principal, SqlDatabase db, IMediaStorage storage, CancellationToken ct)
    {
        if (!MeEndpoints.TryGetUserId(principal, out var userId))
        {
            return Results.Unauthorized();
        }

        // The join is the authorisation: a media id belonging to someone else's listing deletes nothing.
        string? storageKey;
        long byteSize;
        await using (var command = db.CreateCommand(
            /* DELETE ... USING becomes "DELETE <alias> FROM ... JOIN ...", and the row being
               removed is "deleted", not "inserted" -- an OUTPUT on a DELETE has no inserted row.

               byte_size comes out with the key because the storage ledger has to be told how much
               room was freed, and after this statement the row is gone. */
            @"DELETE m
              OUTPUT deleted.storage_key, deleted.byte_size
              FROM dbo.listing_media m
              JOIN dbo.listings li ON li.id = m.listing_id
              JOIN dbo.business_members bm ON bm.business_id = li.business_id AND bm.user_id = @user
              WHERE m.id = @media AND m.listing_id = @listing"))
        {
            command.Parameters.AddWithValue("user", userId);
            command.Parameters.AddWithValue("media", mediaId);
            command.Parameters.AddWithValue("listing", id);

            await using var reader = await command.ExecuteReaderAsync(ct);
            if (!await reader.ReadAsync(ct))
            {
                return Results.NotFound();
            }
            storageKey = reader.GetString(0);
            byteSize = reader.GetInt64(1);
        }

        /* The bytes go only when no row points at them any more (S0034).
        
           A staged copy of a published listing shares each photo's storage key with the published
           row -- copying the files to open an editor would be the wrong trade, and sharing is what
           makes "keep the live photo, drop it from my draft" mean anything. So deleting the staged
           row's photo must not delete the file the live page is serving.

           The row is already gone either way. If removing the bytes fails, the consequence is a file
           nobody references, which is better than a listing still showing a photo its owner
           deleted. */
        if (storage.IsConfigured && !await StillReferenced(db, storageKey, ct))
        {
            await storage.DeleteAsync(storageKey, ct);

            /* The ledger gives the room back only when the object itself has gone. A staged copy
               still pointing at the key means the bytes are still in the bucket and still counted,
               which is the whole reason this sits inside the same condition as the delete.

               Accounting, not a refund: R2 bills storage by the GB-hour, so these bytes have
               already cost whatever they cost this month. What this restores is headroom. */
            await MediaBudget.RecordDeletionAsync(db, byteSize, ct);
        }
        return Results.NoContent();
    }

    /// <summary>
    /// Whether any media row still points at this file.
    /// </summary>
    /// <remarks>
    /// Asked after the row has been deleted, so "yes" means another row -- a staged copy, or the
    /// published listing a staged copy was made from -- is still serving it.
    /// </remarks>
    /// <remarks><c>internal</c> for the same reason as <see cref="ReadItems"/>: the staged-copy
    /// sharing rule it encodes must be the same one the super-admin delete obeys.</remarks>
    internal static async Task<bool> StillReferenced(SqlDatabase db, string storageKey, CancellationToken ct)
    {
        await using var command = db.CreateCommand(
            "SELECT TOP (1) 1 FROM dbo.listing_media WHERE storage_key = @key");
        command.Parameters.Add(new SqlParameter("key", SqlDbType.NVarChar) { Value = storageKey });
        return await command.ExecuteScalarAsync(ct) is not null;
    }

    // ------------------------------------------------------------------ shared reads
    /// <summary>
    /// The listing's plan and what it has used so far, or null when this user does not own the listing.
    /// Passed a transaction, it also locks the listing row, which is what makes the quota check reliable.
    /// FOR NO KEY UPDATE rather than FOR UPDATE: it blocks a second uploader without blocking the
    /// foreign keys that point at the listing (its media, enquiries and reviews).
    /// </summary>
    private static async Task<MediaAllowanceDto?> ReadAllowance(
        SqlConnection conn, SqlTransaction? tx, long userId, long listingId, bool uploadsAvailable, CancellationToken ct)
    {
        await using var command = new SqlCommand(
            // The allowance comes from listing_entitlements, never from li.plan_slug directly: that
            // column says what was bought, while the view says what is still paid for. Reading the
            // column here is how an expired listing would keep its ten photo slots.
            @"SELECT e.effective_plan_slug, e.effective_plan_name, e.photo_limit, e.video_limit, e.logo_limit,
                     e.media_limits_confirmed,
                     (SELECT COUNT_BIG(*) FROM dbo.listing_media m WHERE m.listing_id = li.id AND m.kind = 'photo' AND m.is_hidden = 0),
                     (SELECT COUNT_BIG(*) FROM dbo.listing_media m WHERE m.listing_id = li.id AND m.kind = 'video' AND m.is_hidden = 0),
                     (SELECT COUNT_BIG(*) FROM dbo.listing_media m WHERE m.listing_id = li.id AND m.kind = 'logo' AND m.is_hidden = 0),
                     e.paid_until, e.is_verified,
                     e.award_limit,
                     (SELECT COUNT_BIG(*) FROM dbo.listing_media m WHERE m.listing_id = li.id AND m.kind = 'award' AND m.is_hidden = 0)
              FROM dbo.listings li" + (tx is null ? "" : " WITH (UPDLOCK, ROWLOCK)") + @"
              JOIN dbo.business_members bm ON bm.business_id = li.business_id AND bm.user_id = @user
              JOIN dbo.listing_entitlements e ON e.listing_id = li.id
              WHERE li.id = @listing AND li.status <> 'archived'",
            conn, tx);
        command.Parameters.AddWithValue("user", userId);
        command.Parameters.AddWithValue("listing", listingId);

        await using var reader = await command.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct))
        {
            return null;
        }

        return new MediaAllowanceDto(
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

    /// <remarks>
    /// <c>internal</c> rather than private: it reads by listing id and contains no ownership check,
    /// so <see cref="SuperAdminListingMediaEndpoints"/> projects a media row through this same
    /// method. A second copy of the projection would be a second place for the public URL and the
    /// award heading to drift.
    /// </remarks>
    internal static async Task<List<MediaItemDto>> ReadItems(
        SqlConnection conn, long listingId, IMediaStorage storage, CancellationToken ct)
    {
        await using var command = new SqlCommand(
            @"SELECT id, kind, storage_key, content_type, byte_size, width, height, sort_order, is_hidden, created_at, label
              FROM dbo.listing_media
              WHERE listing_id = @listing
              ORDER BY kind, sort_order, id", conn);
        command.Parameters.AddWithValue("listing", listingId);

        await using var reader = await command.ExecuteReaderAsync(ct);
        var items = new List<MediaItemDto>();
        while (await reader.ReadAsync(ct))
        {
            items.Add(new MediaItemDto(
                reader.GetInt64(0),
                reader.GetString(1),
                storage.PublicUrl(reader.GetString(2)),
                reader.GetString(3),
                reader.GetInt64(4),
                reader.IsDBNull(5) ? null : reader.GetInt32(5),
                reader.IsDBNull(6) ? null : reader.GetInt32(6),
                reader.GetInt32(7),
                reader.GetBoolean(8),
                reader.GetFieldValue<DateTimeOffset>(9),
                reader.IsDBNull(10) ? null : reader.GetString(10)));
        }
        return items;
    }
}

/// <summary>Only a name for the upload logger, so the log category reads sensibly.</summary>
public sealed class OwnerMediaUpload;
