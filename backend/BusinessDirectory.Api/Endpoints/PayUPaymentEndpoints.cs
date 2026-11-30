using BusinessDirectory.Api.Data;
using BusinessDirectory.Api.Payments;

namespace BusinessDirectory.Api.Endpoints;

/// <summary>
/// Where a PayU payment comes back to: the browser's return at
/// <c>/api/v1/payments/payu/callback</c>, and PayU's server-to-server callback at
/// <c>/api/v1/webhooks/payu</c>.
///
/// <para>
/// <b>Both routes are open to the internet, so both trust nothing.</b> Each one does the same three
/// things in the same order, and the order is the design:
/// </para>
/// <list type="number">
///   <item><b>Check the response hash.</b> PayU signs the result with the merchant salt. An unsigned
///   or wrongly signed message is refused before anything looks at its status, and before the
///   database is touched at all.</item>
///   <item><b>Check the merchant key.</b> A message signed for a different merchant is not a message
///   about us.</item>
///   <item><b>Ask PayU directly.</b> A valid hash proves PayU composed the message; it does not prove
///   the money settled, and a customer can replay an old success. So
///   <see cref="IPaymentGateway.VerifyPaymentAsync"/> is called server to server and <i>its</i>
///   answer is the one acted on. <b>Nothing is ever granted because a browser arrived at a success
///   URL.</b></item>
/// </list>
///
/// <para>
/// The amount is then checked against the order that was opened, inside
/// <see cref="Subscriptions.RecordVerifiedPaymentAsync"/>, so a part payment cannot buy a full year.
/// A repeated message — a refreshed return page, a redelivered callback, a double-clicked button —
/// finds the work already done and grants nothing a second time.
/// </para>
///
/// <para>
/// <b>Why the browser lands on the API and not on the website.</b> PayU posts the result to whatever
/// <c>surl</c>/<c>furl</c> the request named. Verification needs the salt, and the salt is here, not
/// in a website. So the result lands here, is settled here, and the browser is then redirected to the
/// website with nothing but a word saying how it went — a word the website only displays, never acts
/// on.
/// </para>
/// </summary>
public static class PayUPaymentEndpoints
{
    private const string Provider = PaymentSettings.ProviderName;

    public static IEndpointRouteBuilder MapPayUPaymentEndpoints(this IEndpointRouteBuilder app)
    {
        /* No authorization on either. The hash is the authentication, and there is no token PayU
           could hold. The browser's return cannot carry the owner's session either: it is a
           cross-site POST, so the session cookie is not sent -- which is why the listing is found
           from the transaction id rather than from whoever is logged in. */
        app.MapMethods("/api/v1/payments/payu/callback", ["POST", "GET"], BrowserReturn);
        app.MapPost("/api/v1/webhooks/payu", ServerCallback);
        return app;
    }

    /// <summary>
    /// The owner's own browser, back from PayU. Settles the payment, then redirects to the website.
    /// </summary>
    private static async Task<IResult> BrowserReturn(
        HttpRequest request,
        SqlDatabase db,
        PaymentSettings settings,
        IPaymentGateway gateway,
        Notifications.Notifier notifier,
        ILogger<Program> logger,
        CancellationToken ct)
    {
        var outcome = await Settle(request, db, settings, gateway, notifier, logger, ct);

        /* The owner sees their own subscription screen with a word about what happened. When the
           transaction could not be tied to a listing there is nothing to open, so the listings page
           is the honest destination. */
        /* A refused message and a failed payment look the same to the owner on purpose: the
           difference is only meaningful to an attacker probing what the endpoint accepts. */
        var status = outcome.Status == "refused" ? "failed" : outcome.Status;

        var website = (settings.ReturnBaseUrl ?? "").TrimEnd('/');
        var path = outcome.ListingId is long listing
            ? $"/account/listings/{listing}/subscription"
            : "/account/listings";

        if (string.IsNullOrWhiteSpace(website))
        {
            /* Nowhere to send them. Still a plain answer rather than a redirect to nothing, and the
               payment has already been settled above either way. */
            logger.LogError("Payments:ReturnBaseUrl is not configured, so a paying owner could not be redirected.");
            return Results.Ok(new { status });
        }

        return Results.Redirect($"{website}{path}?payment={status}");
    }

