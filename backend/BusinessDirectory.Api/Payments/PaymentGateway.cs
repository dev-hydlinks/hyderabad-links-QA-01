using System.Security.Cryptography;
using System.Text.Json;

namespace BusinessDirectory.Api.Payments;

/// <summary>
/// Opening the checkout a payment is taken through, and asking the provider afterwards what actually
/// happened. One interface, so the endpoints never know which provider is in use: the difference is
/// configuration.
/// </summary>
public interface IPaymentGateway
{
    /// <summary>False when no provider is configured. Endpoints answer 503 rather than recording a
    /// payment attempt that no provider has ever heard of.</summary>
    bool IsConfigured { get; }

    /// <summary>The merchant key the checkout form carries. Null when unconfigured. It authorises
    /// nothing on its own: every request needs a hash, and the hash needs the salt.</summary>
    string? CheckoutKey { get; }

    /// <summary>Prepares the checkout for one payment. Throws when unconfigured.</summary>
    PaymentOrder CreateOrder(
        long amountPaise, string currency, string receipt, string productInfo, PaymentCustomer customer);

    /// <summary>
    /// Asks the provider, server to server, what became of a transaction. <b>This is what decides a
    /// payment was real</b> — never the browser's return, and never the status field in a posted-back
    /// form on its own.
    /// </summary>
    Task<PaymentVerification> VerifyPaymentAsync(string transactionId, CancellationToken cancellationToken);
}

/// <summary>Who is paying. PayU requires a name and an email on every request, and both are part of
/// the request hash.</summary>
public sealed record PaymentCustomer(string FirstName, string Email, string? Phone);

/// <param name="Id">
/// The transaction id. It is generated here and is the order id in <c>subscription_payments</c>: with
/// PayU the merchant chooses it, rather than the provider handing one back, and every later message
/// about this payment carries it.
/// </param>
/// <param name="CheckoutUrl">Where the browser posts the form.</param>
/// <param name="Fields">
/// Exactly the form fields to post, hash included. Nothing may be added, removed or re-ordered by
/// the caller: the hash covers these values, so an edited field is a refused payment.
/// </param>
public sealed record PaymentOrder(
    string Id,
    long AmountPaise,
    string Currency,
    string CheckoutUrl,
    IReadOnlyDictionary<string, string> Fields);

/// <summary>What the provider says happened, after being asked directly.</summary>
/// <param name="State">The outcome, reduced to the four cases this application acts on.</param>
/// <param name="AmountPaise">
/// What was actually charged, as the provider reports it. Checked against the order that was opened,
/// so a part payment cannot buy a full year.
/// </param>
/// <param name="ProviderPaymentId">The provider's own id for the payment, for reconciling a dispute
/// or a refund in their dashboard.</param>
public sealed record PaymentVerification(
    PaymentState State,
    long? AmountPaise = null,
    string? ProviderPaymentId = null,
    string? Message = null);

public enum PaymentState
{
    /// <summary>Money was taken. The only state that may grant a period.</summary>
    Success,

    /// <summary>The payment was attempted and did not succeed, or the customer abandoned it.</summary>
    Failed,

    /// <summary>Still in flight — a bank page not yet completed, or a method that settles later.
    /// Nothing is granted and nothing is final; asking again later is the correct response.</summary>
    Pending,

    /// <summary>The provider has no record of this transaction at all.</summary>
    Unknown,
}

