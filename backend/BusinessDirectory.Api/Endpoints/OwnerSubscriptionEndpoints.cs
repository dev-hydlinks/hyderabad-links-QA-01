using BusinessDirectory.Api.Data;
using BusinessDirectory.Api.Listings;
using BusinessDirectory.Api.Payments;
using Microsoft.Data.SqlClient;
using System.Security.Claims;

namespace BusinessDirectory.Api.Endpoints;

/// <summary>
/// Buying and renewing the Verified plan, under /api/v1/me/listings/{id}/subscription.
///
/// Two routes: <c>GET</c> says what this listing has and what the paid plan costs, and
/// <c>POST /order</c> prepares the signed checkout the browser posts to PayU.
///
/// <b>There is deliberately no route here a browser can call to claim a payment succeeded.</b> The
/// result comes back to <see cref="PayUPaymentEndpoints"/>, which asks PayU server to server what
/// happened before anything is granted; <see cref="Subscriptions"/> has no method that grants a
/// period any other way.
///
/// With no provider configured every paying route answers **503** and writes nothing. That is the
/// honest answer: the alternative is a checkout nobody can verify, which ends with a customer
/// charged and no subscription, or a subscription granted for a payment that never happened.
///
/// The price is read from the <c>plans</c> table on each request, never from configuration or from a
/// constant, so a price change is an UPDATE and the amount the customer is charged is always the
/// amount the plan says.
/// </summary>
public static class OwnerSubscriptionEndpoints
{
    /// <param name="PlanSlug">What the listing is entitled to right now — 'free' once a period lapses.</param>
    /// <param name="PaidUntil">When the current period ends, or null when there is none.</param>
    /// <param name="SubscribedPlanSlug">What was last bought, which outlives the period that bought it.</param>
    /// <param name="PaymentsAvailable">
    /// False when no provider is configured. The website shows the plan and its price either way,
    /// and only hides the pay button, so an owner is never sent into a checkout that cannot complete.
    /// </param>
    public sealed record SubscriptionDto(
        string PlanSlug,
        string PlanName,
        bool Verified,
        DateTimeOffset? PaidUntil,
        string SubscribedPlanSlug,
        PaidPlanDto? PaidPlan,
        bool PaymentsAvailable);

    public sealed record PaidPlanDto(
        string Slug,
        string Name,
        long PricePaise,
        int PhotoLimit,
        int VideoLimit,
        /// <summary>
        /// <b>Legacy.</b> The link allowance a website built before S0029 renders as
        /// "up to {n} website and social links". Links are unlimited now, so there is no allowance
        /// to report — but the three websites deploy independently of this API, and an older build
        /// reading `undefined` here would print "No website or social links" on a plan that has
        /// them. It therefore keeps the number it always had. Remove once every deployed website
        /// reads <paramref name="CanNameLinks"/>; nothing in this repository reads it.
        /// </summary>
        int LinkLimit,
        bool CanNameLinks,
        int PeriodMonths);

    /// <param name="CheckoutUrl">Where the browser posts <paramref name="Fields"/>.</param>
    /// <param name="Fields">
    /// Exactly the form fields PayU expects, hash included. The browser posts them unchanged: the
    /// hash covers these values, so an edited amount or transaction id is a payment PayU refuses.
    /// The merchant key is among them, which is what it is for — it authorises nothing without the
    /// salt, and the salt never leaves the API.
    /// </param>
    public sealed record OrderDto(
        string OrderId,
        long AmountPaise,
        string Currency,
        string CheckoutUrl,
        IReadOnlyDictionary<string, string> Fields,
        string PlanName,
        string BusinessName);

    /// <summary>One row per listing, for the dashboard's own plans screen.</summary>
    public sealed record SubscriptionSummaryDto(
        long ListingId,
        string ListingName,
        string ListingStatus,
        string PlanSlug,
        string PlanName,
        bool Verified,
        DateTimeOffset? PaidUntil,
        string SubscribedPlanSlug);