    /// <summary>
    /// PayU's server-to-server callback: the path that does not need anybody's browser.
    ///
    /// <para>
    /// This exists because the browser is not a reliable messenger. A customer who pays and then
    /// closes the tab, loses signal, or is bounced by a bank's authentication page never returns, and
    /// without this their money would be taken and their listing would stay Free.
    /// </para>
    ///
    /// <para>
    /// Anything understood, already done, or deliberately ignored answers <b>200</b>: a non-2xx asks
    /// PayU to deliver again, and asking to be retried over a message we will never act on is how a
    /// callback endpoint ends up processing the same delivery for days. The one exception is an
    /// unconfigured salt, which <i>should</i> be retried — the message is real and the fix is
    /// configuration.
    /// </para>
    /// </summary>
    private static async Task<IResult> ServerCallback(
        HttpRequest request,
        SqlDatabase db,
        PaymentSettings settings,
        IPaymentGateway gateway,
        Notifications.Notifier notifier,
        ILogger<Program> logger,
        CancellationToken ct)
    {
        if (!settings.WebhooksConfigured)
        {
            logger.LogWarning("A PayU callback arrived but Payments:MerchantSalt is not configured.");
            return Results.Problem("Payments are not configured.", statusCode: StatusCodes.Status503ServiceUnavailable);
        }

        var outcome = await Settle(request, db, settings, gateway, notifier, logger, ct);

        return outcome.Status switch
        {
            /* Not a message from PayU. 400 rather than 200: a redelivery of the same bytes would be
               refused the same way, so there is nothing to retry, and answering "ok" to something
               unauthenticated would record it as handled. */
            "refused" => Results.Problem(
                "Hash verification failed.", statusCode: StatusCodes.Status400BadRequest),

            /* Real message, unusable deployment. This one *should* be retried: the fix is
               configuration, not the message. */
            "unavailable" => Results.Problem(
                "Payments are not configured.", statusCode: StatusCodes.Status503ServiceUnavailable),

            _ => Results.Ok(new { status = outcome.Status }),
        };
    }

    private sealed record Outcome(string Status, long? ListingId = null);