/// <summary>
/// PayU's hosted checkout, and its <c>verify_payment</c> server-to-server call.
///
/// <para>
/// <b>This has never taken a real payment.</b> It is written against PayU's documented contract so
/// that it works the moment the key and salt are set, and nothing in this project claims payments
/// work until a real payment has been taken and the subscription it bought has been seen in the
/// database.
/// </para>
///
/// <para>
/// <b>Why there is no "create order" call.</b> PayU's hosted checkout has no server-side order
/// creation step: the merchant chooses the transaction id, signs the request, and the browser posts
/// the signed form to PayU. So <see cref="CreateOrder"/> performs no network call and cannot fail
/// for a network reason — it prepares and signs. The attempt row this project writes alongside it is
/// what makes the transaction id ours and known, and it is written before the browser leaves.
/// </para>
///
/// <para>
/// <b>Where the authority is.</b> The browser's return carries a status field, and that field is
/// attacker-reachable: it arrives through a redirect the customer's own browser performs. A valid
/// response hash proves PayU composed the message, which is necessary and still not sufficient — a
/// genuine PayU message can say <c>pending</c>, and a customer can replay an old successful one. So
/// every path asks <see cref="VerifyPaymentAsync"/> before a period is granted. That call goes
/// server to server, authenticated with the salt, and its answer is the only one acted on.
/// </para>
///
/// <para>
/// No SDK: two signed HTTP forms do not justify a dependency, and <c>AddHttpClient</c> already gives
/// the pooling and timeouts an SDK would bring.
/// </para>
/// </summary>
public sealed class PayUGateway(
    HttpClient client,
    PaymentSettings settings,
    ILogger<PayUGateway> logger) : IPaymentGateway
{
    public bool IsConfigured => settings.IsConfigured;

    public string? CheckoutKey => settings.IsConfigured ? settings.MerchantKey : null;

    public PaymentOrder CreateOrder(
        long amountPaise, string currency, string receipt, string productInfo, PaymentCustomer customer)
    {
        if (!IsConfigured)
        {
            throw new InvalidOperationException(
                "PayU is selected but Payments:MerchantKey, Payments:MerchantSalt and/or "
                + "Payments:CallbackBaseUrl are not configured.");
        }

        if (!string.Equals(currency, "INR", StringComparison.OrdinalIgnoreCase))
        {
            /* PayU India settles in rupees. Refusing is the honest answer: silently sending a
               rupee amount labelled as another currency would charge the wrong number. */
            throw new InvalidOperationException($"PayU takes INR; '{currency}' was asked for.");
        }

        var txnid = NewTransactionId(receipt);
        var amount = PaymentSettings.FormatAmount(amountPaise);
        var callbackBase = settings.CallbackBaseUrl!.TrimEnd('/');

        /* Both return URLs point at this API, not at the website. PayU posts the result to them, and
           the result has to be verified before anybody is told anything -- so it must land somewhere
           that holds the salt. The API then redirects the browser onward to the website. */
        var surl = $"{callbackBase}/api/v1/payments/payu/callback";
        var furl = surl;

        var fields = new Dictionary<string, string>
        {
            ["key"] = settings.MerchantKey!,
            ["txnid"] = txnid,
            ["amount"] = amount,
            ["productinfo"] = productInfo,
            ["firstname"] = customer.FirstName,
            ["email"] = customer.Email,
            ["phone"] = customer.Phone ?? "",
            ["surl"] = surl,
            ["furl"] = furl,
            ["hash"] = PayUHash.ForRequest(
                settings.MerchantKey!, txnid, amount, productInfo,
                customer.FirstName, customer.Email, settings.MerchantSalt!),
        };

        /* The transaction id and the amount, and nothing else. Never the hash -- it is derived from
           the salt, and a log is the wrong place for it -- and never the customer's name, email or
           phone, which are in the fields above and are not log material. */
        logger.LogInformation(
            "PayU checkout prepared. Transaction: {TxnId} | amount: {AmountPaise} paise", txnid, amountPaise);

        return new PaymentOrder(txnid, amountPaise, "INR", settings.CheckoutUrl, fields);
    }

    public async Task<PaymentVerification> VerifyPaymentAsync(string transactionId, CancellationToken ct)
    {
        if (!IsConfigured)
        {
            throw new InvalidOperationException("No payment provider is configured (Payments:Provider).");
        }

        const string command = "verify_payment";

        var form = new Dictionary<string, string>
        {
            ["key"] = settings.MerchantKey!,
            ["command"] = command,
            ["var1"] = transactionId,
            ["hash"] = PayUHash.ForCommand(settings.MerchantKey!, command, transactionId, settings.MerchantSalt!),
        };

        using var response = await client.PostAsync(
            settings.VerificationUrl, new FormUrlEncodedContent(form), ct);

        var body = await ReadShortBody(response, ct);

        if (!response.IsSuccessStatusCode)
        {
            /* Not a verdict. A gateway that did not answer has not said the payment failed, and
               treating "I could not ask" as "it failed" would strand a customer who really paid. */
            logger.LogError(
                "PayU verification for {TxnId} answered HTTP {Status}.", transactionId, (int)response.StatusCode);
            return new PaymentVerification(
                PaymentState.Pending, Message: $"PayU answered HTTP {(int)response.StatusCode}.");
        }

        return Interpret(transactionId, body, logger);
    }

    /// <summary>
    /// PayU's <c>verify_payment</c> answer, reduced to a state this application acts on. Separated
    /// from the HTTP call so the tests can pin the shapes without a network.
    /// </summary>
    public static PaymentVerification Interpret(string transactionId, string body, ILogger logger)
    {
        if (string.IsNullOrWhiteSpace(body))
        {
            return new PaymentVerification(PaymentState.Pending, Message: "PayU returned an empty response.");
        }

        JsonElement root;
        JsonDocument document;
        try
        {
            document = JsonDocument.Parse(body);
            root = document.RootElement;
        }
        catch (JsonException)
        {
            /* PayU answers this endpoint with JSON. Anything else is a gateway or proxy error page,
               which is not a statement about the payment. */
            logger.LogError("PayU verification for {TxnId} was not JSON.", transactionId);
            return new PaymentVerification(PaymentState.Pending, Message: "PayU returned a non-JSON response.");
        }

        using (document)
        {
            if (!root.TryGetProperty("transaction_details", out var details)
                || details.ValueKind != JsonValueKind.Object
                || !details.TryGetProperty(transactionId, out var transaction)
                || transaction.ValueKind != JsonValueKind.Object)
            {
                /* PayU reports an unknown transaction by returning no details for it. That is a
                   real answer: there is no payment, so there is nothing to grant. */
                return new PaymentVerification(PaymentState.Unknown, Message: "PayU has no record of this transaction.");
            }

            var status = Text(transaction, "status");
            var amountPaise = PaymentSettings.ParseAmountToPaise(Text(transaction, "amt"))
                              ?? PaymentSettings.ParseAmountToPaise(Text(transaction, "amount"));
            var paymentId = Text(transaction, "mihpayid");
            var message = Text(transaction, "error_Message") ?? Text(transaction, "error_code");

            /* PayU's vocabulary. "success" is the only one that means money was taken; everything
               in flight is pending, and anything else is a failure. A status this code does not
               recognise is treated as pending rather than as a success, because the cost of the two
               mistakes is not symmetric: a wrong "pending" is asked again, a wrong "success" grants
               a year for nothing. */
            var state = status?.Trim().ToLowerInvariant() switch
            {
                "success" or "captured" => PaymentState.Success,
                "failure" or "failed" or "cancelled" or "canceled" or "usercancelled" => PaymentState.Failed,
                "pending" or "in progress" or "inprogress" or "initiated" or "auth" or "bounced" => PaymentState.Pending,
                null or "" => PaymentState.Pending,
                _ => PaymentState.Pending,
            };

            return new PaymentVerification(state, amountPaise, paymentId, message);
        }
    }

    private static string? Text(JsonElement element, string name) =>
        element.TryGetProperty(name, out var value)
            ? value.ValueKind switch
            {
                JsonValueKind.String => value.GetString(),
                JsonValueKind.Number => value.ToString(),
                _ => null,
            }
            : null;

    /// <summary>
    /// A transaction id PayU will accept: alphanumeric, and short. PayU documents a 25-character
    /// limit, so the readable part is capped and a random tail keeps it unique even if two orders are
    /// opened for one listing in the same second.
    /// </summary>
    private static string NewTransactionId(string receipt)
    {
        var readable = new string(receipt.Where(char.IsLetterOrDigit).ToArray());
        if (readable.Length > 18)
        {
            readable = readable[..18];
        }

        /* Random rather than a counter: a predictable transaction id is one somebody can ask PayU
           about, and uniqueness here must not depend on a database round trip. */
        const string alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
        var tail = RandomNumberGenerator.GetString(alphabet, 7);

        return $"{readable}{tail}";
    }

    private static async Task<string> ReadShortBody(HttpResponseMessage response, CancellationToken ct)
    {
        try
        {
            var body = await response.Content.ReadAsStringAsync(ct);
            return body.Length > 2000 ? body[..2000] : body;
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
        {
            return string.Empty;
        }
    }
}

/// <summary>
/// What is registered when no provider is configured. Reporting "not configured" is the point: the
/// endpoints check it and answer 503, so nothing records an order that does not exist, and nobody is
/// ever shown a checkout that cannot be verified.
/// </summary>
public sealed class UnconfiguredPaymentGateway : IPaymentGateway
{
    public bool IsConfigured => false;

    public string? CheckoutKey => null;

    public PaymentOrder CreateOrder(
        long amountPaise, string currency, string receipt, string productInfo, PaymentCustomer customer) =>
        throw new InvalidOperationException("No payment provider is configured (Payments:Provider).");

    public Task<PaymentVerification> VerifyPaymentAsync(string transactionId, CancellationToken cancellationToken) =>
        throw new InvalidOperationException("No payment provider is configured (Payments:Provider).");
}
