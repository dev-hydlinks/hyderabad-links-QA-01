
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using BusinessDirectory.Api.Data;
using BusinessDirectory.Api.Notifications;
using BusinessDirectory.Api.Payments;

namespace BusinessDirectory.Api.Endpoints;

public static class CashfreePaymentEndpoints
{
    private const string Provider = PaymentSettings.ProviderName;

    public static IEndpointRouteBuilder MapCashfreePaymentEndpoints(
        this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/v1/payments/cashfree/return", BrowserReturn);
        app.MapPost("/api/v1/webhooks/cashfree", ServerWebhook);

        return app;
    }

    private sealed record Outcome(string Status, long? ListingId = null);

    private static async Task<IResult> BrowserReturn(
        HttpRequest request,
        SqlDatabase db,
        PaymentSettings settings,
        IPaymentGateway gateway,
        Notifier notifier,
        ILogger<Program> logger,
        CancellationToken ct)
    {
        var orderId = request.Query["order_id"].ToString();

        var outcome = await Settle(
            orderId, db, settings, gateway, notifier, logger, ct);

        var website = (settings.ReturnBaseUrl ?? "").TrimEnd('/');
        var path = outcome.ListingId is long listingId
            ? $"/account/listings/{listingId}/subscription"
            : "/account/listings";

        if (string.IsNullOrWhiteSpace(website))
        {
            return Results.Ok(new { status = outcome.Status });
        }

        return Results.Redirect(
            $"{website}{path}?payment={Uri.EscapeDataString(outcome.Status)}");
    }

    private static async Task<IResult> ServerWebhook(
        HttpRequest request,
        SqlDatabase db,
        PaymentSettings settings,
        IPaymentGateway gateway,
        Notifier notifier,
        ILogger<Program> logger,
        CancellationToken ct)
    {
        if (!settings.IsConfigured || string.IsNullOrWhiteSpace(settings.ClientSecret))
        {
            return Results.Problem(
                "Payments are not configured.",
                statusCode: StatusCodes.Status503ServiceUnavailable);
        }

        using var reader = new StreamReader(request.Body, Encoding.UTF8);
        var rawBody = await reader.ReadToEndAsync(ct);

        var timestamp = request.Headers["x-webhook-timestamp"].ToString();
        var signature = request.Headers["x-webhook-signature"].ToString();

        if (!VerifyWebhookSignature(
                timestamp, signature, rawBody, settings.ClientSecret))
        {
            logger.LogWarning("Cashfree webhook signature verification failed.");

            return Results.Problem(
                "Invalid webhook signature.",
                statusCode: StatusCodes.Status400BadRequest);
        }

        string? orderId;

        try
        {
            using var document = JsonDocument.Parse(rawBody);

            orderId = document.RootElement
                .GetProperty("data")
                .GetProperty("order")
                .GetProperty("order_id")
                .GetString();
        }
        catch (Exception ex) when (
            ex is JsonException or InvalidOperationException or KeyNotFoundException)
        {
            logger.LogWarning("Cashfree webhook contained an invalid payload.");

            return Results.BadRequest();
        }

        if (string.IsNullOrWhiteSpace(orderId))
        {
            return Results.BadRequest();
        }

        var outcome = await Settle(
            orderId, db, settings, gateway, notifier, logger, ct);

        return outcome.Status switch
        {
            "unavailable" => Results.Problem(
                "Payments are not configured.",
                statusCode: StatusCodes.Status503ServiceUnavailable),

            "pending" => Results.Problem(
                "Payment verification is pending.",
                statusCode: StatusCodes.Status503ServiceUnavailable),

            _ => Results.Ok(new { status = outcome.Status })
        };
    }

    private static bool VerifyWebhookSignature(
        string timestamp,
        string signature,
        string rawBody,
        string secret)
    {
        if (string.IsNullOrWhiteSpace(timestamp)
            || string.IsNullOrWhiteSpace(signature))
        {
            return false;
        }

        var message = timestamp + rawBody;
        var key = Encoding.UTF8.GetBytes(secret);
        var data = Encoding.UTF8.GetBytes(message);

        using var hmac = new HMACSHA256(key);
        var expected = Convert.ToBase64String(hmac.ComputeHash(data));

        var expectedBytes = Encoding.UTF8.GetBytes(expected);
        var actualBytes = Encoding.UTF8.GetBytes(signature);

        return expectedBytes.Length == actualBytes.Length
            && CryptographicOperations.FixedTimeEquals(
                expectedBytes, actualBytes);
    }

