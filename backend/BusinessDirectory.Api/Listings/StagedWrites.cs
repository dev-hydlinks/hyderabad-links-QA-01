using BusinessDirectory.Api.Data;
using BusinessDirectory.Api.Notifications;
using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Listings;

/// <summary>
/// Refuses a write to a section of a listing that is on the site (S0034).
///
/// A listing's photos, opening hours, questions, content, amenities and links are written by their
/// own endpoints, and each of them used to publish immediately: adding a photo to a live listing
/// changed the live page while an edit to its name and address sat in review. That is the
/// inconsistency whole-listing staging exists to remove — so these endpoints now refuse a published
/// listing, and the owner's editor works on a staged copy where every section is writable.
///
/// <para>
/// <b>Why a filter and not a line in each handler.</b> There are thirteen write handlers across the
/// five sections, and a check in each is a check the fourteenth will not have. A filter on the five
/// route groups cannot be forgotten by the next endpoint added to one — the same argument that put
/// the suspension check in <c>ActiveAccount</c> rather than in a dozen queries. It also means the
/// rule is stated once, in words, where somebody looking for it will find it.
/// </para>
/// <para>
/// <b>Reads are untouched.</b> A GET of a published listing's hours or photos is how the owner's
/// screens and the moderator's comparison read the current version. Only writes are refused.
/// </para>
/// <para>
/// <b>It costs one indexed lookup</b> by primary key on a write, which the handler behind it was
/// going to do anyway when it checked ownership.
/// </para>
/// </summary>
public static class StagedWrites
{
    /// <summary>
    /// The statement the filter runs: is this listing on the site?
    /// </summary>
    /// <remarks>
    /// Named rather than inlined so a test can assert it without a database, as
    /// <c>ActiveAccount.Realm</c> does. The id is a parameter (decision D6).
    /// </remarks>
    public const string Sql = "SELECT TOP (1) 1 FROM dbo.listings WHERE id = @id AND status = 'active'";

    /// <summary>
    /// What the owner is told. It names the way forward, because "refused" on its own would read as
    /// a fault: the editor's own screen offers exactly this.
    /// </summary>
    public const string Refusal =
        "This listing is on the site, so its sections cannot be changed directly. "
        + "Start a pending change and edit that copy; the live page keeps working until we approve it.";

    /// <summary>The route value every section group carries: /me/listings/{id}/…</summary>
    public const string RouteValue = "id";

    /// <summary>
    /// Applies the rule to one section's route group.
    /// </summary>
    /// <remarks>
    /// GET, HEAD and OPTIONS pass through. Anything else is a write, including the POSTs that move a
    /// photo or acknowledge an action, and a listing id that is not a number or not there at all is
    /// left to the handler — it knows what its own route looks like and answers 404 or 400 better
    /// than a filter could guess.
    /// </remarks>
    public static RouteGroupBuilder RefuseWritesToPublishedListings(this RouteGroupBuilder group)
    {
        group.AddEndpointFilter(FilterAsync);
        return group;
    }

    /// <summary>
    /// The same rule on one route, for the sections whose endpoints are mapped on the listings
    /// group rather than on a group of their own.
    /// </summary>
    /// <remarks>
    /// Applied at the mapping, beside the route it guards, so the set of guarded writes can be read
    /// in one place. A section that grows a group of its own should use the overload above instead:
    /// then a route added to it later is covered without anybody remembering.
    /// </remarks>
    public static RouteHandlerBuilder RefuseWritesToPublishedListings(this RouteHandlerBuilder route)
    {
        route.AddEndpointFilter(FilterAsync);
        return route;
    }

    /// <summary>
    /// Refuses anything at all on a staged copy, in both directions.
    /// </summary>
    /// <remarks>
    /// For the subscription routes. A staged copy is not a business: it is somebody's proposed next
    /// version of one, it is deleted when the edit is approved, and its entitlement is read from the
    /// listing it stands in for. So buying a plan for it would take money for a row that is about to
    /// disappear, and reading one would show a plan screen for something that cannot hold a plan.
    ///
    /// Refused rather than redirected to the parent, for the same reason the update handler refuses
    /// rather than redirecting: a payment must go where the screen says it is going.
    /// </remarks>
    public static RouteGroupBuilder RefuseStagedListings(this RouteGroupBuilder group)
    {
        group.AddEndpointFilter(async (context, next) =>
        {
            if (context.HttpContext.Request.RouteValues.TryGetValue(RouteValue, out var raw)
                && long.TryParse(
                    raw?.ToString(),
                    System.Globalization.NumberStyles.None,
                    System.Globalization.CultureInfo.InvariantCulture,
                    out var listingId))
            {
                var db = context.HttpContext.RequestServices.GetRequiredService<SqlDatabase>();
                var ct = context.HttpContext.RequestAborted;

                await using var command = db.CreateCommand(StagedSql);
                command.Parameters.AddWithValue("id", listingId);
                if (await command.ExecuteScalarAsync(ct) is not null)
                {
                    return Results.Problem(StagedRefusal, statusCode: StatusCodes.Status409Conflict);
                }
            }

            return await next(context);
        });

        return group;
    }

