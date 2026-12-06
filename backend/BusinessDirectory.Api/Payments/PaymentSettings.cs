
namespace BusinessDirectory.Api.Payments;

/// <summary>
/// Cashfree Payment Gateway configuration.
/// Secrets must come from secure configuration, never committed files.
/// </summary>
public sealed record PaymentSettings(
    string? Provider,
    string? ClientId,
    string? ClientSecret,
    string? Environment,
    string? ApiVersion,
    bool LiveModeApproved,
    string? CallbackBaseUrl,
    string? ReturnBaseUrl,
    string PlanSlug,
    int PeriodMonths)
{
    public const string ProviderName = "cashfree";

    public static PaymentSettings Load(IConfiguration configuration) => new(
        configuration["Payments:Provider"],
        configuration["Payments:ClientId"],
        configuration["Payments:ClientSecret"],
        configuration["Payments:Environment"],
        configuration["Payments:ApiVersion"] ?? "2025-01-01",
        configuration.GetValue("Payments:LiveModeApproved", false),
        configuration["Payments:CallbackBaseUrl"],
        configuration["Payments:ReturnBaseUrl"],
        configuration.GetValue("Payments:PlanSlug", "verified")!,
        configuration.GetValue("Payments:PeriodMonths", 12));

    public bool ProviderSelected =>
        string.Equals(Provider, ProviderName, StringComparison.OrdinalIgnoreCase);

    public bool IsLive =>
        string.Equals(Environment?.Trim(), "production", StringComparison.OrdinalIgnoreCase);

    public bool LiveModeBlocked => IsLive && !LiveModeApproved;

    public string ApiBaseUrl => IsLive
        ? "https://api.cashfree.com/pg"
        : "https://sandbox.cashfree.com/pg";

    public bool IsConfigured =>
        ProviderSelected
        && !string.IsNullOrWhiteSpace(ClientId)
        && !string.IsNullOrWhiteSpace(ClientSecret)
        && !string.IsNullOrWhiteSpace(CallbackBaseUrl)
        && !string.IsNullOrWhiteSpace(ReturnBaseUrl)
        && !LiveModeBlocked;

    public bool WebhooksConfigured =>
        !string.IsNullOrWhiteSpace(ClientSecret);
}
