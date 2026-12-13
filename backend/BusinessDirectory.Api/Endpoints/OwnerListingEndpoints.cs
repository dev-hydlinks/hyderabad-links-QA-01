using BusinessDirectory.Api.Data;
using System.Data;
using System.Net;
using System.Security.Claims;
using BusinessDirectory.Api.Listings;
using BusinessDirectory.Api.Media;
using BusinessDirectory.Api.Notifications;
using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Endpoints;

/// <summary>
/// A signed-in owner's own listings, under /api/v1/me/listings. Raw parameterised SQL, no ORM.
/// Every query is scoped to the caller through business_members, so another owner's listing looks like "not found".
/// Save Changes and Submit are different acts. Saving stores the work and leaves the listing
/// where it is -- a draft stays a draft, a rejection stays a rejection -- so an owner can build a
/// listing across several sittings. Submit is what puts it in front of a reviewer, and it refuses
/// an incomplete listing with the missing fields named.
///
/// Editing a listing that is already public is the exception: that goes back through review on
/// save, because the alternative is an approved listing being rewritten afterwards without a
/// reviewer seeing it.
/// </summary>
public static class OwnerListingEndpoints
{
    public const int MaxListingsPerOwner = 5;

    public sealed record OwnerListingDto(
        long Id,
        string Slug,
        string Name,
        string? Description,
        string? AddressLine,
        string? Pincode,
        string PhonePrimary,
        string? PhoneWhatsapp,
        string? WebsiteUrl,
        double Latitude,
        double Longitude,
        string CitySlug,
        string LocalitySlug,
        string LocalityName,
        /// <summary>Null until the owner picks one: a placeholder has no category yet.</summary>
        string? CategorySlug,
        string? CategoryName,
        string Status,
        /// <summary>Why a reviewer rejected the listing. The owner reads this and fixes it.</summary>
        string? ReviewNote,
        DateTimeOffset? ReviewedAt,
        /// <summary>Null when there is no category, because then there is no public path.</summary>
        string? Url,

        /* The plan this one listing is on, so "My listings" can show it per card. Each listing is
           bought for separately -- a user with three businesses can pay for two and leave the third
           Free -- so a plan on the account would be the wrong shape entirely. It comes from
           listing_entitlements, which works the period out against the clock at read time, so a
           lapsed listing reads as Free with nothing having to run. */
        string PlanSlug,
        string PlanName,
        bool Verified,
        DateTimeOffset? PaidUntil,

        /// <summary>Unacknowledged staff requests to fix something (S0017). The card shows a flag per listing.</summary>
        int OpenAlerts,

        /// <summary>
        /// The owner's edit to this published listing, waiting to go live (S0034). Null when there
        /// is none, which is every listing nobody has edited since it was published.
        ///
        /// The fields above are what the public sees. This says where the proposed version is: it is
        /// a listing of its own, with its own photos, hours, questions and links, and
        /// <c>listingId</c> is the id the editor opens.
        /// </summary>
        PendingChangeDto? PendingChanges = null,

        /// <summary>
        /// The published listing this row is a staged copy of, or null for an ordinary listing.
        ///
        /// Set on the copy itself, so a screen that has been handed one knows it is looking at a
        /// proposal rather than at a business: the editor says so, and Submit sends it for review
        /// rather than publishing it.
        /// </summary>
        long? StagedForListingId = null,

        /// <summary>
        /// True for a new listing that has been started and never saved (S0034).
        ///
        /// It exists so that photos, opening times and questions -- all of which belong to a listing
        /// -- can be added before anything is saved. It is kept out of the five-listing limit and
        /// labelled in the owner's list, and the first save clears it.
        /// </summary>
        bool IsPlaceholder = false,

        /// <summary>
        /// Who to ask for (S0041). The <b>stored</b> value, not the published one: an owner editing
        /// a lapsed listing still sees what they wrote, the way they still see their link labels.
        /// Whether it reaches the public page is decided by the public read, and whether it may be
        /// changed is decided by <see cref="Verified"/>.
        /// </summary>
        string? ManagedBy = null,

        /// <summary>
        /// The contact person a customer should ask for (S0049): their name, their own number and
        /// what they do there. Available on every plan and published on every plan, which is what
        /// separates it from <see cref="ManagedBy"/> -- that one is part of the Verified plan.
        /// </summary>
        string? ContactName = null,
        string? ContactPhone = null,
        string? ContactRole = null);

    /// <param name="ListingId">The staged copy's own id. This is what the editor opens.</param>
    /// <param name="Status">draft (private), pending_review (in the queue) or rejected (with a note).</param>
    public sealed record PendingChangeDto(
        long ListingId,
        string Status,
        string? ReviewNote,
        DateTimeOffset? ReviewedAt,
        DateTimeOffset UpdatedAt);