    public sealed record SubscriptionsDto(
        List<SubscriptionSummaryDto> Items, PaidPlanDto? PaidPlan, bool PaymentsAvailable);

    public static RouteGroupBuilder MapOwnerSubscriptionEndpoints(this RouteGroupBuilder listings)
    {
        /* Not on a staged copy (S0034): it is a proposed version of a listing, it is deleted when
           the edit is approved, and its entitlement is read from the listing it stands in for.
           Taking money for it would be taking money for a row that is about to disappear. */
        var group = listings.MapGroup("/{id:long}/subscription").RefuseStagedListings();
        group.MapGet("", Get);
        group.MapPost("/order", CreateOrder);
        return listings;
    }

    /// <summary>
    /// Every listing's plan in one request, so the dashboard's plans screen is one round trip rather
    /// than one per listing.
    /// </summary>
    public static RouteGroupBuilder MapOwnerSubscriptionOverview(this RouteGroupBuilder me)
    {
        me.MapGet("/subscriptions", GetAll);
        return me;
    }

    private static async Task<IResult> GetAll(
        ClaimsPrincipal principal,
        SqlDatabase db,
        PaymentSettings payments,
        IPaymentGateway gateway,
        CancellationToken ct)
    {
        if (!MeEndpoints.TryGetUserId(principal, out var userId))
        {
            return Results.Unauthorized();
        }

        await using var conn = await db.OpenConnectionAsync(ct);

        var items = new List<SubscriptionSummaryDto>();
        await using (var command = new SqlCommand(
            @"SELECT li.id, li.name, li.status, e.effective_plan_slug, e.effective_plan_name,
                     e.is_verified, e.paid_until, e.subscribed_plan_slug
              FROM dbo.listings li
              JOIN dbo.business_members bm ON bm.business_id = li.business_id AND bm.user_id = @user
              JOIN dbo.listing_entitlements e ON e.listing_id = li.id
              /* A staged copy inherits its parent's plan (S0034 alters the entitlements view to
                 look it up), so listing one here would show the same subscription twice. An unsaved
                 new listing has no plan decision to make yet. */
              WHERE li.status <> 'archived'
                AND li.staged_for_listing_id IS NULL
                AND li.is_placeholder = 0
              ORDER BY e.is_verified DESC, li.name", conn))
        {
            command.Parameters.AddWithValue("user", userId);

            await using var reader = await command.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
            {
                items.Add(new SubscriptionSummaryDto(
                    reader.GetInt64(0),
                    reader.GetString(1),
                    reader.GetString(2),
                    reader.GetString(3),
                    reader.GetString(4),
                    reader.GetBoolean(5),
                    await reader.IsDBNullAsync(6, ct) ? null : reader.GetDateTimeOffset(6),
                    reader.GetString(7)));
            }
        }

        var paidPlan = await ReadPaidPlan(conn, null, payments.PlanSlug, payments.PeriodMonths, ct);
        return Results.Ok(new SubscriptionsDto(items, paidPlan, gateway.IsConfigured));
    }

    private static async Task<IResult> Get(
        long id,
        ClaimsPrincipal principal,
        SqlDatabase db,
        PaymentSettings payments,
        IPaymentGateway gateway,
        CancellationToken ct)
    {
        if (!MeEndpoints.TryGetUserId(principal, out var userId))
        {
            return Results.Unauthorized();
        }

        await using var conn = await db.OpenConnectionAsync(ct);

        var state = await ReadEntitlement(conn, null, userId, id, ct);
        if (state is null)
        {
            return Results.NotFound();
        }

        var paidPlan = await ReadPaidPlan(conn, null, payments.PlanSlug, payments.PeriodMonths, ct);

        return Results.Ok(new SubscriptionDto(
            state.PlanSlug,
            state.PlanName,
            state.Verified,
            state.PaidUntil,
            state.SubscribedPlanSlug,
            paidPlan,
            gateway.IsConfigured));
    }

    private static async Task<IResult> CreateOrder(
        long id,
        ClaimsPrincipal principal,
        SqlDatabase db,
        PaymentSettings payments,
        IPaymentGateway gateway,
        ILogger<Program> logger,
        CancellationToken ct)
    {
        if (!MeEndpoints.TryGetUserId(principal, out var userId))
        {
            return Results.Unauthorized();
        }

        if (!gateway.IsConfigured)
        {
            return Results.Problem(
                "Online payment is not available yet. Nothing has been charged.",
                statusCode: StatusCodes.Status503ServiceUnavailable);
        }

        await using var conn = await db.OpenConnectionAsync(ct);

        var state = await ReadEntitlement(conn, null, userId, id, ct);
        if (state is null)
        {
            return Results.NotFound();
        }

        var paidPlan = await ReadPaidPlan(conn, null, payments.PlanSlug, payments.PeriodMonths, ct);
        if (paidPlan is null)
        {
            // The configured plan is not an active paid plan. Refusing beats charging for a tier
            // that grants nothing.
            logger.LogError("Payments:PlanSlug '{Plan}' is not an active paid plan.", payments.PlanSlug);
            return Results.Problem(
                "Online payment is not available yet. Nothing has been charged.",
                statusCode: StatusCodes.Status503ServiceUnavailable);
        }

        // A draft or rejected listing has no public page, so there is nothing for a badge to appear
        // on. Taking the money first and leaving the owner to wonder where it went is worse than
        // asking them to get the listing live.
        if (state.Status is not ("active" or "pending_review" or "suspended"))
        {
            return Results.Problem(
                "Submit this listing and get it published first. Nothing has been charged.",
                statusCode: StatusCodes.Status409Conflict);
        }

        if (string.IsNullOrWhiteSpace(state.OwnerEmail))
        {
            /* PayU requires an email on every request and sends its own receipt to it. Plenty of
               owners signed in by phone and never gave one, so this is a normal case rather than an
               error -- and inventing a placeholder address to satisfy the gateway would put a
               fictional customer on a real payment record. Asking for one is the honest answer. */
            return Results.Problem(
                "Add an email address to your profile first, so we can send you the payment receipt. "
                + "Nothing has been charged.",
                statusCode: StatusCodes.Status409Conflict);
        }

        PaymentOrder order;
        try
        {
            order = gateway.CreateOrder(
                paidPlan.PricePaise,
                "INR",
                // The receipt ties a row in PayU's dashboard back to a listing. No personal data in
                // it: that dashboard is a third party.
                $"listing-{id}-{DateTimeOffset.UtcNow:yyyyMMddHHmmss}",
                // What the customer is buying, shown on PayU's own page. Part of the hash, so it
                // must be the same string here and in the verification.
                paidPlan.Name,
                new PaymentCustomer(state.OwnerName, state.OwnerEmail!, state.OwnerPhone));
        }
        catch (InvalidOperationException ex)
        {
            // Never the provider's message to the customer: it can carry account detail. The log
            // keeps it, and the log never carries the salt.
            logger.LogError(ex, "Could not prepare a payment for listing {ListingId}.", id);
            return Results.Problem(
                "We could not start the payment. Nothing has been charged. Please try again.",
                statusCode: StatusCodes.Status502BadGateway);
        }

        /* The attempt is recorded before the browser leaves for PayU, and that ordering is the whole
           reason the result can be trusted later: a transaction id PayU reports back is one this
           database opened, for a known listing, for a known amount. A result for anything else is
           refused as an unknown order. */
        await Subscriptions.CreateAttemptAsync(
            conn, id, PaymentSettings.ProviderName, order.Id, order.AmountPaise, order.Currency, ct);

        return Results.Ok(new OrderDto(
            order.Id, order.AmountPaise, order.Currency, order.CheckoutUrl, order.Fields,
            paidPlan.Name, state.BusinessName));
    }

    /// <param name="OwnerName">
    /// The signed-in owner's name, which PayU requires as <c>firstname</c> and which is part of the
    /// request hash. Falls back to the business name when the profile has none, so the checkout still
    /// shows the customer something they recognise.
    /// </param>
    /// <param name="OwnerEmail">
    /// Null when the owner never gave one. PayU requires an email, so the paying route refuses rather
    /// than inventing an address — see CreateOrder.
    /// </param>
    private sealed record EntitlementState(
        string PlanSlug,
        string PlanName,
        bool Verified,
        DateTimeOffset? PaidUntil,
        string SubscribedPlanSlug,
        string Status,
        string BusinessName,
        string OwnerName,
        string? OwnerEmail,
        string? OwnerPhone);

    /// <summary>
    /// What this listing is entitled to right now, or null when it is not this owner's listing.
    /// Straight from <c>listing_entitlements</c>, so this screen and the allowance the API actually
    /// enforces can never disagree.
    /// </summary>
    private static async Task<EntitlementState?> ReadEntitlement(
        SqlConnection conn, SqlTransaction? tx, long userId, long listingId, CancellationToken ct)
    {
        await using var command = new SqlCommand(
            @"SELECT e.effective_plan_slug, e.effective_plan_name, e.is_verified, e.paid_until,
                     e.subscribed_plan_slug, li.status, b.name, u.name, u.email, u.phone
              FROM dbo.listings li
              JOIN dbo.businesses b ON b.id = li.business_id
              JOIN dbo.business_members bm ON bm.business_id = li.business_id AND bm.user_id = @user
              JOIN dbo.users u ON u.id = bm.user_id
              JOIN dbo.listing_entitlements e ON e.listing_id = li.id
              WHERE li.id = @listing AND li.status <> 'archived'", conn, tx);
        command.Parameters.AddWithValue("user", userId);
        command.Parameters.AddWithValue("listing", listingId);

        await using var reader = await command.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct))
        {
            return null;
        }

        var businessName = reader.GetString(6);
        var ownerName = await reader.IsDBNullAsync(7, ct) ? null : reader.GetString(7);

        return new EntitlementState(
            reader.GetString(0),
            reader.GetString(1),
            reader.GetBoolean(2),
            await reader.IsDBNullAsync(3, ct) ? null : reader.GetDateTimeOffset(3),
            reader.GetString(4),
            reader.GetString(5),
            businessName,
            string.IsNullOrWhiteSpace(ownerName) ? businessName : ownerName,
            await reader.IsDBNullAsync(8, ct) ? null : reader.GetString(8),
            await reader.IsDBNullAsync(9, ct) ? null : reader.GetString(9));
    }

    /// <summary>
    /// The paid plan as the database has it. Null when the configured slug is not an active plan that
    /// grants verification, which is a misconfiguration and not something to charge for.
    /// </summary>
    private static async Task<PaidPlanDto?> ReadPaidPlan(
        SqlConnection conn, SqlTransaction? tx, string planSlug, int periodMonths, CancellationToken ct)
    {
        await using var command = new SqlCommand(
            @"SELECT slug, name, price_paise, photo_limit, video_limit
              FROM dbo.plans
              WHERE slug = @slug AND is_active = 1 AND grants_verified_badge = 1 AND price_paise > 0", conn, tx);
        command.Parameters.AddWithValue("slug", planSlug);

        await using var reader = await command.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct))
        {
            return null;
        }

        return new PaidPlanDto(
            reader.GetString(0),
            reader.GetString(1),
            reader.GetInt64(2),
            reader.GetInt32(3),
            reader.GetInt32(4),
            /* Links stopped being an allowance in S0029: every plan may add as many as it likes,
               and what a verifying plan buys is the right to name them. Both are true for any plan
               that reaches this method, which already filters on grants_verified_badge — the first
               only so that a website deployed before S0029 still renders something true. */
            LinkLimit: 5,
            CanNameLinks: true,
            PeriodMonths: periodMonths);
    }
}
