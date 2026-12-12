using BusinessDirectory.Api.Data;
using System.Data;
using System.Net;
using System.Security.Claims;
using System.Text.Json;
using BusinessDirectory.Api.Auth;
using BusinessDirectory.Api.Listings;
using BusinessDirectory.Api.Notifications;
using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Endpoints;

/// <summary>
/// Listing moderation, under /api/v1/admin/listings. Raw parameterised SQL, no ORM.
///
/// An owner submits a listing (status "pending_review") and it stays invisible to the public until an admin
/// approves it. Approving sets "active" and stamps published_at; rejecting sets "rejected" and records the
/// reason the owner will read. Both write a row to audit_logs inside the same transaction as the change,
/// so a decision can never be applied without being recorded.
///
/// Every route is gated twice: the Admin policy only accepts a token with the admin audience, and each
/// handler then checks the permission the action needs against what the database says that admin holds now.
/// </summary>
public static class AdminListingEndpoints
{
    public sealed record RejectRequest(string? Reason);

    /// <summary>
    /// A correction to a listing that is already on the site.
    ///
    /// Notice what is not on it. There is no <c>Name</c>, because a staff rename moves the public
    /// URL and leaves a permanent redirect behind it (D62, D65) -- that is identity, not a
    /// correction, and it stays on the super-admin surface. There is no <c>ManagedBy</c>, which is
    /// part of what the Verified plan sells. There is no status, no locality and no featured flag:
    /// approve, reject, suspend and reinstate are their own routes with their own notifications, and
    /// moving a business to another area is not a typo being fixed.
    ///
    /// Leaving those fields off the record rather than ignoring them if sent is deliberate: a field
    /// the endpoint silently drops is a field somebody will build a form for.
    /// </summary>
    public sealed record ModeratedEditRequest(
        string? Description,
        string? AddressLine,
        string? Pincode,
        string? PhonePrimary,
        string? PhoneWhatsapp,
        string? WebsiteUrl,
        string? CategorySlug,
        double? Latitude,
        double? Longitude);

    /// <summary>One row in the queue: enough to triage without opening the listing.</summary>
    public sealed record QueueItemDto(
        long Id,
        string Name,
        string Status,
        string? CategoryName,
        string LocalityName,
        string? AddressLine,
        string PhonePrimary,
        DateTimeOffset CreatedAt,
        DateTimeOffset UpdatedAt,
        /// <summary>
        /// Whether this listing is paid up right now, from listing_entitlements. A moderator was
        /// previously given no way to tell a paying business from a free one, which matters when
        /// deciding whether to suspend one.
        /// </summary>
        bool IsVerified,
        DateTimeOffset? PaidUntil);

    public sealed record QueuePageDto(IReadOnlyList<QueueItemDto> Items, int Page, int PageSize, int Total, int TotalPages);

    /// <summary>Everything a reviewer needs to decide, including who submitted it and the last decision taken.</summary>
    public sealed record AdminListingDto(
        long Id,
        string Slug,
        string Name,
        string Status,
        string? Description,
        string? AddressLine,
        string? Pincode,
        string PhonePrimary,
        string? PhoneWhatsapp,
        string? Email,
        string? WebsiteUrl,
        double Latitude,
        double Longitude,
        string CitySlug,
        string LocalitySlug,
        string LocalityName,
        string? CategorySlug,
        string? CategoryName,
        string? SubmittedByPhone,
        DateTimeOffset CreatedAt,
        DateTimeOffset UpdatedAt,
        DateTimeOffset? PublishedAt,
        string? ReviewNote,
        DateTimeOffset? ReviewedAt,
        string? ReviewedBy,
        /// <summary>Null when the listing has no primary category yet, since the public URL is built from one.</summary>
        string? Url,
        /// <summary>Whether this listing is paid up right now, and until when. From listing_entitlements.</summary>
        bool IsVerified,
        DateTimeOffset? PaidUntil,

        /// <summary>
        /// When a super admin put this on the homepage Featured shelf, or null (S0017). Read-only on
        /// the admin surface, which can see the state but cannot change it: choosing the homepage
        /// needs listings.feature, which the admin role does not hold.
        /// </summary>
        DateTimeOffset? FeaturedAt,

        /// <summary>
        /// The person a visitor is told to ask for (S0041). Carried here so the super-admin edit
        /// form can show what is stored: without it the form could only ever send a blank, and a
        /// staff correction to an address would clear a paying owner's contact name as a
        /// side effect. The admin surface sees it read-only.
        /// </summary>
        string? ManagedBy,

        /// <summary>
        /// Whether this listing carries a subscription or a payment, the exact condition the
        /// super-admin delete blocks on. A boolean and nothing more: the screen needs to know which
        /// confirmation to ask for, and no amount, provider id or owner detail belongs on a listing
        /// page to decide that. Read-only on the admin surface, which cannot delete a listing.
        /// </summary>
        bool HasFinancialHistory);