    private const string OwnedListingSelect =
        @"SELECT li.id, li.slug, li.name, li.description, li.address_line, li.pincode, li.phone_primary, li.phone_whatsapp,
                 li.website_url, li.location.Lat, li.location.Long,
                 ci.slug, lo.slug, lo.name, pc.slug, pc.name, li.status, li.review_note, li.reviewed_at,
                 -- New columns go on the end: this result set is read by position, so
                 -- inserting one in the middle silently shifts every index after it.
                 e.effective_plan_slug, e.effective_plan_name, e.is_verified, e.paid_until,
                 (SELECT COUNT_BIG(*) FROM dbo.listing_alerts a
                  WHERE a.listing_id = li.id AND a.acknowledged_at IS NULL) AS open_alerts,
                 li.staged_for_listing_id, li.is_placeholder, li.managed_by,
                 li.contact_name, li.contact_phone, li.contact_role
          FROM dbo.listings li
          JOIN dbo.business_members bm ON bm.business_id = li.business_id AND bm.user_id = @user
          JOIN dbo.listing_entitlements e ON e.listing_id = li.id
          JOIN dbo.localities lo ON lo.id = li.locality_id
          JOIN dbo.cities ci ON ci.id = lo.city_id
          /* LEFT, all three, because a listing can genuinely have no category yet.

             A placeholder -- the row that Add your business creates before the owner has typed
             anything -- writes only into dbo.listings. It has no row in listing_categories at all,
             so an inner join here matched nothing and the listing the API had just created was
             invisible to the query that reads it back. LoadOwned returned null, StartNewListing
             returned Results.Ok(null), and that is a 200 with an empty body: the website could not
             parse it and the owner was told the reply was incomplete. The listing was created every
             time; only the reply was missing.

             It also kept placeholders out of My Listings, a few lines below a comment promising
             that a placeholder is listed -- so an owner who started a business had no way back to
             it.

             PublicUrl.ForListing already takes the category slug as nullable and answers null,
             which its own summary describes as a listing with no public page. The DTO says the
             same.

             The parent category is no longer joined: a public path is
             /city/locality/category/slug since the city-first cutover (D61), and the city and
             locality are already selected above. */
          LEFT JOIN dbo.listing_categories lc ON lc.listing_id = li.id AND lc.is_primary = 1
          LEFT JOIN dbo.categories pc ON pc.id = lc.category_id
          /* A placeholder *is* listed: it is an unsaved new listing, and the card is how its owner
             gets back to it. It is kept out of the five-listing limit instead.

             <b>Staged copies are NOT filtered here, and that is the point.</b> This constant feeds
             two queries that want different things, and for a long time it imposed the list's
             answer on both: it ended `AND li.staged_for_listing_id IS NULL`, so every lookup by id
             through LoadOwned could not see a staged copy -- the one row the editor exists to open.

             What that cost, all from this one clause:

               * `GET /me/listings/{stagedId}` answered 404, so /account/listings/{id}/edit was
                 Page not found for every listing with an edit in progress, both from the Edit
                 button's redirect and from 'Carry on editing' on the card;
               * `POST /me/listings/{id}/pending-changes` returned `Ok(null)` -- a 200 with an empty
                 body -- from BOTH of its branches, because each loads the staged copy it just made
                 or found through LoadOwned.

             That second symptom is the one this file already describes for placeholders a few lines
             up ('LoadOwned returned null, StartNewListing returned Results.Ok(null), and that is a
             200 with an empty body'). Same shape, different cause: that one was inner joins, this
             one was the WHERE.

             So the filter now lives on the List query alone, which is the only caller that wants
             it -- a staged copy belongs to the same business, and listing it would show the owner a
             second business they do not have. Every other caller reaches a staged row by its own
             id, which is exactly what the editor, Submit and Discard all do. */
          WHERE li.status <> 'archived'";

    public static RouteGroupBuilder MapOwnerListingEndpoints(this RouteGroupBuilder me)
    {
        var group = me.MapGroup("/listings");
        group.MapGet("", List);
        group.MapPost("", Create);
        group.MapGet("/{id:long}", Get);
        group.MapPut("/{id:long}", Update);
        group.MapPost("/{id:long}/submit", Submit);
        /* Editing a listing that is on the site: this takes the copy, and everything after it is an
           ordinary draft listing that happens to be a proposal (S0034). */
        group.MapPost("/{id:long}/pending-changes", StartPendingChanges);
        /* Throwing away an edit that has not gone live, so the owner sees the published version
           again. Theirs to discard: it is their work and nothing public depends on it. */
        group.MapDelete("/{id:long}/pending-changes", DiscardPendingChanges);
        /* A new listing, before anything has been typed into it. See StagedListings for why a row
           exists this early: a photo, an opening time and a question all belong to a listing. */
        /* The owner removing their own listing. Separate from the super-admin delete: that one is
           gated on a permission, this one on membership of the business the listing belongs to. */
        group.MapDelete("/{id:long}", DeleteOwned);
        group.MapPost("/placeholder", StartNewListing);
        group.MapOwnerMediaEndpoints();   // photos, logo and video, with the plan allowance enforced
        group.MapOwnerLinkEndpoints();    // website and social links, capped by the plan's allowance
        group.MapOwnerSubscriptionEndpoints();   // buying and renewing the Verified plan, per listing
        group.MapOwnerAlertEndpoints();   // staff requests to correct something, and marking them read
        group.MapOwnerOpeningHoursEndpoints();   // when the business is open
        group.MapOwnerListingContentEndpoints();  // FAQs and content sections, capped by the plan
        group.MapOwnerAttributeEndpoints();       // offerings, languages and amenities
        return group;
    }

    // ------------------------------------------------------------------ list / get
    private static async Task<IResult> List(ClaimsPrincipal principal, SqlDatabase db, CancellationToken ct)
    {
        if (!MeEndpoints.TryGetUserId(principal, out var userId))
        {
            return Results.Unauthorized();
        }

        await using var conn = await db.OpenConnectionAsync(ct);

        var listings = new List<OwnerListingDto>();
        /* The staged filter is this query's own (see OwnedListingSelect): My Listings shows the
           businesses the owner has, and a staged copy is a pending edit to one of them, not
           another one. It is reachable by its own id, which is how the editor opens it. */
        await using (var command = new SqlCommand(
            OwnedListingSelect + " AND li.staged_for_listing_id IS NULL ORDER BY li.created_at DESC", conn))
        {
            command.Parameters.AddWithValue("user", userId);
            await using var reader = await command.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
            {
                listings.Add(Read(reader));
            }
        }

        /* Every staged edit this owner has, in one more query (S0034), so a card can say "changes
           waiting" instead of looking identical to a listing nobody has touched. */
        var staged = await StagedListings.ForOwnerAsync(conn, null, userId, ct);
        return Results.Ok(staged.Count == 0
            ? listings
            : listings
                .Select(listing => staged.TryGetValue(listing.Id, out var pending)
                    ? listing with { PendingChanges = ToDto(pending) }
                    : listing)
                .ToList());
    }