    /// <summary>Is this a staged copy of another listing?</summary>
    public const string StagedSql =
        "SELECT TOP (1) 1 FROM dbo.listings WHERE id = @id AND staged_for_listing_id IS NOT NULL";

    public const string StagedRefusal =
        "These are proposed changes to a listing, not a listing of its own. "
        + "Open the listing itself for its plan and payments.";

    // ---------------------------------------------------------------- sending an edit back to review

    /// <summary>
    /// Puts a staged copy into the review queue, because one of its sections has just changed.
    /// </summary>
    /// <remarks>
    /// <b>The hole this closes.</b> Whole-listing staging made every section of a published listing
    /// editable on a copy, and <c>ListingReadiness</c> decides what a save does to the copy's
    /// status. But the thirteen section handlers -- photos, opening hours, questions, About content,
    /// offerings, languages, Good to know, links -- write their own tables and have never touched
    /// <c>dbo.listings</c> at all. A staged copy is created as a <c>draft</c>, so an owner who
    /// opened a pending change, corrected their opening hours and went away left a copy in a state
    /// no queue selects. Their correction was saved, it was never reviewed, it never reached the
    /// site, and nothing on any screen said so. The only thing that worked was finding the separate
    /// *Submit for review* button on the details form.
    ///
    /// <para>
    /// <b>Why one statement and no read.</b> Every condition is in the WHERE clause, so this cannot
    /// queue something it should not and needs no lookup in front of it -- which matters, because
    /// the QA database is a long way from the API and a round trip is expensive. It is idempotent:
    /// run it twice, or on the eleventh photo of an upload, and the second one matches nothing.
    /// </para>
    ///
    /// <para>
    /// <b>What it refuses to queue.</b> A listing that is not a staged copy (a new listing being
    /// built over several sittings still waits for its owner, which is deliberate and unchanged);
    /// one already in the queue; and one that is not ready for review, because the API refuses an
    /// unreviewable submission everywhere else and this must agree. <c>is_placeholder = 0</c> is
    /// there so the statement provably cannot violate <c>listings_placeholder_is_a_draft</c>.
    /// </para>
    ///
    /// <para>
    /// <b>OUTPUT ... INTO, not a bare OUTPUT</b>, for the same reason <c>StagedListings.CreateAsync</c>
    /// does it: <c>dbo.listings</c> carries the <c>listings_trigrams</c> trigger and SQL Server
    /// refuses a bare OUTPUT on a triggered table. The previous status comes back in the same round
    /// trip, which is both "did this change anything" and "was it a rejection being corrected".
    /// </para>
    /// </remarks>
    public const string QueueSql =
        @"DECLARE @prior TABLE (status varchar(20));

          UPDATE dbo.listings
          SET status = 'pending_review',
              review_note = NULL,
              updated_at = SYSDATETIMEOFFSET()
          OUTPUT DELETED.status INTO @prior (status)
          WHERE id = @id
            AND staged_for_listing_id IS NOT NULL
            AND status IN ('draft', 'rejected')
            AND is_placeholder = 0
            AND address_line IS NOT NULL
            AND LEN(LTRIM(RTRIM(address_line))) > 0
            AND description IS NOT NULL
            AND LEN(LTRIM(RTRIM(description))) >= @minimumDescription;

          SELECT status FROM @prior;";