    // The category joins are LEFT joins on purpose: a listing with no primary category must still be
    // visible to a reviewer (that missing category is exactly the kind of thing to reject it for),
    // rather than quietly disappearing from the queue.
    private const string DetailSelect =
        @"SELECT li.id, li.slug, li.name, li.status, li.description, li.address_line, li.pincode,
                 li.phone_primary, li.phone_whatsapp, li.email, li.website_url,
                 li.location.Lat, li.location.Long,
                 ci.slug, lo.slug, lo.name, pc.slug, pc.name,
                 u.phone_e164, li.created_at, li.updated_at, li.published_at,
                 li.review_note, li.reviewed_at, ra.display_name,
                 e.is_verified, e.paid_until,
                 -- New columns go on the end: this result set is read by position, and
                 -- inserting one in the middle silently shifts every index after it.
                 li.featured_at, li.managed_by,
                 -- Whether anything financial points at this listing. EXISTS twice rather than two
                 -- counts: the screens only ask whether, and a count over payments would read rows
                 -- nobody is allowed to show.
                 CASE WHEN EXISTS (SELECT 1 FROM dbo.subscriptions s WHERE s.listing_id = li.id)
                        OR EXISTS (SELECT 1 FROM dbo.subscription_payments sp WHERE sp.listing_id = li.id)
                      THEN 1 ELSE 0 END
          FROM dbo.listings li
          JOIN dbo.listing_entitlements e ON e.listing_id = li.id
          JOIN dbo.localities lo ON lo.id = li.locality_id
          JOIN dbo.cities ci ON ci.id = lo.city_id
          LEFT JOIN dbo.listing_categories lc ON lc.listing_id = li.id AND lc.is_primary = 1
          -- Left, unlike the public queries: a listing with no category still has to reach a
          -- reviewer, and a missing category is exactly the kind of thing to reject it for. It
          -- simply has no public URL until one is set.
          LEFT JOIN dbo.categories pc ON pc.id = lc.category_id
          LEFT JOIN dbo.users u ON u.id = li.created_by_user_id
          LEFT JOIN dbo.admin_users ra ON ra.id = li.reviewed_by_admin_id
          WHERE li.id = @id";

    public static RouteGroupBuilder MapAdminListingEndpoints(this RouteGroupBuilder admin)
    {
        /* Read and decide, and nothing else. Adding a business by hand and correcting its details
           used to live here (POST "" and PUT "/{id}"); they are now SuperAdminListingEndpoints, on
           the super-admin surface with its own token audience. An admin reviews what owners submit:
           approve, reject, suspend, reinstate. */
        var group = admin.MapGroup("/listings");
        group.MapGet("", Queue);
        group.MapGet("/{id:long}", Get);
        /* Correcting the facts of a listing that is already published. Gated on
           `listings.edit.moderated`, which is an admin-surface permission of its own: the
           super-admin `listings.edit` is a whole-listing PUT that can rename a business, and
           `AdminAccess.Authorize` refuses that code here whatever the account holds. */
        group.MapPut("/{id:long}", ModeratedEdit);
        group.MapPost("/{id:long}/approve", Approve);
        group.MapPost("/{id:long}/reject", Reject);
        group.MapPost("/{id:long}/suspend", Suspend);
        group.MapPost("/{id:long}/reinstate", Reinstate);

        // Ask the owner to correct something, instead of rejecting the business off the site.
        group.MapAdminListingAlertEndpoints();
        return group;
    }