    private static async Task<IResult> Get(long id, ClaimsPrincipal principal, SqlDatabase db, CancellationToken ct)
    {
        if (!MeEndpoints.TryGetUserId(principal, out var userId))
        {
            return Results.Unauthorized();
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        var listing = await LoadOwned(conn, null, userId, id, ct);
        return listing is null ? Results.NotFound() : Results.Ok(listing);
    }

    // ------------------------------------------------------------------ create
    private static async Task<IResult> Create(
        ListingInput input,
        ClaimsPrincipal principal,
        HttpContext http,
        SqlDatabase db,
        Notifier notifier,
        EmailSettings emailSettings,
        ILogger<Program> logger,
        CancellationToken ct)
    {
        if (!MeEndpoints.TryGetUserId(principal, out var userId))
        {
            return Results.Unauthorized();
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        var ownerPhone = await GetOwnerPhone(conn, tx, userId, ct);
        if (ownerPhone is null)
        {
            return Results.Unauthorized();
        }

        var validation = ListingValidator.Validate(input, requireLocality: true, fallbackPhone: ownerPhone);
        if (validation.Value is not { } value)
        {
            return Results.ValidationProblem(validation.Errors);
        }

        /* A listing being created is on the Free plan -- `listings.plan_slug` defaults to 'free'
           and nothing has been bought for a row that does not exist yet -- so it cannot carry a
           "managed by" name. Dropped rather than refused, as on the save path. */
        value = value with { ManagedBy = null };

        long existing;
        await using (var count = new SqlCommand(
            /* Real listings only. A staged edit is a copy of one that already counts, and a
               placeholder is a new listing that has not been saved -- counting either would tell an
               owner they are at the limit when they are not. */
            @"SELECT COUNT_BIG(*) FROM dbo.listings li
              JOIN dbo.business_members bm ON bm.business_id = li.business_id AND bm.user_id = @user
              WHERE li.status <> 'archived'
                AND li.staged_for_listing_id IS NULL
                AND li.is_placeholder = 0", conn, tx))
        {
            count.Parameters.AddWithValue("user", userId);
            existing = (long)(await count.ExecuteScalarAsync(ct))!;
        }
        if (existing >= MaxListingsPerOwner)
        {
            return Results.Problem($"You can have at most {MaxListingsPerOwner} listings.", statusCode: StatusCodes.Status409Conflict);
        }

        var locality = await ListingWriter.FindLocality(conn, tx, value.CitySlug, value.LocalitySlug!, ct);
        if (locality is null)
        {
            return Results.ValidationProblem(new Dictionary<string, string[]> { ["localitySlug"] = ["Unknown area."] });
        }

        var categoryId = await ListingWriter.FindCategoryId(conn, tx, value.CategorySlug, ct);
        if (categoryId is null)
        {
            return Results.ValidationProblem(new Dictionary<string, string[]> { ["categorySlug"] = ["Unknown category."] });
        }

        var slug = await ListingWriter.ChooseSlug(conn, tx, value.Name, ct);

        /* Save Changes keeps a new listing out of the queue however complete it looks: the owner
           is still building it, and deciding for them that it was finished is what made putting
           work aside impossible. Submit is the only way in, and it has to be ready -- the owner
           is told which field is missing rather than the listing being created half-queued. */
        if (input.SubmitForReview)
        {
            var notReady = ListingReadiness.MissingForReview(value.AddressLine, value.Description);
            if (notReady.Count > 0)
            {
                return Results.ValidationProblem(notReady);
            }
        }

        // A new listing is a draft until the owner submits it, which is the same rule an edit follows.
        var initialStatus = ListingReadiness.StatusAfterOwnerSave("draft", input.SubmitForReview);

        long listingId;
        try
        {
            var businessId = await ListingWriter.InsertBusiness(conn, tx, value.Name, ct);

            await using (var member = new SqlCommand(
                "INSERT INTO dbo.business_members (business_id, user_id, role) VALUES (@business, @user, 'owner')", conn, tx))
            {
                member.Parameters.AddWithValue("business", businessId);
                member.Parameters.AddWithValue("user", userId);
                await member.ExecuteNonQueryAsync(ct);
            }

            /* Draft unless the owner pressed Submit, so nothing reaches a reviewer by accident
               and nothing an owner is still working on is taken out of their hands. */
            listingId = await ListingWriter.InsertListing(
                conn, tx, businessId, locality, slug, value, status: initialStatus, source: "owner", createdByUserId: userId, ct);

            await ListingWriter.AddPrimaryCategory(conn, tx, listingId, categoryId.Value, ct);
        }
        catch (SqlException ex) when (SqlErrors.IsUniqueViolation(ex))
        {
            // Two owners picked the same name in the same area at the same moment. Ask the caller to retry.
            return Results.Problem("That name was just taken in this area. Please try again.", statusCode: StatusCodes.Status409Conflict);
        }

        await WriteAudit(conn, tx, userId, "listing.created", listingId, http, ct);
        var dto = await LoadOwned(conn, tx, userId, listingId, ct);
        await tx.CommitAsync(ct);

        /* A listing created straight into the queue is a submission, and it was the one submission
           that said nothing.

           `Update` and `Submit` both acknowledge entering the review queue; this route did not, so
           whether an owner was told depended on which way they had reached the form. Both ways are
           live: the dashboard calls `createListing` when there is no listing id yet and
           `updateListing` when there is (`account/actions.ts`), with the same *Submit for review*
           button behind both. So an owner adding a second business and submitting it heard nothing,
           while the same action on a placeholder row sent two emails. That is the asymmetry
           ListingSubmissionNotifications exists to avoid, left in the one path nobody checked.

           No `currentStatus` test is needed here, unlike `Update`: a listing that has just been
           created cannot already have been in the queue. `initialStatus` is the whole condition.

           After the commit, and incapable of failing the creation: SendSubmittedAsync logs and
           swallows everything, including a database without S0039. */
        if (initialStatus == "pending_review")
        {
            await ListingSubmissionNotifications.SendSubmittedAsync(
                conn, notifier, emailSettings, listingId, wasRejected: false, logger, ct);
        }

        return Results.Created($"/api/v1/me/listings/{listingId}", dto);
    }

    // ------------------------------------------------------------------ update
    private static async Task<IResult> Update(
        long id,
        ListingInput input,
        ClaimsPrincipal principal,
        HttpContext http,
        SqlDatabase db,
        Notifier notifier,
        EmailSettings emailSettings,
        ILogger<Program> logger,
        CancellationToken ct)
    {
        if (!MeEndpoints.TryGetUserId(principal, out var userId))
        {
            return Results.Unauthorized();
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        var ownerPhone = await GetOwnerPhone(conn, tx, userId, ct);
        if (ownerPhone is null)
        {
            return Results.Unauthorized();
        }

        var lockResult = await LockOwned(conn, tx, userId, id, ct);
        if (lockResult is null)
        {
            return Results.NotFound();
        }
        if (lockResult.Value.Status == "suspended")
        {
            return Results.Problem("This listing is suspended. Please contact support.", statusCode: StatusCodes.Status403Forbidden);
        }
        if (lockResult.Value.Status == "archived")
        {
            return Results.Problem("This listing is archived and can no longer be edited.", statusCode: StatusCodes.Status409Conflict);
        }

        /* The area is not required on an ordinary save: an edit that leaves it out keeps the one
           the listing has, which is what lets an owner change a phone number without restating
           everything. Whether a supplied one is acted on is decided below, by what the listing is.

           It *is* required on the first save of a listing nobody has filled in yet. Such a row is
           created with an area already in it, because locality_id is NOT NULL and a row has to
           exist before the editor's sections have anything to attach to -- but that value is a
           placeholder for the column, not an answer from the owner. Left optional here, a save
           that omitted the area kept the seeded one, and a business could go to a moderator filed
           under an area nobody had ever been asked about. The editor leaves the field blank for
           exactly these rows, so this is the server saying the same thing. */
        var validation = ListingValidator.Validate(
            input, requireLocality: lockResult.Value.IsPlaceholder, fallbackPhone: ownerPhone);
        if (validation.Value is not { } value)
        {
            return Results.ValidationProblem(validation.Errors);
        }

        /* Who to ask for is a Verified field (S0041). A listing that may not set it keeps whatever
           is stored rather than being refused: the field is not on the free form, so a 400 would be
           describing something the owner never saw -- the same call `OwnerLinkEndpoints` makes
           about a link label. Keeping the stored value rather than clearing it is what makes a
           lapse non-destructive: the name stays in the row, the public SELECT stops publishing it,
           and renewing brings it straight back. */
        if (!lockResult.Value.Verified)
        {
            value = value with { ManagedBy = lockResult.Value.ManagedBy };
        }

        var currentStatus = lockResult.Value.Status;
        var missing = ListingReadiness.MissingForReview(value.AddressLine, value.Description);

        /* A listing no reviewer has passed yet -- a draft, or one that came back rejected -- may
           be saved in any state, because that is what saving progress means. It stays where it
           is until the owner submits it.

           A staged copy is not one of those, whatever its own status says: it is the proposed next
           version of a listing that is on the site, so it may not be saved incomplete and it does
           not sit still. See ListingReadiness.NeverPublic, which carries the whole argument. */
        var staged = lockResult.Value.Staged;
        var neverPublic = ListingReadiness.NeverPublic(currentStatus, staged);

        if (input.SubmitForReview)
        {
            // Submit has to be ready, whatever the listing status is now.
            if (missing.Count > 0)
            {
                return Results.ValidationProblem(missing);
            }
        }
        else if (missing.Count > 0 && !neverPublic)
        {
            /* A listing a reviewer has already seen may not be saved into an incomplete state:
               that would drop a live business off the site over a cleared description, which is
               a worse answer than refusing the save and saying what is missing. */
            return Results.ValidationProblem(missing);
        }

        var categoryId = await ListingWriter.FindCategoryId(conn, tx, value.CategorySlug, ct);
        if (categoryId is null)
        {
            return Results.ValidationProblem(new Dictionary<string, string[]> { ["categorySlug"] = ["Unknown category."] });
        }

        /* A published listing is never written to here (S0034). Its editor opens a staged copy
           -- a listing of its own, with its own photos, hours, questions and links -- and this
           endpoint is then called with *that* id, which is a draft and takes the ordinary path
           below. Refusing it rather than quietly redirecting the write is the point: an owner's
           save must land where their screen says it landed, and a client that has not been told
           about staging should be told, not silently redirected.

           POST /me/listings/{id}/pending-changes is how the copy is made. */
        if (currentStatus == "active")
        {
            return Results.Problem(
                "This listing is on the site. Start a pending change first and edit that copy, so the live page keeps working until we approve it.",
                statusCode: StatusCodes.Status409Conflict);
        }

        /* The area is a choice, on a listing nobody has reviewed yet *and* on a staged copy.

           A new listing is started as a draft before the owner has said anything, so it has to
           begin in *some* area -- the one their first listing is in -- and this is where they
           correct it.

           A staged copy used to be excluded, which meant the area was the one thing about a
           published business its owner could never change: a shop that actually moved across the
           city stayed filed where it opened, and the only route was to ask staff, who had no field
           for it either. The reason given was that the area is part of the public address -- which
           is true and turns out not to be an obstacle. A listing's slug alone is unique across the
           directory (S0015), so `UrlResolver` verifies the category and area segments in front of
           it instead of searching on them, and answers a permanent one-hop redirect when they do
           not match. Moving a business has therefore always been URL-safe; nothing was relying on
           the lock.

           On a published listing the change goes through moderation like every other field, which
           is the point of editing a copy: `StagedListings.ApplyAsync` copies `locality_id` onto the
           published row when a moderator approves it.

           Moving it also moves the map point, because the point it has is the old area's centre:
           an owner who has set no point of their own would otherwise keep a pin in the area they
           just moved out of. An explicit point in the request still wins. */
        var latitude = lockResult.Value.Latitude;
        var longitude = lockResult.Value.Longitude;
        var mayChooseArea = neverPublic || staged;
        if (mayChooseArea
            && value.LocalitySlug is { Length: > 0 } chosenArea
            && !string.Equals(chosenArea, lockResult.Value.LocalitySlug, StringComparison.Ordinal))
        {
            var moved = await ListingWriter.FindLocality(conn, tx, value.CitySlug, chosenArea, ct);
            if (moved is null)
            {
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["localitySlug"] = ["Unknown area."] });
            }

            await ListingWriter.MoveToLocality(conn, tx, id, moved.Id, ct);
            latitude = value.Latitude ?? moved.Latitude;
            longitude = value.Longitude ?? moved.Longitude;
        }

        await ListingWriter.UpdateListing(conn, tx, id, value, latitude, longitude, ct);
        await ListingWriter.SetPrimaryCategory(conn, tx, id, categoryId.Value, ct);

        /* What a save does to the status of a listing that is *not* published.

           Submit queues it. Save leaves a draft a draft and a rejection a rejection, so an owner
           can build a listing across several sittings without it being reviewed in between. There
           is no public version to protect in either case, so the edit is written straight through.

           The rejection note is cleared only when the listing actually enters the queue: a save
           that leaves it rejected keeps the note, because the owner is still reading it. */
        var newStatus = ListingReadiness.StatusAfterOwnerSave(currentStatus, input.SubmitForReview, staged);
        var entersQueue = newStatus == "pending_review";

        /* The first real save turns an unsaved new listing into an ordinary draft. A no-op for
           anything else, which is why it is called without asking.

           **This has to happen before the status is written, not after.** `S0034`'s CHECK
           constraint `listings_placeholder_is_a_draft` says a placeholder row must still be a
           draft (`is_placeholder = 0 OR (status = 'draft' AND staged_for_listing_id IS NULL)`).
           Clearing the flag afterwards meant that an owner who filled in a brand-new business and
           pressed *Submit for review* in the same save had `status = 'pending_review'` written
           while the row was still flagged a placeholder, so SQL Server refused the UPDATE and the
           request became a 500 -- and the statement that would have made it legal was the next one
           along, which never ran. Reproduced against QA on 2026-12-04 three times in forty seconds,
           which is what an owner retrying looks like.

           Written in this order the row stops being a placeholder before it stops being a draft, so
           the constraint is satisfied at every point and the transaction never sees an illegal
           state. Pinned by `scripts/check-placeholder-status-order.test.mjs`, which asserts the ordering
           in every listing-status method in this file; the .NET integration tests run without a
           database, so nothing there can execute the statement pair that was wrong. */
        await StagedListings.ClearPlaceholderAsync(conn, tx, id, ct);

        await using (var requeue = new SqlCommand(
            @"UPDATE dbo.listings
              SET status = @status,
                  review_note = CASE WHEN @entersQueue = 1 THEN NULL ELSE review_note END,
                  updated_at = SYSDATETIMEOFFSET()
              WHERE id = @id", conn, tx))
        {
            requeue.Parameters.AddWithValue("id", id);
            requeue.Parameters.Add(new SqlParameter("status", SqlDbType.VarChar) { Value = newStatus });
            requeue.Parameters.AddWithValue("entersQueue", entersQueue);
            await requeue.ExecuteNonQueryAsync(ct);
        }

        await WriteAudit(conn, tx, userId, "listing.updated", id, http, ct);
        var dto = await LoadOwned(conn, tx, userId, id, ct);
        await tx.CommitAsync(ct);

        /* A save is the usual way a listing reaches the queue -- it queues itself the moment the
           address and the description are both there, and the owner never presses a submit button
           (see StatusAfterOwnerSave). So the acknowledgement belongs here as well as on the explicit
           route, or the common path would be the silent one.

           `entersQueue` alone is not the condition, though: StatusAfterOwnerSave returns
           'pending_review' for a listing that was already 'pending_review', so every save made while
           a listing sits in the queue would otherwise send another "it is waiting to be reviewed"
           email. Entering the queue is a change of status, and an owner tidying their description an
           hour later has not submitted anything again. The fifteen-minute window in
           ListingSubmissionNotifications absorbs an accidental repeat; it is not a substitute for
           asking the right question here.

           After the commit, and incapable of failing the save: SendSubmittedAsync logs and swallows
           everything, including a database without S0039. */
        if (entersQueue && currentStatus != "pending_review")
        {
            await ListingSubmissionNotifications.SendSubmittedAsync(
                conn, notifier, emailSettings, id, wasRejected: currentStatus == "rejected", logger, ct);
        }

        return Results.Ok(dto);
    }

    // ------------------------------------------------------------------ submit for review
    private static async Task<IResult> Submit(
        long id,
        ClaimsPrincipal principal,
        HttpContext http,
        SqlDatabase db,
        Notifier notifier,
        EmailSettings emailSettings,
        ILogger<Program> logger,
        CancellationToken ct)
    {
        if (!MeEndpoints.TryGetUserId(principal, out var userId))
        {
            return Results.Unauthorized();
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        var lockResult = await LockOwned(conn, tx, userId, id, ct);
        if (lockResult is null)
        {
            return Results.NotFound();
        }
        if (lockResult.Value.Status is not ("draft" or "rejected"))
        {
            return Results.Problem("Only draft or rejected listings can be submitted.", statusCode: StatusCodes.Status409Conflict);
        }

        var listing = await LoadOwned(conn, tx, userId, id, ct);
        if (listing is null)
        {
            return Results.NotFound();
        }

        /* The same rule creating and editing use. This endpoint is still here for a draft made
           before saving started queueing automatically, and for anything that calls it directly. */
        var missing = ListingReadiness.MissingForReview(listing.AddressLine, listing.Description);
        if (missing.Count > 0)
        {
            return Results.ValidationProblem(missing);
        }

        /* Before the status moves, for the same reason `Update` does it in that order: a placeholder
           row must still be a draft (`listings_placeholder_is_a_draft`, S0034), so queueing one
           without clearing the flag first is an UPDATE the database refuses and a 500 for the
           owner. This route is reachable on a placeholder -- the gate above admits any `draft` --
           so it carries the same hazard as the save path and the same fix. */
        await StagedListings.ClearPlaceholderAsync(conn, tx, id, ct);

        // The old rejection reason goes with the old version: the owner has just changed the listing.
        await using (var submit = new SqlCommand(
            "UPDATE dbo.listings SET status = 'pending_review', review_note = NULL, updated_at = SYSDATETIMEOFFSET() WHERE id = @id", conn, tx))
        {
            submit.Parameters.AddWithValue("id", id);
            await submit.ExecuteNonQueryAsync(ct);
        }

        await WriteAudit(conn, tx, userId, "listing.submitted", id, http, ct);
        var dto = await LoadOwned(conn, tx, userId, id, ct);
        await tx.CommitAsync(ct);

        // The gate above admitted only 'draft' or 'rejected', so the status read under the lock is
        // what says whether a moderator has seen this listing before.
        await ListingSubmissionNotifications.SendSubmittedAsync(
            conn, notifier, emailSettings, id, wasRejected: lockResult.Value.Status == "rejected", logger, ct);

        return Results.Ok(dto);
    }

    // ------------------------------------------------------------------ helpers
    private static OwnerListingDto Read(SqlDataReader r)
    {
        var city = r.GetString(11);
        var locality = r.GetString(12);
        var category = r.IsDBNull(14) ? null : r.GetString(14);
        var slug = r.GetString(1);
        return new OwnerListingDto(
            r.GetInt64(0),
            slug,
            r.GetString(2),
            r.IsDBNull(3) ? null : r.GetString(3),
            r.IsDBNull(4) ? null : r.GetString(4),
            r.IsDBNull(5) ? null : r.GetString(5),
            r.GetString(6),
            r.IsDBNull(7) ? null : r.GetString(7),
            r.IsDBNull(8) ? null : r.GetString(8),
            r.GetDouble(9),
            r.GetDouble(10),
            city,
            locality,
            r.GetString(13),
            category,
            r.IsDBNull(15) ? null : r.GetString(15),
            r.GetString(16),
            r.IsDBNull(17) ? null : r.GetString(17),
            r.IsDBNull(18) ? null : r.GetFieldValue<DateTimeOffset>(18),
            PublicUrl.ForListing(city, locality, category, slug),
            r.GetString(19),
            r.GetString(20),
            r.GetBoolean(21),
            r.IsDBNull(22) ? null : r.GetFieldValue<DateTimeOffset>(22),
            // COUNT_BIG returns bigint; the count of open alerts on one listing fits an int easily.
            (int)r.GetInt64(23),
            /* The staged edit itself is read separately (LoadOwned), so this stays null here and is
               filled in there. These two say what *this* row is: a staged copy, or a new listing
               nobody has saved yet. */
            PendingChanges: null,
            StagedForListingId: r.IsDBNull(24) ? null : r.GetInt64(24),
            IsPlaceholder: r.GetBoolean(25),
            ManagedBy: r.IsDBNull(26) ? null : r.GetString(26),
            ContactName: r.IsDBNull(27) ? null : r.GetString(27),
            ContactPhone: r.IsDBNull(28) ? null : r.GetString(28),
            ContactRole: r.IsDBNull(29) ? null : r.GetString(29));
    }

    private static async Task<OwnerListingDto?> LoadOwned(SqlConnection conn, SqlTransaction? tx, long userId, long listingId, CancellationToken ct)
    {
        OwnerListingDto? dto;
        await using (var command = new SqlCommand(OwnedListingSelect + " AND li.id = @id", conn, tx))
        {
            command.Parameters.AddWithValue("user", userId);
            command.Parameters.AddWithValue("id", listingId);
            await using var reader = await command.ExecuteReaderAsync(ct);
            dto = await reader.ReadAsync(ct) ? Read(reader) : null;
        }

        if (dto is null)
        {
            return null;
        }

        /* The owner's own edit, if they have one waiting (S0034). A second query rather than a
           join: the select above is read by position and documented as append-only. */
        var staged = await StagedListings.ForListingAsync(conn, tx, listingId, ct);
        return staged is null ? dto : dto with { PendingChanges = ToDto(staged) };
    }

    /// <summary>The staged edit as the owner's screens read it.</summary>
    private static PendingChangeDto ToDto(StagedListings.Staged staged) => new(
        staged.ListingId,
        staged.Status,
        staged.ReviewNote,
        staged.ReviewedAt,
        staged.UpdatedAt);

    /// <summary>
    /// Throws away the owner's staged edit, so their screens show the published version again.
    /// </summary>
    /// <remarks>
    /// Only their own, and only one that has not been applied -- an applied edit is not a row any
    /// more, it is the listing. A rejected one may be discarded too: that is an owner deciding the
    /// moderator was right and they would rather start from what is live.
    /// </remarks>
    /// <summary>
    /// Takes a copy of a published listing for its owner to edit (S0034).
    /// </summary>
    /// <remarks>
    /// The copy includes every section -- photos, opening hours, questions, content, amenities,
    /// links -- so the owner edits their own version of the whole listing and the published one
    /// keeps serving every part of it until a moderator approves the change.
    ///
    /// Idempotent: a second call returns the copy that already exists rather than a second one, and
    /// the filtered unique index on <c>staged_for_listing_id</c> makes that true even under two
    /// requests at once. The listing row is locked first, so the two queue instead of racing.
    ///
    /// Only a published listing has anything to stage. A draft, a rejection or a listing already in
    /// the review queue is edited in place: there is no public version to protect, which is the same
    /// rule the update handler applies.
    /// </remarks>
    private static async Task<IResult> StartPendingChanges(
        long id,
        ClaimsPrincipal principal,
        HttpContext http,
        SqlDatabase db,
        CancellationToken ct)
    {
        if (!MeEndpoints.TryGetUserId(principal, out var userId))
        {
            return Results.Unauthorized();
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        // Ownership first, through the same lock every other write on this listing takes.
        var lockResult = await LockOwned(conn, tx, userId, id, ct);
        if (lockResult is null)
        {
            return Results.NotFound();
        }
        if (lockResult.Value.Status != "active")
        {
            return Results.Problem(
                "This listing is not on the site, so there is nothing to protect while you edit it. Edit it directly.",
                statusCode: StatusCodes.Status409Conflict);
        }

        var existing = await StagedListings.ForListingAsync(conn, tx, id, ct);
        if (existing is not null)
        {
            await tx.CommitAsync(ct);
            return Results.Ok(await Load(db, userId, existing.ListingId, ct));
        }

        var stagedId = await StagedListings.CreateAsync(conn, tx, id, userId, ct);
        await WriteAudit(conn, tx, userId, "listing.changes_started", id, http, ct);
        var dto = await LoadOwned(conn, tx, userId, stagedId, ct);
        await tx.CommitAsync(ct);
        return Results.Ok(dto);
    }

    /// <summary>
    /// Throws a staged copy away, so the owner's screens show the published listing again.
    /// </summary>
    /// <remarks>
    /// Takes the published listing's id, because that is what the owner is looking at. Files are
    /// deleted after the transaction commits, and only the ones no row references any anymore -- a
    /// photo copied from the published listing is still that listing's photo, and deleting its file
    /// would blank the live page. See <c>StagedListings.DiscardAsync</c>.
    /// </remarks>
    private static async Task<IResult> DiscardPendingChanges(
        long id,
        ClaimsPrincipal principal,
        HttpContext http,
        SqlDatabase db,
        IMediaStorage storage,
        CancellationToken ct)
    {
        if (!MeEndpoints.TryGetUserId(principal, out var userId))
        {
            return Results.Unauthorized();
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        var lockResult = await LockOwned(conn, tx, userId, id, ct);
        if (lockResult is null)
        {
            return Results.NotFound();
        }

        var staged = await StagedListings.ForListingAsync(conn, tx, id, ct);
        if (staged is null)
        {
            return Results.NotFound();
        }

        var orphaned = await StagedListings.DiscardAsync(conn, tx, staged.ListingId, ct);
        await WriteAudit(conn, tx, userId, "listing.changes_discarded", id, http, ct);
        var dto = await LoadOwned(conn, tx, userId, id, ct);
        await tx.CommitAsync(ct);

        /* After the commit, never before: a rolled-back discard that had already deleted the files
           would leave rows pointing at nothing. A failure here leaves a file nobody references,
           which costs pence and is cleaned up by the script in database/sqlserver/manual. */
        foreach (var key in orphaned)
        {
            await storage.DeleteAsync(key, CancellationToken.None);
        }

        return Results.Ok(dto);
    }

    /// <summary>
    /// The owner's unsaved new listing, created if they do not have one (S0034).
    /// </summary>
    /// <remarks>
    /// This is what lets somebody fill all five sections of a new listing before saving anything: a
    /// photo, an opening time and a question all belong to a listing, so the listing exists from the
    /// moment they press Add. It is a draft, so the public never sees it, and it is marked as a
    /// placeholder, which keeps it out of the five-listing limit and labels it in their list.
    ///
    /// Pressing Add twice returns the same listing. That is enforced by a unique filtered index
    /// rather than by this check alone, so two requests at once cannot both create one.
    ///
    /// It needs a business and an area. The business is the owner's own (registration creates it);
    /// the area is their first listing's, because a new listing's area is chosen on the form and
    /// the row needs something until then -- it is saved with whatever the form says.
    /// </remarks>
    private static async Task<IResult> StartNewListing(
        ClaimsPrincipal principal,
        HttpContext http,
        SqlDatabase db,
        CancellationToken ct)
    {
        if (!MeEndpoints.TryGetUserId(principal, out var userId))
        {
            return Results.Unauthorized();
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        var ownerPhone = await GetOwnerPhone(conn, tx, userId, ct);
        if (ownerPhone is null)
        {
            return Results.Unauthorized();
        }

        long businessId;
        int localityId;
        await using (var owned = new SqlCommand(
            /* The owner's business, and an area to start the row in.

               The join onto dbo.listings used to be an inner one, with the comment that a
               registered owner always has both because onboarding creates the business and the
               first listing. That stopped being true the moment owners could delete listings: an
               owner who removed their last one still had a business, but this query returned
               nothing and the endpoint answered "Finish registering your business first." They
               were fully registered, and needed a listing in order to be allowed to create a
               listing.

               The business now comes from membership alone, which is what actually establishes
               registration. The area is only a seed -- a row needs one before anybody has said
               which -- so it prefers the owner's most recent listing and falls back to any area
               when there is none. The editor lets a draft choose its own area (mayChooseArea), and
               the listing cannot be submitted without one, so an arbitrary starting value is
               replaced before it can mean anything. */
            @"SELECT TOP (1)
                     bm.business_id,
                     COALESCE(
                         (SELECT TOP (1) li.locality_id
                          FROM dbo.listings li
                          WHERE li.business_id = bm.business_id
                          ORDER BY li.created_at DESC, li.id DESC),
                         (SELECT TOP (1) lo.id FROM dbo.localities lo ORDER BY lo.id)) AS locality_id
              FROM dbo.business_members bm
              WHERE bm.user_id = @user
              ORDER BY bm.business_id", conn, tx))
        {
            owned.Parameters.AddWithValue("user", userId);
            await using var reader = await owned.ExecuteReaderAsync(ct);
            if (!await reader.ReadAsync(ct))
            {
                /* No membership of any business: this caller really has not registered. An owner
                   with a business but no listings no longer reaches this. */
                return Results.Problem(
                    "Finish registering your business first.",
                    statusCode: StatusCodes.Status409Conflict);
            }
            businessId = reader.GetInt64(0);
            if (reader.IsDBNull(1))
            {
                /* Only reachable when dbo.localities is empty, which means the reference seeds have
                   never run. Said plainly rather than failing on the NOT NULL column further down. */
                return Results.Problem(
                    "The directory has no areas yet, so a listing cannot be started.",
                    statusCode: StatusCodes.Status409Conflict);
            }
            localityId = reader.GetInt32(1);
        }

        /* The limit is checked here as well as on create: a placeholder does not count towards it,
           but somebody at the limit should be told now rather than after filling in five sections. */
        await using (var count = new SqlCommand(
            @"SELECT COUNT_BIG(*) FROM dbo.listings li
              JOIN dbo.business_members bm ON bm.business_id = li.business_id AND bm.user_id = @user
              WHERE li.status <> 'archived'
                AND li.staged_for_listing_id IS NULL
                AND li.is_placeholder = 0", conn, tx))
        {
            count.Parameters.AddWithValue("user", userId);
            if ((long)(await count.ExecuteScalarAsync(ct))! >= MaxListingsPerOwner)
            {
                return Results.Problem(
                    $"You have reached the limit of {MaxListingsPerOwner} listings.",
                    statusCode: StatusCodes.Status409Conflict);
            }
        }

        var listingId = await StagedListings.GetOrCreatePlaceholderAsync(
            conn, tx, userId, businessId, localityId, ownerPhone, ct);

        await WriteAudit(conn, tx, userId, "listing.started", listingId, http, ct);
        var dto = await LoadOwned(conn, tx, userId, listingId, ct);
        await tx.CommitAsync(ct);
        return Results.Ok(dto);
    }


    /// <summary>What the owner is told after a delete that archived instead of removing.</summary>
    public sealed record DeletedDto(string Outcome, string Message);

    /// <summary>
    /// Deletes one of the caller's own listings.
    /// </summary>
    /// <remarks>
    /// <para>
    /// <b>Ownership is established from the token, never from the id.</b> The id in the path names
    /// a row; it does not prove anything about who is asking. The lookup joins `business_members`
    /// on the caller's own user id, so a listing belonging to somebody else does not match and the
    /// answer is 404 rather than 403 -- an owner has no business learning that another owner's
    /// listing id exists.
    /// </para>
    /// <para>
    /// <b>Two outcomes, decided by whether money is involved.</b> A listing that has never carried
    /// a subscription or a payment is removed outright; its children go with it through the
    /// cascades already on their foreign keys. A listing that has either is <i>archived</i>
    /// instead: `status = 'archived'` is unreachable by every public query, so it leaves the site
    /// exactly as a delete would, while the subscription and payment rows -- which are financial
    /// records, and not the owner's to erase -- stay where they are.
    /// </para>
    /// <para>
    /// The super-admin delete refuses outright in that case and says to archive it. Staff can do
    /// that; an owner has no archive button, so refusing would leave them stuck with a listing they
    /// cannot remove. Doing the archive for them is the same outcome by the only route they have.
    /// </para>
    /// </remarks>
    private static async Task<IResult> DeleteOwned(
        long id,
        ClaimsPrincipal principal,
        HttpContext http,
        SqlDatabase db,
        CancellationToken ct)
    {
        if (!MeEndpoints.TryGetUserId(principal, out var userId))
        {
            return Results.Unauthorized();
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        string slug;
        string name;
        string status;
        bool isPlaceholder;
        long subscriptions;
        long payments;

        /* The row is locked as it is read, so two deletes of the same listing queue instead of both
           acting on what they saw. The join is the authorisation: no membership, no row. */
        await using (var find = new SqlCommand(
            @"SELECT li.slug, li.name, li.status, li.is_placeholder,
                     (SELECT COUNT_BIG(*) FROM dbo.subscriptions s WHERE s.listing_id = li.id),
                     (SELECT COUNT_BIG(*) FROM dbo.subscription_payments p WHERE p.listing_id = li.id)
              FROM dbo.listings li WITH (UPDLOCK, HOLDLOCK, ROWLOCK)
              JOIN dbo.business_members bm ON bm.business_id = li.business_id AND bm.user_id = @user
              WHERE li.id = @id AND li.status <> 'archived'", conn, tx))
        {
            find.Parameters.AddWithValue("user", userId);
            find.Parameters.AddWithValue("id", id);
            await using var reader = await find.ExecuteReaderAsync(ct);
            if (!await reader.ReadAsync(ct))
            {
                /* Not theirs, already gone, or already archived. All three are the same answer:
                   there is nothing here for this caller to delete. Deleting twice is therefore
                   safe, which matters because the button can be pressed twice. */
                return Results.NotFound();
            }
            slug = reader.GetString(0);
            name = reader.GetString(1);
            status = reader.GetString(2);
            isPlaceholder = reader.GetBoolean(3);
            subscriptions = reader.GetInt64(4);
            payments = reader.GetInt64(5);
        }

        var keepRecords = subscriptions > 0 || payments > 0;

        /* Written before the change and inside the same transaction, as the super-admin delete does
           and for the same reason: written after, it would record an id that no longer resolves,
           and if the delete threw the log would be missing the entry entirely. */
        await WriteAudit(
            conn, tx, userId,
            keepRecords ? "listing.archived_by_owner" : "listing.deleted_by_owner",
            id, http, ct);

        if (keepRecords)
        {
            await using var archive = new SqlCommand(
                @"UPDATE dbo.listings
                  SET status = 'archived', updated_at = SYSDATETIMEOFFSET()
                  WHERE id = @id", conn, tx);
            archive.Parameters.AddWithValue("id", id);
            await archive.ExecuteNonQueryAsync(ct);

            await tx.CommitAsync(ct);
            return Results.Ok(new DeletedDto(
                "archived",
                "This listing is no longer on Hyderabad Links. Its payment history has been kept."));
        }

        /* The SEO overrides go first, while the staged copies are still findable through
           `staged_for_listing_id`. `page_meta.entity_id` is polymorphic, so nothing can cascade it;
           left behind, a row stays `is_active` and the admin SEO screen keeps reporting a live
           configuration for a listing nobody can open. See Listings/ListingSeoOverrides.cs.

           Only on this branch. The archive branch above keeps the listing row, so its overrides are
           still about something that exists and are the owner's to keep. */
        await Listings.ListingSeoOverrides.DeleteForListingAsync(conn, tx, id, ct);

        /* And the public address this listing had is given somewhere to go, before the joins that
           say where that is stop resolving. Without it the URL is a bare 404: a rename leaves a
           `slug_history` row and redirects, a delete left nothing at all, and every link and every
           bit of ranking the address had earned went with it. See Listings/UrlTombstones.cs. */
        await Listings.UrlTombstones.RecordListingDeletionAsync(conn, tx, id, ct);

        /* The staged copy goes too (S0034). `staged_for_listing_id` carries no foreign key -- SQL
           Server cannot cascade a self-reference -- so the relationship is maintained here, as it
           is in the super-admin delete. Without it the copy survives as a draft nothing points at,
           invisible to every screen because every screen skips staged rows. */
        await using (var staged = new SqlCommand(
            "DELETE FROM dbo.listings WHERE staged_for_listing_id = @id", conn, tx))
        {
            staged.Parameters.AddWithValue("id", id);
            await staged.ExecuteNonQueryAsync(ct);
        }

        await using (var delete = new SqlCommand(
            "DELETE FROM dbo.listings WHERE id = @id", conn, tx))
        {
            delete.Parameters.AddWithValue("id", id);
            await delete.ExecuteNonQueryAsync(ct);
        }

        await tx.CommitAsync(ct);
        return Results.Ok(new DeletedDto(
            "deleted",
            isPlaceholder || status == "draft"
                ? "That draft has been deleted."
                : "That listing has been deleted."));
    }

    /// <summary>One listing, on its own connection. For the paths that have already committed.</summary>
    private static async Task<OwnerListingDto?> Load(
        SqlDatabase db, long userId, long listingId, CancellationToken ct)
    {
        await using var conn = await db.OpenConnectionAsync(ct);
        return await LoadOwned(conn, null, userId, listingId, ct);
    }

    /// <summary>Locks the row so two edits cannot interleave. Returns null if the listing is not the caller's.</summary>
    private static async Task<(string Status, double Latitude, double Longitude, string LocalitySlug, bool Staged, bool IsPlaceholder, bool Verified, string? ManagedBy)?> LockOwned(
        SqlConnection conn, SqlTransaction tx, long userId, long listingId, CancellationToken ct)
    {
        await using var command = new SqlCommand(
            /* The row is locked as it is read, so two requests for the same one queue rather than
               both acting on what they saw. PostgreSQL wrote that as FOR UPDATE after the query;
               SQL Server puts it on the table as a hint. HOLDLOCK keeps it to the end of the
               transaction, which is what FOR UPDATE did. */
            @"SELECT li.status, li.location.Lat, li.location.Long, lo.slug,
                     CASE WHEN li.staged_for_listing_id IS NULL THEN 0 ELSE 1 END,
                     li.is_placeholder,
                     -- Whether this listing may set `managed_by`, and what it has stored now.
                     -- From the entitlement view, so a lapsed period loses the right on the next
                     -- save while the saved name itself stays in the row.
                     e.is_verified, li.managed_by
              FROM dbo.listings li WITH (UPDLOCK, HOLDLOCK, ROWLOCK)
              JOIN dbo.business_members bm ON bm.business_id = li.business_id AND bm.user_id = @user
              JOIN dbo.listing_entitlements e ON e.listing_id = li.id
              JOIN dbo.localities lo ON lo.id = li.locality_id
              WHERE li.id = @id AND li.status <> 'archived'", conn, tx);
        command.Parameters.AddWithValue("user", userId);
        command.Parameters.AddWithValue("id", listingId);
        await using var reader = await command.ExecuteReaderAsync(ct);
        return await reader.ReadAsync(ct)
            ? (reader.GetString(0), reader.GetDouble(1), reader.GetDouble(2), reader.GetString(3), reader.GetInt32(4) == 1, reader.GetBoolean(5),
               reader.GetBoolean(6), reader.IsDBNull(7) ? null : reader.GetString(7))
            : null;
    }

    private static async Task<string?> GetOwnerPhone(SqlConnection conn, SqlTransaction tx, long userId, CancellationToken ct)
    {
        await using var command = new SqlCommand("SELECT phone_e164 FROM dbo.users WHERE id = @id AND status = 'active'", conn, tx);
        command.Parameters.AddWithValue("id", userId);
        return (string?)await command.ExecuteScalarAsync(ct);
    }

    private static async Task WriteAudit(SqlConnection conn, SqlTransaction tx, long userId, string action, long listingId, HttpContext http, CancellationToken ct)
    {
        IPAddress? ip = http.Connection.RemoteIpAddress;
        await using var command = new SqlCommand(
            @"INSERT INTO dbo.audit_logs (actor_type, actor_id, action, entity_type, entity_id, ip)
              VALUES ('owner', @user, @action, 'listing', @entity, @ip)", conn, tx);
        command.Parameters.AddWithValue("user", userId);
        command.Parameters.AddWithValue("action", action);
        command.Parameters.AddWithValue("entity", listingId.ToString(System.Globalization.CultureInfo.InvariantCulture));
        command.Parameters.Add(new SqlParameter("ip", SqlDbType.VarChar) { Value = (object?)ip?.ToString() ?? DBNull.Value });
        await command.ExecuteNonQueryAsync(ct);
    }
}
