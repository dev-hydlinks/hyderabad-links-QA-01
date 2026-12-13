
using BusinessDirectory.Api.Data;
using BusinessDirectory.Api.Listings;
using BusinessDirectory.Api.Payments;
using Microsoft.Data.SqlClient;
using System.Net.Http;
using System.Security.Claims;

namespace BusinessDirectory.Api.Endpoints;

/// <summary>
/// Buying and renewing the Verified plan.
/// </summary>
public static class OwnerSubscriptionEndpoints
{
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
        int LinkLimit,
        bool CanNameLinks,
        int PeriodMonths,
        /// <summary>Added in S0041, so the plan screen can quote these without hard-coding them.</summary>
        int LogoLimit = 0,
        int AwardLimit = 0,
        int FaqLimit = 0,
        int ContentSectionLimit = 0,
        int LanguageLimit = 0);

    public sealed record OrderDto(
        string OrderId,
        long AmountPaise,
        string Currency,
        string PaymentSessionId,
        string PlanName,
        string BusinessName,
        /* Which Cashfree environment this session belongs to, for the browser SDK's `load({ mode })`.
           It is sent rather than configured in the website because a payment session is only valid
           on the host that created it: the API decides the environment from Payments:Environment, so
           a website that chose for itself could open production checkout against a sandbox session
           -- which fails with nothing to say why. One setting, one answer, read off the session. */
        string Mode);

    public sealed record SubscriptionSummaryDto(
        long ListingId,
        string ListingName,
        string ListingStatus,
        string PlanSlug,
        string PlanName,
        bool Verified,
        DateTimeOffset? PaidUntil,
        string SubscribedPlanSlug);

    /// <summary>
    /// One payment this owner's listings have been through, newest first.
    /// </summary>
    /// <remarks>
    /// Read straight from <c>dbo.subscription_payments</c>, joined to the owner's listings through
    /// <c>business_members</c>, so an owner sees their own and nobody else's. <b>Every status is
    /// listed, not only the successful ones</b>: an owner who tried to pay and was refused needs to
    /// see that attempt more than they need to see the ones that worked -- hiding it is how
    /// somebody ends up paying twice.
    ///
    /// Nothing identifying the instrument is here, and there is nothing to leak: the table holds no
    /// card, UPI or bank detail. <c>ProviderPaymentId</c> is the gateway's own reference, which is
    /// what a support conversation needs to quote.
    /// </remarks>
    public sealed record PaymentDto(
        long Id,
        long ListingId,
        string ListingName,
        long AmountPaise,
        string Currency,
        string Status,
        string Provider,
        string? ProviderPaymentId,
        DateTimeOffset? PaidAt,
        DateTimeOffset CreatedAt);

    public sealed record SubscriptionsDto(
        List<SubscriptionSummaryDto> Items,
        PaidPlanDto? PaidPlan,
        bool PaymentsAvailable,
        /// <summary>The last few payments across all of this owner's listings, newest first.</summary>
        List<PaymentDto> RecentPayments);

    public static RouteGroupBuilder MapOwnerSubscriptionEndpoints(
        this RouteGroupBuilder listings)
    {
        var group = listings
            .MapGroup("/{id:long}/subscription")
            .RefuseStagedListings();

        group.MapGet("", Get);
        group.MapPost("/order", CreateOrder);

        return listings;
    }

    public static RouteGroupBuilder MapOwnerSubscriptionOverview(
        this RouteGroupBuilder me)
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
            return Results.Unauthorized();

        await using var conn = await db.OpenConnectionAsync(ct);

        var items = new List<SubscriptionSummaryDto>();

        await using (var command = new SqlCommand(
            @"SELECT li.id, li.name, li.status, e.effective_plan_slug,
                     e.effective_plan_name, e.is_verified, e.paid_until,
                     e.subscribed_plan_slug
              FROM dbo.listings li
              JOIN dbo.business_members bm
                ON bm.business_id = li.business_id AND bm.user_id = @user
              JOIN dbo.listing_entitlements e ON e.listing_id = li.id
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
                    await reader.IsDBNullAsync(6, ct)
                        ? null
                        : reader.GetDateTimeOffset(6),
                    reader.GetString(7)));
            }
        }

        /* The payment history, in the same round of work. Capped at twenty: this is "recent
           transactions" on a dashboard, not an accounting export, and an owner may hold at most
           five listings. `created_at` orders it rather than `paid_at`, because an attempt that was
           never paid has no `paid_at` and is exactly the row somebody is looking for.

           Staged copies cannot appear: nothing is ever bought for one -- the subscription routes
           refuse a staged listing outright -- and the join is on the listing the payment names. */
        var recentPayments = new List<PaymentDto>();

        await using (var command = new SqlCommand(
            @"SELECT TOP (20) sp.id, sp.listing_id, li.name, sp.amount_paise, sp.currency,
                     sp.status, sp.provider, sp.provider_payment_id, sp.paid_at, sp.created_at
              FROM dbo.subscription_payments sp
              JOIN dbo.listings li ON li.id = sp.listing_id
              JOIN dbo.business_members bm
                ON bm.business_id = li.business_id AND bm.user_id = @user
              ORDER BY sp.created_at DESC", conn))
        {
            command.Parameters.AddWithValue("user", userId);

            await using var reader = await command.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
            {
                recentPayments.Add(new PaymentDto(
                    reader.GetInt64(0),
                    reader.GetInt64(1),
                    reader.GetString(2),
                    reader.GetInt64(3),
                    reader.GetString(4),
                    reader.GetString(5),
                    reader.GetString(6),
                    await reader.IsDBNullAsync(7, ct) ? null : reader.GetString(7),
                    await reader.IsDBNullAsync(8, ct) ? null : reader.GetDateTimeOffset(8),
                    reader.GetDateTimeOffset(9)));
            }
        }

        var paidPlan = await ReadPaidPlan(
            conn, null, payments.PlanSlug, payments.PeriodMonths, ct);

        return Results.Ok(new SubscriptionsDto(
            items, paidPlan, gateway.IsConfigured, recentPayments));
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
            return Results.Unauthorized();

        await using var conn = await db.OpenConnectionAsync(ct);

        var state = await ReadEntitlement(conn, null, userId, id, ct);

        if (state is null)
            return Results.NotFound();

        var paidPlan = await ReadPaidPlan(
            conn, null, payments.PlanSlug, payments.PeriodMonths, ct);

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
            return Results.Unauthorized();

        if (!gateway.IsConfigured)
        {
            return Results.Problem(
                "Online payment is not available yet. Nothing has been charged.",
                statusCode: StatusCodes.Status503ServiceUnavailable);
        }

        await using var conn = await db.OpenConnectionAsync(ct);

        var state = await ReadEntitlement(conn, null, userId, id, ct);

        if (state is null)
            return Results.NotFound();

        var paidPlan = await ReadPaidPlan(
            conn, null, payments.PlanSlug, payments.PeriodMonths, ct);

        if (paidPlan is null)
        {
            logger.LogError(
                "Payments:PlanSlug '{Plan}' is not an active paid plan.",
                payments.PlanSlug);

            return Results.Problem(
                "Online payment is not available yet. Nothing has been charged.",
                statusCode: StatusCodes.Status503ServiceUnavailable);
        }

        if (state.Status is not ("active" or "pending_review" or "suspended"))
        {
            return Results.Problem(
                "Submit this listing and get it published first. Nothing has been charged.",
                statusCode: StatusCodes.Status409Conflict);
        }

        if (string.IsNullOrWhiteSpace(state.OwnerEmail))
        {
            return Results.Problem(
                "Add an email address to your profile first, so we can send you the payment receipt. Nothing has been charged.",
                statusCode: StatusCodes.Status409Conflict);
        }

        PaymentOrder order;

        try
        {
            order = await gateway.CreateOrderAsync(
                paidPlan.PricePaise,
                "INR",
                $"listing-{id}-{DateTimeOffset.UtcNow:yyyyMMddHHmmss}",
                paidPlan.Name,
                new PaymentCustomer(
                    state.OwnerName,
                    state.OwnerEmail,
                    state.OwnerPhone),
                ct);
        }
        catch (InvalidOperationException ex)
        {
            logger.LogError(
                ex,
                "Could not prepare a Cashfree payment for listing {ListingId}.",
                id);

            return Results.Problem(
                "We could not start the payment. Nothing has been charged. Please try again.",
                statusCode: StatusCodes.Status502BadGateway);
        }
        catch (HttpRequestException ex)
        {
            logger.LogError(
                ex,
                "Cashfree API request failed for listing {ListingId}.",
                id);

            return Results.Problem(
                "We could not start the payment. Nothing has been charged. Please try again.",
                statusCode: StatusCodes.Status502BadGateway);
        }

        await Subscriptions.CreateAttemptAsync(
            conn,
            id,
            PaymentSettings.ProviderName,
            order.Id,
            order.AmountPaise,
            order.Currency,
            ct);

        return Results.Ok(new OrderDto(
            order.Id,
            order.AmountPaise,
            order.Currency,
            order.PaymentSessionId,
            paidPlan.Name,
            state.BusinessName,
            payments.IsLive ? "production" : "sandbox"));
    }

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

    private static async Task<EntitlementState?> ReadEntitlement(
        SqlConnection conn,
        SqlTransaction? tx,
        long userId,
        long listingId,
        CancellationToken ct)
    {
        await using var command = new SqlCommand(
            /* `u.phone_e164`, not `u.phone`. The column has carried that name since S0002 -- the
               name states the format, which is what stops a ten-digit string being written where
               every other query reads a +91 number. This one query said `u.phone` from the day the
               PayU rewrite landed (5eaf34b, 2026-11-30), so SQL Server refused the whole batch with
               "Invalid column name 'phone'" and *both* paying routes answered 500: ReadEntitlement
               is called by the subscription screen and by the route that prepares the checkout, so
               the owner could neither see the price nor start a payment. Observed on the deployed QA
               API on 2026-12-04, four times in seventy-one seconds -- somebody pressing it again.

               Nothing caught it because nothing runs this SQL against a real schema: the .NET
               integration tests run without a database by design, and the payment check that would
               have exercised it SKIPped while no payment had ever been recorded. The check that
               would have caught it the day it was written now exists and covers this query:
               `scripts/check-sql-columns.test.mjs` reads every alias.column reference in the API's
               SQL back against the migrations, without a database. */
            @"SELECT e.effective_plan_slug, e.effective_plan_name,
                     e.is_verified, e.paid_until, e.subscribed_plan_slug,
                     li.status, b.name, u.name, u.email, u.phone_e164
              FROM dbo.listings li
              JOIN dbo.businesses b ON b.id = li.business_id
              JOIN dbo.business_members bm
                ON bm.business_id = li.business_id AND bm.user_id = @user
              JOIN dbo.users u ON u.id = bm.user_id
              JOIN dbo.listing_entitlements e ON e.listing_id = li.id
              WHERE li.id = @listing AND li.status <> 'archived'",
            conn, tx);

        command.Parameters.AddWithValue("user", userId);
        command.Parameters.AddWithValue("listing", listingId);

        await using var reader = await command.ExecuteReaderAsync(ct);

        if (!await reader.ReadAsync(ct))
            return null;

        var businessName = reader.GetString(6);
        var ownerName = await reader.IsDBNullAsync(7, ct)
            ? null
            : reader.GetString(7);

        return new EntitlementState(
            reader.GetString(0),
            reader.GetString(1),
            reader.GetBoolean(2),
            await reader.IsDBNullAsync(3, ct)
                ? null
                : reader.GetDateTimeOffset(3),
            reader.GetString(4),
            reader.GetString(5),
            businessName,
            string.IsNullOrWhiteSpace(ownerName)
                ? businessName
                : ownerName,
            await reader.IsDBNullAsync(8, ct)
                ? null
                : reader.GetString(8),
            await reader.IsDBNullAsync(9, ct)
                ? null
                : reader.GetString(9));
    }

    private static async Task<PaidPlanDto?> ReadPaidPlan(
        SqlConnection conn,
        SqlTransaction? tx,
        string planSlug,
        int periodMonths,
        CancellationToken ct)
    {
        await using var command = new SqlCommand(
            @"SELECT slug, name, price_paise, photo_limit, video_limit,
                     logo_limit, award_limit, faq_limit, content_section_limit, language_limit
              FROM dbo.plans
              WHERE slug = @slug
                AND is_active = 1
                AND grants_verified_badge = 1
                AND price_paise > 0",
            conn, tx);

        command.Parameters.AddWithValue("slug", planSlug);

        await using var reader = await command.ExecuteReaderAsync(ct);

        if (!await reader.ReadAsync(ct))
            return null;

        return new PaidPlanDto(
            reader.GetString(0),
            reader.GetString(1),
            reader.GetInt64(2),
            reader.GetInt32(3),
            reader.GetInt32(4),
            LinkLimit: 5,
            CanNameLinks: true,
            PeriodMonths: periodMonths,
            LogoLimit: reader.GetInt32(5),
            AwardLimit: reader.GetInt32(6),
            FaqLimit: reader.GetInt32(7),
            ContentSectionLimit: reader.GetInt32(8),
            LanguageLimit: reader.GetInt32(9));
    }
}