    /// <summary>
    /// Did the handler this filter wraps actually succeed?
    /// </summary>
    /// <remarks>
    /// A filter runs before the result is executed, so there is no response status to read yet --
    /// the handler's own <c>IResult</c> is the only evidence, and every one of these handlers
    /// returns something from <c>Results</c>, all of which carry their status code. Named and
    /// public so a unit test can assert it against the real results rather than a guess, the same
    /// reason <see cref="Sql"/> is a constant.
    ///
    /// <para>
    /// Deliberately strict: anything whose status cannot be read is treated as a failure. Queueing
    /// an edit that did not happen would show a moderator a change nobody made.
    /// </para>
    /// </remarks>
    public static bool Succeeded(object? result) =>
        result is IStatusCodeHttpResult { StatusCode: >= 200 and < 300 };

    /// <summary>
    /// Runs <see cref="QueueSql"/> and, when it changed something, says so to the owner and staff.
    /// </summary>
    private static async Task QueueForReviewAsync(HttpContext http, SqlDatabase db, long listingId)
    {
        /* Not the request's cancellation token, which every other call here uses. The section write
           has already committed. Abandoning the queueing because the browser navigated away would
           leave exactly the orphaned staged copy this method exists to prevent -- and that is not a
           hypothetical, it is the bug. The 8-second command timeout is the bound instead. */
        var ct = CancellationToken.None;
        var logger = http.RequestServices.GetRequiredService<ILogger<Program>>();

        try
        {
            await using var conn = await db.OpenConnectionAsync(ct);

            string? previousStatus;
            await using (var command = new SqlCommand(QueueSql, conn))
            {
                command.CommandTimeout = SqlDatabase.RequestCommandTimeoutSeconds;
                command.Parameters.AddWithValue("id", listingId);
                command.Parameters.AddWithValue(
                    "minimumDescription", ListingReadiness.MinimumDescriptionLength);
                previousStatus = await command.ExecuteScalarAsync(ct) as string;
            }

            if (previousStatus is null)
            {
                // Nothing to do: not a staged copy, already in the queue, or not yet reviewable.
                return;
            }

            /* The same pair of emails a details-form submission sends, so an owner who changes
               their hours hears the same thing as one who changes their address, and the staff
               inbox gets a work item either way. It logs and swallows its own failures, and its
               fifteen-minute window absorbs the repeats that a photo-by-photo upload produces. */
            await ListingSubmissionNotifications.SendSubmittedAsync(
                conn,
                http.RequestServices.GetRequiredService<Notifier>(),
                http.RequestServices.GetRequiredService<EmailSettings>(),
                listingId,
                wasRejected: previousStatus == "rejected",
                logger,
                ct);
        }
        catch (Exception ex) when (ex is SqlException or InvalidOperationException)
        {
            /* Swallowed, like the notifications themselves: the owner's edit is saved and telling
               them it failed would be false. Logged loudly, because a staged copy that did not
               reach the queue is the fault this code was written to end, and silence is how it hid
               the first time. */
            logger.LogError(
                ex,
                "Could not send listing {ListingId} back to review after a section was edited.",
                listingId);
        }
    }

    private static async ValueTask<object?> FilterAsync(
        EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        var method = context.HttpContext.Request.Method;
        if (HttpMethods.IsGet(method) || HttpMethods.IsHead(method) || HttpMethods.IsOptions(method))
        {
            return await next(context);
        }

        if (!context.HttpContext.Request.RouteValues.TryGetValue(RouteValue, out var raw)
            || !long.TryParse(
                raw?.ToString(),
                System.Globalization.NumberStyles.None,
                System.Globalization.CultureInfo.InvariantCulture,
                out var listingId))
        {
            // Not a number, or not there at all: the handler answers that better than a filter can.
            return await next(context);
        }

        var db = context.HttpContext.RequestServices.GetRequiredService<SqlDatabase>();

        await using (var command = db.CreateCommand(Sql))
        {
            command.Parameters.AddWithValue("id", listingId);
            if (await command.ExecuteScalarAsync(context.HttpContext.RequestAborted) is not null)
            {
                /* 409, not 403: nothing is wrong with the caller or their permissions. The
                   listing is simply in a state where this write goes somewhere else, and that
                   somewhere else is one request away. */
                return Results.Problem(Refusal, statusCode: StatusCodes.Status409Conflict);
            }
        }

        var result = await next(context);

        /* After the handler, and only if it worked: a section of a staged copy has changed, so the
           copy goes back to the moderators. This is the whole point of the filter being here --
           thirteen handlers would be thirteen places to forget. */
        if (Succeeded(result))
        {
            await QueueForReviewAsync(context.HttpContext, db, listingId);
        }

        return result;
    }
}