    private static async Task<Outcome> Settle(
        string orderId,
        SqlDatabase db,
        PaymentSettings settings,
        IPaymentGateway gateway,
        Notifier notifier,
        ILogger<Program> logger,
        CancellationToken ct)
    {
        if (!settings.IsConfigured)
        {
            return new Outcome("unavailable");
        }

        if (string.IsNullOrWhiteSpace(orderId))
        {
            return new Outcome("failed");
        }

        await using var conn = await db.OpenConnectionAsync(ct);

        var listingId = await Subscriptions.FindListingForOrderAsync(
            conn, Provider, orderId, ct);

        PaymentVerification verification;

        try
        {
            verification = await gateway.VerifyPaymentAsync(orderId, ct);
        }
        catch (Exception ex) when (
            ex is HttpRequestException
                or TaskCanceledException
                or InvalidOperationException)
        {
            logger.LogError(
                ex,
                "Could not verify Cashfree order {OrderId}.",
                orderId);

            return new Outcome("pending", listingId);
        }

        switch (verification.State)
        {
            case PaymentState.Failed:
                await Subscriptions.MarkAttemptFailedAsync(
                    conn,
                    Provider,
                    orderId,
                    verification.ProviderPaymentId,
                    ct);

                return new Outcome("failed", listingId);

            case PaymentState.Pending:
                return new Outcome("pending", listingId);

            case PaymentState.Unknown:
                logger.LogWarning(
                    "Cashfree has no confirmed payment for order {OrderId}.",
                    orderId);

                return new Outcome("pending", listingId);
        }

        if (verification.AmountPaise is null
            || verification.AmountPaise <= 0
            || string.IsNullOrWhiteSpace(verification.ProviderPaymentId))
        {
            logger.LogError(
                "Cashfree verification returned incomplete payment details for {OrderId}.",
                orderId);

            return new Outcome("pending", listingId);
        }

        /* Cashfree's own payment id is the event id. The browser return and the webhook both reach
           this point for the same payment, so the cheap read below turns the second arrival into
           "already_applied" without locking anything; the unique index on
           (provider, webhook_event_id) is what actually guarantees it, and the attempt row's own
           lock inside RecordVerifiedPaymentAsync settles the two that arrive at the same moment. */
        var paymentEventId = verification.ProviderPaymentId;

        if (await Subscriptions.WebhookEventAlreadySeenAsync(
                conn, Provider, paymentEventId, ct))
        {
            logger.LogInformation(
                "Cashfree payment event {PaymentEventId} was already processed.",
                paymentEventId);

            return new Outcome("already_applied", listingId);
        }

        var result = await Subscriptions.RecordVerifiedPaymentAsync(
            conn, Provider, orderId, paymentEventId,
            settings.PeriodMonths, ct,
            paidAmountPaise: verification.AmountPaise,
            webhookEventId: paymentEventId);

        switch (result.Outcome)
        {
            case Subscriptions.PaymentOutcome.UnknownOrder:
                logger.LogError(
                    "Cashfree confirmed order {OrderId}, but no matching database order exists.",
                    orderId);

                return new Outcome("unknown_order", listingId);

            case Subscriptions.PaymentOutcome.AmountMismatch:
                logger.LogError(
                    "Cashfree amount mismatch for order {OrderId}. No subscription was granted.",
                    orderId);

                return new Outcome(
                    "amount_mismatch",
                    result.ListingId ?? listingId);

            case Subscriptions.PaymentOutcome.AlreadyApplied:
                return new Outcome(
                    "already_applied",
                    result.ListingId ?? listingId);

            default:
                logger.LogInformation(
                    "Listing {ListingId} activated after Cashfree payment.",
                    result.ListingId);

                await SubscriptionNotifications.SendActivatedAsync(
                    conn, notifier, result, logger, ct);

                return new Outcome(
                    "success",
                    result.ListingId ?? listingId);
        }
    }
}