    // ------------------------------------------------------------------ the queue
    private static async Task<IResult> Queue(
        ClaimsPrincipal principal,
        SqlDatabase db,
        CancellationToken ct,
        string? status = null,
        string? plan = null,
        int? page = null,
        int? pageSize = null,
        string? q = null)
    {
        var admin = await AdminAccess.Load(db, principal, ct);
        if (admin is null)
        {
            return Results.Unauthorized();
        }
        if (AdminAccess.Authorize(admin, AdminPermissions.ListingsView) is { } refused)
        {
            return refused;
        }

        var query = ModerationQueueQuery.TryCreate(status, plan, page, pageSize, out var error, q);
        if (query is null)
        {
            return Results.Problem(error, statusCode: StatusCodes.Status400BadRequest);
        }

        // One statement returns the page and the total, so the two can never disagree.
        // The ORDER BY is repeated outside the CTE: ordering only inside it returns the right rows
        // in an arbitrary order (the same lesson as the public search query).
        var sql =
            @"WITH matches AS (
                  SELECT li.id, li.name, li.status, pc.name AS category_name, lo.name AS locality_name,
                         li.address_line, li.phone_primary, li.created_at, li.updated_at,
                         e.is_verified, e.paid_until
                  FROM dbo.listings li
                  JOIN dbo.listing_entitlements e ON e.listing_id = li.id
                  JOIN dbo.localities lo ON lo.id = li.locality_id
                  LEFT JOIN dbo.listing_categories lc ON lc.listing_id = li.id AND lc.is_primary = 1
                  LEFT JOIN dbo.categories pc ON pc.id = lc.category_id
                  /* Both filters are optional. All Listings sends status=all, which arrives as a
                     null here rather than as a status no listing holds; Free and Verified Listings
                     send a plan, matched against the entitlement view so a lapsed subscription
                     counts as free immediately. */
                  /* Not a staged edit and not an unsaved new listing (S0034). A staged
                     listing awaiting review is an *edit* to something already on the site, and it
                     is decided on its own screen -- /admin/listing-changes -- where the proposed
                     version can be read beside the published one. Leaving it here as well would
                     put the same decision in two queues with different information. */
                  WHERE li.staged_for_listing_id IS NULL
                    AND li.is_placeholder = 0
                    AND (@status IS NULL OR li.status = @status)
                    AND (@verified IS NULL OR e.is_verified = @verified)
                    /* What a moderator actually has to hand when somebody rings up: a name, or a
                       phone number. Both, in one box, because asking which kind of thing you are
                       about to type is a question the screen can answer itself. The slug is in
                       there too -- it is what a URL somebody pasted contains.

                       LIKE '%term%' rather than the full-text index the public search uses: this
                       has to find a listing the moment it is submitted, and a full-text index
                       cannot see a row until its population catches up. A moderator looking for
                       the listing somebody just complained about cannot be told to wait. */
                    AND (@q IS NULL
                         OR li.name LIKE '%' + @q + '%'
                         OR li.slug LIKE '%' + @q + '%'
                         OR li.phone_primary LIKE '%' + @q + '%')
              ),
              page AS (
                  SELECT * FROM matches
                  ORDER BY " + (query.OldestFirst ? "created_at ASC" : "updated_at DESC") + @", id ASC
                  OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY
              )
              SELECT (SELECT COUNT_BIG(*) FROM matches) AS total,
                     p.id, p.name, p.status, p.category_name, p.locality_name,
                     p.address_line, p.phone_primary, p.created_at, p.updated_at,
                     p.is_verified, p.paid_until
              FROM (SELECT 1 AS one) AS always_one_row
              LEFT JOIN page p ON 1 = 1
              ORDER BY " + (query.OldestFirst ? "p.created_at ASC" : "p.updated_at DESC") + ", p.id ASC";

