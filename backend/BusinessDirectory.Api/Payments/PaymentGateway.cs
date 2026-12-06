using System.Globalization;
using System.Net.Http.Json;
using System.Text.Json;

namespace BusinessDirectory.Api.Payments;

public interface IPaymentGateway
{
    bool IsConfigured { get; }

    Task<PaymentOrder> CreateOrderAsync(
        long amountPaise,
        string currency,
        string receipt,
        string productInfo,
        PaymentCustomer customer,
        CancellationToken cancellationToken);

    Task<PaymentVerification> VerifyPaymentAsync(
        string orderId,
        CancellationToken cancellationToken);
}

public sealed record PaymentCustomer(
    string FirstName,
    string Email,
    string? Phone);

public sealed record PaymentOrder(
    string Id,
    long AmountPaise,
    string Currency,
    string PaymentSessionId);

public sealed record PaymentVerification(
    PaymentState State,
    long? AmountPaise = null,
    string? ProviderPaymentId = null,
    string? Message = null);

public enum PaymentState
{
    Success,
    Failed,
    Pending,
    Unknown
}

public sealed class CashfreeGateway(
    HttpClient client,
    PaymentSettings settings,
    ILogger<CashfreeGateway> logger) : IPaymentGateway
{
    private static readonly JsonSerializerOptions JsonOptions =
        new(JsonSerializerDefaults.Web);

    public bool IsConfigured => settings.IsConfigured;

    public async Task<PaymentOrder> CreateOrderAsync(
        long amountPaise,
        string currency,
        string receipt,
        string productInfo,
        PaymentCustomer customer,
        CancellationToken ct)
    {
        if (!IsConfigured)
            throw new InvalidOperationException(
                "Cashfree is not configured. Check Payments:ClientId and Payments:ClientSecret.");

        if (!string.Equals(currency, "INR", StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("Cashfree checkout currently expects INR.");

        if (amountPaise <= 0)
            throw new InvalidOperationException("Payment amount must be greater than zero.");

        if (string.IsNullOrWhiteSpace(customer.Phone))
            throw new InvalidOperationException(
                "A valid phone number is required for Cashfree checkout.");

        if (string.IsNullOrWhiteSpace(customer.Email))
            throw new InvalidOperationException(
                "A valid email address is required for Cashfree checkout.");

        if (string.IsNullOrWhiteSpace(receipt) || receipt.Length > 45)
            throw new InvalidOperationException(
                "The Cashfree order ID must contain between 1 and 45 characters.");

        var apiUrl = $"{settings.ApiBaseUrl.TrimEnd('/')}/orders";

        var returnUrl =
            $"{settings.CallbackBaseUrl!.TrimEnd('/')}/api/v1/payments/cashfree/return?order_id={{order_id}}";

        var notifyUrl =
            $"{settings.CallbackBaseUrl.TrimEnd('/')}/api/v1/webhooks/cashfree";

        var requestBody = new
        {
            order_id = receipt,
            order_amount = amountPaise / 100m,
            order_currency = "INR",
            customer_details = new
            {
                customer_id = receipt,
                customer_name = string.IsNullOrWhiteSpace(customer.FirstName)
                    ? "HyderabadLinks Customer"
                    : customer.FirstName,
                customer_email = customer.Email,
                customer_phone = customer.Phone
            },
            order_meta = new
            {
                return_url = returnUrl,
                notify_url = notifyUrl
            },
            order_note = productInfo
        };

        using var request = new HttpRequestMessage(HttpMethod.Post, apiUrl)
        {
            Content = JsonContent.Create(requestBody, options: JsonOptions)
        };

        AddAuthenticationHeaders(request);

        using var response = await client.SendAsync(request, ct);
        var body = await response.Content.ReadAsStringAsync(ct);

        if (!response.IsSuccessStatusCode)
        {
            logger.LogError(
                "Cashfree order creation failed. HTTP {Status}.",
                (int)response.StatusCode);

            throw new InvalidOperationException(
                $"Cashfree order creation failed with HTTP {(int)response.StatusCode}.");
        }

        using var document = JsonDocument.Parse(body);
        var root = document.RootElement;

        var paymentSessionId = ReadText(root, "payment_session_id");
        var orderId = ReadText(root, "order_id");

        if (string.IsNullOrWhiteSpace(paymentSessionId)
            || string.IsNullOrWhiteSpace(orderId))
        {
            logger.LogError("Cashfree returned an incomplete order response.");

            throw new InvalidOperationException(
                "Cashfree did not return a valid payment session.");
        }

        logger.LogInformation(
            "Cashfree order created. Order: {OrderId}, amount: {AmountPaise} paise.",
            orderId,
            amountPaise);

        return new PaymentOrder(
            orderId,
            amountPaise,
            "INR",
            paymentSessionId);
    }

    public async Task<PaymentVerification> VerifyPaymentAsync(
        string orderId,
        CancellationToken ct)
    {
        if (!IsConfigured)
            throw new InvalidOperationException(
                "Cashfree is not configured.");

        var apiUrl =
            $"{settings.ApiBaseUrl.TrimEnd('/')}/orders/{Uri.EscapeDataString(orderId)}/payments";

        using var request = new HttpRequestMessage(HttpMethod.Get, apiUrl);

        AddAuthenticationHeaders(request);

        using var response = await client.SendAsync(request, ct);
        var body = await response.Content.ReadAsStringAsync(ct);

        if (!response.IsSuccessStatusCode)
        {
            logger.LogWarning(
                "Cashfree payment verification returned HTTP {Status} for order {OrderId}.",
                (int)response.StatusCode,
                orderId);

            return new PaymentVerification(
                PaymentState.Pending,
                Message: $"Cashfree verification returned HTTP {(int)response.StatusCode}.");
        }

        if (string.IsNullOrWhiteSpace(body))
            return new PaymentVerification(
                PaymentState.Pending,
                Message: "Cashfree returned an empty response.");

        try
        {
            using var document = JsonDocument.Parse(body);
            var root = document.RootElement;

            if (root.ValueKind != JsonValueKind.Array)
                return new PaymentVerification(
                    PaymentState.Pending,
                    Message: "Unexpected Cashfree payment response.");

            PaymentVerification? pending = null;
            PaymentVerification? failed = null;

            foreach (var payment in root.EnumerateArray())
            {
                var status = ReadText(payment, "payment_status")
                    ?.Trim()
                    .ToUpperInvariant();

                var paymentId = ReadText(payment, "cf_payment_id");

                var amount = ReadAmount(payment, "payment_amount");

                if (status == "SUCCESS")
                {
                    return new PaymentVerification(
                        PaymentState.Success,
                        amount,
                        paymentId,
                        ReadText(payment, "payment_message"));
                }

                if (status == "PENDING")
                {
                    pending = new PaymentVerification(
                        PaymentState.Pending,
                        amount,
                        paymentId,
                        ReadText(payment, "payment_message"));
                }
                else if (status is "FAILED" or "USER_DROPPED"
                    or "CANCELLED" or "VOID")
                {
                    failed = new PaymentVerification(
                        PaymentState.Failed,
                        amount,
                        paymentId,
                        ReadText(payment, "payment_message"));
                }
            }

            return pending
                ?? failed
                ?? new PaymentVerification(
                    PaymentState.Pending,
                    Message: "No completed Cashfree payment was found.");
        }
        catch (JsonException)
        {
            logger.LogError(
                "Cashfree returned invalid payment JSON for order {OrderId}.",
                orderId);

            return new PaymentVerification(
                PaymentState.Pending,
                Message: "Invalid Cashfree verification response.");
        }
    }

    private void AddAuthenticationHeaders(HttpRequestMessage request)
    {
        request.Headers.TryAddWithoutValidation(
            "x-client-id", settings.ClientId);

        request.Headers.TryAddWithoutValidation(
            "x-client-secret", settings.ClientSecret);

        request.Headers.TryAddWithoutValidation(
            "x-api-version",
            string.IsNullOrWhiteSpace(settings.ApiVersion)
                ? "2025-01-01"
                : settings.ApiVersion);

        request.Headers.TryAddWithoutValidation("Accept", "application/json");
    }

    private static string? ReadText(JsonElement element, string name)
    {
        if (!element.TryGetProperty(name, out var value))
            return null;

        return value.ValueKind switch
        {
            JsonValueKind.String => value.GetString(),
            JsonValueKind.Number => value.ToString(),
            _ => null
        };
    }

    private static long? ReadAmount(JsonElement element, string name)
    {
        if (!element.TryGetProperty(name, out var value))
            return null;

        decimal amount;

        if (value.ValueKind == JsonValueKind.Number)
        {
            if (!value.TryGetDecimal(out amount))
                return null;
        }
        else if (value.ValueKind == JsonValueKind.String)
        {
            if (!decimal.TryParse(
                value.GetString(),
                NumberStyles.Number,
                CultureInfo.InvariantCulture,
                out amount))
                return null;
        }
        else
        {
            return null;
        }

        return (long)decimal.Round(
            amount * 100m,
            0,
            MidpointRounding.AwayFromZero);
    }
}

public sealed class UnconfiguredPaymentGateway : IPaymentGateway
{
    public bool IsConfigured => false;

    public Task<PaymentOrder> CreateOrderAsync(
        long amountPaise,
        string currency,
        string receipt,
        string productInfo,
        PaymentCustomer customer,
        CancellationToken cancellationToken) =>
        throw new InvalidOperationException(
            "No payment provider is configured (Payments:Provider).");

    public Task<PaymentVerification> VerifyPaymentAsync(
        string orderId,
        CancellationToken cancellationToken) =>
        throw new InvalidOperationException(
            "No payment provider is configured (Payments:Provider).");
}