    /// <summary>
    /// The whole rule, shared by both routes so that the browser's return and the server callback can
    /// never disagree about what a payment means. One of them arriving first is the normal case.
    /// </summary>
    private static async Task<Outcome> Settle(
        HttpRequest request,
        SqlDatabase db,
        PaymentSettings settings,
        IPaymentGateway gateway,
        Notifications.Notifier notifier,
        ILogger<Program> logger,
        CancellationToken ct)
    {
        if (!settings.IsConfigured)
        {
            logger.LogWarning("A PayU result arrived while payments are not configured. Nothing was recorded.");
            return new Outcome("unavailable");
        }

        var fields = await ReadFields(request, ct);

        if (!PayUHash.IsValidResponse(fields, settings.MerchantSalt))
        {
            /* Not logged with the fields or the hash: an unverified message is attacker-controlled
               and does not belong in a log that someone will later read as a record of real events. */
            logger.LogWarning("A PayU result failed hash verification and was refused.");
            return new Outcome("refused");
        }

        if (!string.Equals(fields.Key, settings.MerchantKey, StringComparison.Ordinal))
        {
            logger.LogWarning("A PayU result carried a different merchant key and was refused.");
            return new Outcome("refused");
        }

        var txnid = fields.TxnId;
        if (string.IsNullOrWhiteSpace(txnid))
        {
            logger.LogWarning("A PayU result carried no transaction id and was refused.");
            return new Outcome("refused");
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        var listingId = await Subscriptions.FindListingForOrderAsync(conn, Provider, txnid, ct);

        /* A redelivery, answered without asking PayU anything.
           PayU resends its callback whenever it does not get a 2xx, so this is an everyday case.
           `mihpayid` is PayU's own payment id and arrives in the message itself, which is what
           makes the check possible before verification rather than after: a repeat costs one
           indexed read instead of a round trip to PayU. The unique index on
           (provider, webhook_event_id) is what actually guarantees idempotency -- this is the cheap
           path, not the guarantee, and RecordVerifiedPaymentAsync still refuses a second grant if
           two deliveries race past this point together. */
        if (!string.IsNullOrWhiteSpace(fields.MihpayId)
            && await Subscriptions.WebhookEventAlreadySeenAsync(conn, Provider, fields.MihpayId, ct))
        {
            return new Outcome("already_applied", listingId);
        }

        /* The hash only proves who wrote the message. This is the question that decides the
           payment, and it is asked of PayU's own servers every time -- including when the message
           in hand already says "success". */
        PaymentVerification verification;
        try
        {
            verification = await gateway.VerifyPaymentAsync(txnid, ct);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or InvalidOperationException)
        {
            /* Could not ask. That is not "the payment failed": saying so would strand a customer who
               really paid, and the attempt is left open so the next message settles it. */
            logger.LogError(ex, "Could not verify PayU transaction {TxnId}. The attempt is left open.", txnid);
            return new Outcome("pending", listingId);
        }

        switch (verification.State)
        {
            case PaymentState.Failed:
                await Subscriptions.MarkAttemptFailedAsync(conn, Provider, txnid, verification.ProviderPaymentId, ct);
                logger.LogInformation("PayU reported transaction {TxnId} as not paid.", txnid);
                return new Outcome("failed", listingId);

            case PaymentState.Pending:
                /* Left as an open attempt on purpose: it may still succeed, and the server-to-server
                   callback will arrive when it does. */
                logger.LogInformation("PayU reported transaction {TxnId} as still in progress.", txnid);
                return new Outcome("pending", listingId);

            case PaymentState.Unknown:
                logger.LogWarning(
                    "PayU has no record of transaction {TxnId}, which this database opened an attempt for.", txnid);
                return new Outcome("failed", listingId);
        }

        var result = await Subscriptions.RecordVerifiedPaymentAsync(
            conn,
            Provider,
            txnid,
            verification.ProviderPaymentId ?? fields.MihpayId ?? txnid,
            settings.PeriodMonths,
            ct,
            paidAmountPaise: verification.AmountPaise,
            /* PayU's own payment id is the idempotency key for the server-to-server path: a
               redelivery carries the same one, and the unique index on it is what makes a repeat
               harmless rather than a second year. */
            webhookEventId: verification.ProviderPaymentId);

        switch (result.Outcome)
        {
            case Subscriptions.PaymentOutcome.UnknownOrder:
                /* A real payment at PayU for a transaction this database has never heard of. The
                   attempt row is written before the browser leaves, so the only ways here are a
                   result from another environment sharing one PayU account, or a payment made
                   outside this application. Logged loudly, because somebody may have paid and got
                   nothing. */
                logger.LogError(
                    "PayU confirmed a payment for transaction {TxnId}, which this database has no record of.", txnid);
                return new Outcome("unknown_order", listingId);

            case Subscriptions.PaymentOutcome.AmountMismatch:
                logger.LogError(
                    "PayU reported {Paid} paise for transaction {TxnId}, which is not the amount that order was "
                    + "opened for. No subscription was granted.",
                    verification.AmountPaise, txnid);
                return new Outcome("amount_mismatch", result.ListingId ?? listingId);

            case Subscriptions.PaymentOutcome.AlreadyApplied:
                return new Outcome("already_applied", result.ListingId ?? listingId);

            default:
                logger.LogInformation(
                    "Listing {ListingId} is Verified until {ExpiresAt:u} after a payment confirmed with PayU.",
                    result.ListingId, result.ExpiresAt);

                // The receipt, after the period is committed. It never fails the payment.
                await SubscriptionNotifications.SendActivatedAsync(conn, notifier, result, logger, ct);
                return new Outcome("success", result.ListingId ?? listingId);
        }
    }

    /// <summary>
    /// PayU's result fields, exactly as they arrived.
    ///
    /// <para>
    /// Read from the form when there is one and from the query string otherwise, because PayU posts
    /// the result but a merchant's own configuration can send a customer back with a GET. Values are
    /// never trimmed or re-cased: the hash is over the text as sent.
    /// </para>
    /// </summary>
    private static async Task<PayUResponseFields> ReadFields(HttpRequest request, CancellationToken ct)
    {
        string? Field(string name)
        {
            if (request.HasFormContentType && request.Form.TryGetValue(name, out var fromForm))
            {
                return fromForm.ToString();
            }

            return request.Query.TryGetValue(name, out var fromQuery) ? fromQuery.ToString() : null;
        }

        if (request.HasFormContentType)
        {
            // Materialises the form before anything reads it, so Field() can stay synchronous.
            await request.ReadFormAsync(ct);
        }

        return new PayUResponseFields(
            Key: Field("key"),
            TxnId: Field("txnid"),
            Amount: Field("amount"),
            ProductInfo: Field("productinfo"),
            FirstName: Field("firstname"),
            Email: Field("email"),
            Status: Field("status"),
            Hash: Field("hash"),
            AdditionalCharges: Field("additional_charges"),
            MihpayId: Field("mihpayid"),
            ErrorCode: Field("error"),
            ErrorMessage: Field("error_Message"));
    }
}