        await using var command = db.CreateCommand(sql);
        command.Parameters.Add(new SqlParameter("status", SqlDbType.VarChar)
        {
            Value = query.EveryStatus ? DBNull.Value : query.Status,
        });
        command.Parameters.Add(new SqlParameter("verified", SqlDbType.Bit)
        {
            Value = query.VerifiedOnly is { } only ? only : DBNull.Value,
        });
        command.Parameters.Add(new SqlParameter("q", SqlDbType.NVarChar, ModerationQueueQuery.MaxSearchLength)
        {
            Value = (object?)query.Search ?? DBNull.Value,
        });
        command.Parameters.AddWithValue("limit", query.PageSize);
        command.Parameters.AddWithValue("offset", query.Offset);

        var items = new List<QueueItemDto>();
        var total = 0;
        await using var reader = await command.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            total = (int)reader.GetInt64(0);
            if (reader.IsDBNull(1))
            {
                break;   // no rows on this page (an empty queue, or a page past the end), but the total still counts
            }
            items.Add(new QueueItemDto(
                reader.GetInt64(1),
                reader.GetString(2),
                reader.GetString(3),
                reader.IsDBNull(4) ? null : reader.GetString(4),
                reader.GetString(5),
                reader.IsDBNull(6) ? null : reader.GetString(6),
                reader.GetString(7),
                reader.GetFieldValue<DateTimeOffset>(8),
                reader.GetFieldValue<DateTimeOffset>(9),
                reader.GetBoolean(10),
                reader.IsDBNull(11) ? null : reader.GetFieldValue<DateTimeOffset>(11)));
        }

        var totalPages = total == 0 ? 0 : (int)Math.Ceiling(total / (double)query.PageSize);
        return Results.Ok(new QueuePageDto(items, query.Page, query.PageSize, total, totalPages));
    }

    // ------------------------------------------------------------------ one listing
    private static async Task<IResult> Get(long id, ClaimsPrincipal principal, SqlDatabase db, CancellationToken ct)
    {
        var admin = await AdminAccess.Load(db, principal, ct);
        if (admin is null)
        {
            return Results.Unauthorized();
        }
        if (AdminAccess.Authorize(admin, AdminPermissions.ListingsView) is { } refused)
        {
            return refused;
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        var listing = await LoadDetail(conn, null, id, ct);
        return listing is null ? Results.NotFound() : Results.Ok(listing);
    }

    // ------------------------------------------------------------------ correct a live listing
    /// <summary>
    /// Fixes what a listing says, without changing what it is.
    /// </summary>
    /// <remarks>
    /// The name, the area and `managed_by` are read from the stored row and written back unchanged,
    /// so the one SQL statement that updates a listing stays the only one and this handler does not
    /// grow a second, narrower UPDATE that would drift from it. That also means the fields this
    /// surface may not touch cannot be touched by accident: they are not read from the request at
    /// all.
    ///
    /// The public pages are refreshed by the caller, not by this handler: the staff site asks the
    /// public site to revalidate the paths the listing appears on, the same way an approval does.
    /// Even with that call skipped -- it is fire-and-forget, and does nothing when the public
    /// site's address is not configured -- the change still appears within the public listing
    /// page's own 60-second window. Slower, never wrong.
    /// </remarks>
    private static async Task<IResult> ModeratedEdit(
        long id,
        ModeratedEditRequest request,
        ClaimsPrincipal principal,
        HttpContext http,
        SqlDatabase db,
        CancellationToken ct)
    {
        var admin = await AdminAccess.Load(db, principal, ct);
        if (admin is null)
        {
            return Results.Unauthorized();
        }
        if (AdminAccess.Authorize(admin, AdminPermissions.ListingsEditModerated) is { } refused)
        {
            return refused;
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        /* Locked, so a correction and a moderation decision cannot interleave: without this an
           admin could be saving a corrected address while another suspends the listing, and which
           of the two `updated_at` values survived would be down to timing. */
        string storedName, storedStatus, storedCity, storedLocality;
        string? storedManagedBy;
        double latitude, longitude;
        await using (var find = new SqlCommand(
            @"SELECT li.name, li.status, li.managed_by, li.location.Lat, li.location.Long,
                     ci.slug, lo.slug
              FROM dbo.listings li WITH (UPDLOCK, HOLDLOCK, ROWLOCK)
              JOIN dbo.localities lo ON lo.id = li.locality_id
              JOIN dbo.cities ci ON ci.id = lo.city_id
              WHERE li.id = @id AND li.staged_for_listing_id IS NULL AND li.is_placeholder = 0",
            conn, tx))
        {
            find.Parameters.AddWithValue("id", id);
            await using var reader = await find.ExecuteReaderAsync(ct);
            if (!await reader.ReadAsync(ct))
            {
                return Results.NotFound();
            }
            storedName = reader.GetString(0);
            storedStatus = reader.GetString(1);
            storedManagedBy = reader.IsDBNull(2) ? null : reader.GetString(2);
            latitude = reader.GetDouble(3);
            longitude = reader.GetDouble(4);
            storedCity = reader.GetString(5);
            storedLocality = reader.GetString(6);
        }

        if (storedStatus == "archived")
        {
            return Results.Problem(
                "This listing is archived and can no longer be edited.",
                statusCode: StatusCodes.Status409Conflict);
        }

        /* The stored values for everything this surface may not change. Passing them through the
           validator rather than around it means a listing whose stored name is somehow invalid is
           reported rather than silently rewritten. */
        var input = new ListingInput(
            storedName,
            request.Description,
            storedCity,
            storedLocality,
            request.CategorySlug,
            request.AddressLine,
            request.Pincode,
            request.PhonePrimary,
            request.PhoneWhatsapp,
            request.WebsiteUrl,
            request.Latitude,
            request.Longitude,
            storedManagedBy);

        // A published listing always has a phone number already, so there is no fallback to supply.
        var validation = ListingValidator.Validate(input, requireLocality: false, fallbackPhone: null);
        if (validation.Value is not { } value)
        {
            return Results.ValidationProblem(validation.Errors);
        }

        var categoryId = await ListingWriter.FindCategoryId(conn, tx, value.CategorySlug, ct);
        if (categoryId is null)
        {
            return Results.ValidationProblem(
                new Dictionary<string, string[]> { ["categorySlug"] = ["Unknown category."] });
        }

        await ListingWriter.UpdateListing(conn, tx, id, value, latitude, longitude, ct);
        await ListingWriter.SetPrimaryCategory(conn, tx, id, categoryId.Value, ct);

        /* No RenameByStaffAsync. That is what makes this an edit rather than a rename: the slug is
           untouched, no URL moves, and no tombstone is written. */

        /* In the same transaction as the change, so a correction cannot be applied without being
           recorded. The fields are named rather than their values logged: an audit row is read by
           people and `{"fields":["phonePrimary"]}` answers "what did they change" without copying a
           phone number into a second table. */
        var changed = new List<string>();
        if (request.Description is not null) changed.Add("description");
        if (request.AddressLine is not null) changed.Add("addressLine");
        if (request.Pincode is not null) changed.Add("pincode");
        if (request.PhonePrimary is not null) changed.Add("phonePrimary");
        if (request.PhoneWhatsapp is not null) changed.Add("phoneWhatsapp");
        if (request.WebsiteUrl is not null) changed.Add("websiteUrl");
        if (request.CategorySlug is not null) changed.Add("categorySlug");
        if (request.Latitude is not null || request.Longitude is not null) changed.Add("location");

        await AuditLog.WriteAsync(
            conn, tx, admin.Id, "listing.corrected_by_admin", "listing",
            id.ToString(System.Globalization.CultureInfo.InvariantCulture), http,
            new { status = storedStatus, fields = changed }, ct);

        var dto = await LoadDetail(conn, tx, id, ct);
        await tx.CommitAsync(ct);
        return Results.Ok(dto);
    }

    // ------------------------------------------------------------------ approve
    private static Task<IResult> Approve(long id, ClaimsPrincipal principal, HttpContext http, SqlDatabase db, Notifier notifier, CancellationToken ct) =>
        Decide(id, principal, http, db, notifier, reason: null, ct);

    // ------------------------------------------------------------------ reject
    private static Task<IResult> Reject(long id, RejectRequest request, ClaimsPrincipal principal, HttpContext http, SqlDatabase db, Notifier notifier, CancellationToken ct) =>
        Decide(id, principal, http, db, notifier, request.Reason ?? string.Empty, ct);

    /// <summary>
    /// Approving and rejecting differ only in the row they write, so they share the checks:
    /// permission, the listing exists, and it is still waiting for a decision.
    /// A null <paramref name="reason"/> means approve.
    /// </summary>
    private static async Task<IResult> Decide(
        long id,
        ClaimsPrincipal principal,
        HttpContext http,
        SqlDatabase db,
        Notifier notifier,
        string? reason,
        CancellationToken ct)
    {
        var admin = await AdminAccess.Load(db, principal, ct);
        if (admin is null)
        {
            return Results.Unauthorized();
        }
        if (AdminAccess.Authorize(admin, AdminPermissions.ListingsReview) is { } refused)
        {
            return refused;
        }

        var approving = reason is null;
        string? cleanReason = null;
        if (!approving)
        {
            cleanReason = RejectionReason.TryClean(reason, out var reasonError);
            if (cleanReason is null)
            {
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["reason"] = [reasonError!] });
            }
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        // Lock the row so two reviewers cannot both decide on the same listing.
        string currentStatus;
        await using (var find = new SqlCommand("SELECT status FROM dbo.listings WITH (UPDLOCK, HOLDLOCK, ROWLOCK) WHERE id = @id", conn, tx))
        {
            find.Parameters.AddWithValue("id", id);
            if (await find.ExecuteScalarAsync(ct) is not string status)
            {
                return Results.NotFound();
            }
            currentStatus = status;
        }

        if (currentStatus != "pending_review")
        {
            return Results.Problem(
                $"This listing is \"{currentStatus}\", not waiting for review. Someone may have decided on it already.",
                statusCode: StatusCodes.Status409Conflict);
        }

        var sql = approving
            // published_at marks when the listing first went live, so a re-approval after a rejection keeps the original date.
            ? @"UPDATE dbo.listings
                SET status = 'active',
                    published_at = COALESCE(published_at, SYSDATETIMEOFFSET()),
                    review_note = NULL,
                    reviewed_at = SYSDATETIMEOFFSET(),
                    reviewed_by_admin_id = @admin,
                    updated_at = SYSDATETIMEOFFSET()
                WHERE id = @id"
            : @"UPDATE dbo.listings
                SET status = 'rejected',
                    review_note = @reason,
                    reviewed_at = SYSDATETIMEOFFSET(),
                    reviewed_by_admin_id = @admin,
                    updated_at = SYSDATETIMEOFFSET()
                WHERE id = @id";

        await using (var update = new SqlCommand(sql, conn, tx))
        {
            update.Parameters.AddWithValue("id", id);
            update.Parameters.AddWithValue("admin", admin.Id);
            if (!approving)
            {
                update.Parameters.AddWithValue("reason", cleanReason!);
            }
            await update.ExecuteNonQueryAsync(ct);
        }

        await WriteAudit(
            conn, tx, admin.Id,
            approving ? "listing.approved" : "listing.rejected",
            id, http,
            approving ? new { previousStatus = currentStatus } : new { previousStatus = currentStatus, reason = cleanReason },
            ct);

        var dto = await LoadDetail(conn, tx, id, ct);

        // Tell the owner what was decided. The notification row goes in with the decision itself, so
        // a listing can never be approved or rejected without a record of what we tried to send.
        long? notificationId = null;
        EmailMessage? email = null;
        var owner = await OwnerLookup.ForListing(conn, tx, id, ct);
        if (owner is not null && dto is not null)
        {
            var decision = new EmailTemplates.ListingDecision(dto.Name, dto.Url, cleanReason);
            notificationId = await Notifier.RecordPendingEmailAsync(
                conn, tx,
                approving ? NotificationKinds.ListingApproved : NotificationKinds.ListingRejected,
                owner.Email, owner.UserId, "listing", id, ct);
            email = approving
                ? EmailTemplates.ListingApprovedEmail(owner.Email, decision, notifier.SiteBaseUrl)
                : EmailTemplates.ListingRejectedEmail(owner.Email, decision, notifier.SiteBaseUrl);
        }

        await tx.CommitAsync(ct);

        // After the commit, and never allowed to fail the decision: the moderator's work is done and
        // recorded, and a delivery failure shows up as a 'failed' notification row.
        if (notificationId is not null)
        {
            await notifier.DeliverAsync(conn, notificationId.Value, email!, ct);
        }

        return Results.Ok(dto);
    }

    // ------------------------------------------------------------------ suspend / reinstate
    private static Task<IResult> Suspend(
        long id, RejectRequest request, ClaimsPrincipal principal, HttpContext http, SqlDatabase db, CancellationToken ct) =>
        ChangeLiveStatus(id, suspending: true, request.Reason, principal, http, db, ct);

    private static Task<IResult> Reinstate(
        long id, ClaimsPrincipal principal, HttpContext http, SqlDatabase db, CancellationToken ct) =>
        ChangeLiveStatus(id, suspending: false, reason: null, principal, http, db, ct);

    /// <summary>
    /// Takes a live listing off the site, or puts a suspended one back.
    ///
    /// This is moderation of something already published, so it is gated on the same
    /// <c>listings.review</c> permission as approving and rejecting rather than on a new one: an
    /// account trusted to publish a listing is the one trusted to unpublish it.
    ///
    /// The reason is stored in <c>review_note</c>, the same column a rejection uses, so the owner
    /// sees why on the screens that already read it. Suspending never touches
    /// <c>published_at</c>: the listing was live, and reinstating it should not look like a new one.
    /// </summary>
    private static async Task<IResult> ChangeLiveStatus(
        long id,
        bool suspending,
        string? reason,
        ClaimsPrincipal principal,
        HttpContext http,
        SqlDatabase db,
        CancellationToken ct)
    {
        var admin = await AdminAccess.Load(db, principal, ct);
        if (admin is null)
        {
            return Results.Unauthorized();
        }
        if (AdminAccess.Authorize(admin, AdminPermissions.ListingsReview) is { } refused)
        {
            return refused;
        }

        string? cleanReason = null;
        if (suspending)
        {
            // The owner is told why their listing disappeared, so a reason is required here.
            cleanReason = RejectionReason.TryClean(reason, out var reasonError);
            if (cleanReason is null)
            {
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["reason"] = [reasonError!] });
            }
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        string currentStatus;
        await using (var find = new SqlCommand("SELECT status FROM dbo.listings WITH (UPDLOCK, HOLDLOCK, ROWLOCK) WHERE id = @id", conn, tx))
        {
            find.Parameters.AddWithValue("id", id);
            if (await find.ExecuteScalarAsync(ct) is not string status)
            {
                return Results.NotFound();
            }
            currentStatus = status;
        }

        var expected = suspending ? "active" : "suspended";
        if (currentStatus != expected)
        {
            return Results.Problem(
                suspending
                    ? $"Only a live listing can be suspended. This one is \"{currentStatus}\"."
                    : $"Only a suspended listing can be put back. This one is \"{currentStatus}\".",
                statusCode: StatusCodes.Status409Conflict);
        }

        await using (var update = new SqlCommand(
            suspending
                ? @"UPDATE dbo.listings
                    SET status = 'suspended', review_note = @reason, reviewed_at = SYSDATETIMEOFFSET(),
                        reviewed_by_admin_id = @admin, updated_at = SYSDATETIMEOFFSET()
                    WHERE id = @id"
                : @"UPDATE dbo.listings
                    SET status = 'active', review_note = NULL, reviewed_at = SYSDATETIMEOFFSET(),
                        reviewed_by_admin_id = @admin, updated_at = SYSDATETIMEOFFSET()
                    WHERE id = @id", conn, tx))
        {
            update.Parameters.AddWithValue("id", id);
            update.Parameters.AddWithValue("admin", admin.Id);
            if (suspending)
            {
                update.Parameters.AddWithValue("reason", cleanReason!);
            }
            await update.ExecuteNonQueryAsync(ct);
        }

        await WriteAudit(
            conn, tx, admin.Id,
            suspending ? "listing.suspended" : "listing.reinstated",
            id, http,
            suspending ? new { previousStatus = currentStatus, reason = cleanReason } : new { previousStatus = currentStatus },
            ct);

        var dto = await LoadDetail(conn, tx, id, ct);
        await tx.CommitAsync(ct);
        return Results.Ok(dto);
    }

    // ------------------------------------------------------------------ helpers
    /// <summary>
    /// Internal, not private: SuperAdminListingEndpoints writes the listings this reads, and returns
    /// the same shape, so both surfaces describe a listing identically.
    /// </summary>
    internal static async Task<AdminListingDto?> LoadDetail(SqlConnection conn, SqlTransaction? tx, long id, CancellationToken ct)
    {
        await using var command = new SqlCommand(DetailSelect, conn, tx);
        command.Parameters.AddWithValue("id", id);
        await using var reader = await command.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct))
        {
            return null;
        }

        var city = reader.GetString(13);
        var locality = reader.GetString(14);
        var category = reader.IsDBNull(16) ? null : reader.GetString(16);
        var slug = reader.GetString(1);
        return new AdminListingDto(
            reader.GetInt64(0),
            slug,
            reader.GetString(2),
            reader.GetString(3),
            reader.IsDBNull(4) ? null : reader.GetString(4),
            reader.IsDBNull(5) ? null : reader.GetString(5),
            reader.IsDBNull(6) ? null : reader.GetString(6),
            reader.GetString(7),
            reader.IsDBNull(8) ? null : reader.GetString(8),
            reader.IsDBNull(9) ? null : reader.GetString(9),
            reader.IsDBNull(10) ? null : reader.GetString(10),
            reader.GetDouble(11),
            reader.GetDouble(12),
            city,
            locality,
            reader.GetString(15),
            category,
            reader.IsDBNull(17) ? null : reader.GetString(17),
            reader.IsDBNull(18) ? null : reader.GetString(18),
            reader.GetFieldValue<DateTimeOffset>(19),
            reader.GetFieldValue<DateTimeOffset>(20),
            reader.IsDBNull(21) ? null : reader.GetFieldValue<DateTimeOffset>(21),
            reader.IsDBNull(22) ? null : reader.GetString(22),
            reader.IsDBNull(23) ? null : reader.GetFieldValue<DateTimeOffset>(23),
            reader.IsDBNull(24) ? null : reader.GetString(24),
            /* `city` and `locality`, not columns 11 and 12. Those two are `location.Lat` and
               `location.Long` -- `float` in SQL Server -- so `reader.GetString(11)` threw
               `InvalidCastException: Unable to cast object of type 'System.Double' to type
               'System.String'` on every row, and LoadDetail is what every listing detail read and
               every moderation decision ends with. The city and locality slugs are columns 13 and
               14, already read into the two locals above. See the regression test in
               scripts/check-listing-detail-url.test.mjs. */
            PublicUrl.ForListing(city, locality, category, slug),
            reader.GetBoolean(25),
            reader.IsDBNull(26) ? null : reader.GetFieldValue<DateTimeOffset>(26),
            reader.IsDBNull(27) ? null : reader.GetFieldValue<DateTimeOffset>(27),
            reader.IsDBNull(28) ? null : reader.GetString(28),
            reader.GetInt32(29) == 1);
    }

    /// <summary>
    /// Writes the decision to the append-only audit log in the same transaction as the change itself.
    /// details carries the reason given to the owner; it never carries secrets.
    /// </summary>
    private static async Task WriteAudit(
        SqlConnection conn,
        SqlTransaction tx,
        long adminId,
        string action,
        long listingId,
        HttpContext http,
        object details,
        CancellationToken ct)
    {
        IPAddress? ip = http.Connection.RemoteIpAddress;
        await using var command = new SqlCommand(
            @"INSERT INTO dbo.audit_logs (actor_type, actor_id, action, entity_type, entity_id, details, ip)
              VALUES ('admin', @admin, @action, 'listing', @entity, @details, @ip)", conn, tx);
        command.Parameters.AddWithValue("admin", adminId);
        command.Parameters.AddWithValue("action", action);
        command.Parameters.AddWithValue("entity", listingId.ToString(System.Globalization.CultureInfo.InvariantCulture));
        command.Parameters.Add(new SqlParameter("details", SqlDbType.NVarChar) { Value = JsonSerializer.Serialize(details) });
        command.Parameters.Add(new SqlParameter("ip", SqlDbType.VarChar) { Value = (object?)ip?.ToString() ?? DBNull.Value });
        await command.ExecuteNonQueryAsync(ct);
    }
}
