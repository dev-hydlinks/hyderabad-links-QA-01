using System.Globalization;

namespace BusinessDirectory.Api.Payments;

/// <summary>
/// How the ₹399 Verified plan is paid for. Configured under <c>Payments:</c> only, and with nothing
/// configured there is no provider at all: the subscription endpoints answer 503 rather than
/// pretending a payment could be taken. Nothing here has a production default.
/// </summary>
/// <param name="Provider">
/// <c>payu</c> is the only adapter written. An unset value means payments are off, which is honest.
/// </param>
/// <param name="MerchantKey">
/// PayU's merchant key. It reaches the browser, because it is a field in the checkout form PayU
/// requires — that is what it is for, and on its own it authorises nothing: every request is
/// accepted only with a hash that needs the salt.
/// </param>
/// <param name="MerchantSalt">
/// The salt. It signs the request hash and verifies every response hash, so it is the one thing that
/// decides whether a payment was real. A secret: user-secrets, Key Vault or an app setting, never a
/// file, never logged, never sent to the browser.
/// </param>
/// <param name="Environment">
/// <c>test</c> or <c>live</c>. **PayU does not put the mode in the key**, unlike providers whose keys
/// are prefixed, so there is nothing to infer it from and it has to be stated. Unset means
/// <c>test</c>: the safe direction, because the cost of guessing wrong the other way is a real card
/// charged.
/// </param>
/// <param name="LiveModeApproved">
/// Whether <c>live</c> is allowed. <b>False by default, and that is the point.</b> A live
/// environment takes real money from a real card. Until the owner sets this, <c>live</c> is refused
/// and the subscription endpoints answer 503, which costs a lost sale; the alternative is taking real
/// money through a flow nobody has approved, which costs a refund and a complaint.
///
/// Set <c>Payments:LiveModeApproved=true</c> on the day live payments are approved, not before.
/// </param>
/// <param name="CallbackBaseUrl">
/// The API's own public base URL, e.g. <c>https://hyderabad-links-qa-api-01.azurewebsites.net</c>.
/// PayU posts the result to <c>surl</c>/<c>furl</c> underneath it, so the result arrives at the API
/// and is verified server-side before anything is granted. Required: without it there is nowhere for
/// PayU to send the answer, and a checkout that cannot report back is one that charges a customer and
/// verifies nothing.
/// </param>
/// <param name="ReturnBaseUrl">
/// The website's public base URL, e.g. <c>http://localhost:3000</c>. Where the owner's browser is
/// sent once the API has decided, which is a different thing from where PayU posts.
/// </param>
/// <param name="PlanSlug">
/// Which plan a payment buys. The only paid plan is <c>verified</c> (S0009); the price and the name
/// are read from the <c>plans</c> table at request time, never hardcoded here, so changing the price
/// stays an UPDATE rather than a deploy.
/// </param>
/// <param name="PeriodMonths">
/// How long one payment buys. 12 for the yearly ₹399 plan. Configurable because a change of billing
/// period must not mean editing SQL.
/// </param>
public sealed record PaymentSettings(
    string? Provider,
    string? MerchantKey,
    string? MerchantSalt,
    string? Environment,
    bool LiveModeApproved,
    string? CallbackBaseUrl,
    string? ReturnBaseUrl,
    string PlanSlug,
    int PeriodMonths)
{
    public const string ProviderName = "payu";

    public static PaymentSettings Load(IConfiguration configuration) => new(
        configuration["Payments:Provider"],
        configuration["Payments:MerchantKey"],
        configuration["Payments:MerchantSalt"],
        configuration["Payments:Environment"],
        configuration.GetValue("Payments:LiveModeApproved", false),
        configuration["Payments:CallbackBaseUrl"],
        configuration["Payments:ReturnBaseUrl"],
        configuration.GetValue("Payments:PlanSlug", "verified")!,
        configuration.GetValue("Payments:PeriodMonths", 12));

    /// <summary>Whether <c>payu</c> is the selected provider at all.</summary>
    public bool ProviderSelected =>
        string.Equals(Provider, ProviderName, StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// Whether this deployment is pointed at PayU's live environment. Stated rather than inferred:
    /// see <see cref="Environment"/>. Anything that is not the word "live" is test, so a typo fails
    /// towards test rather than towards charging somebody.
    /// </summary>
    public bool IsLive => string.Equals(Environment?.Trim(), "live", StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// Live, but not approved. Kept separate from <see cref="IsConfigured"/> so the startup warning
    /// can say which of the problems it is, rather than "payments are off".
    /// </summary>
    public bool LiveModeBlocked => IsLive && !LiveModeApproved;

    /// <summary>
    /// Where the checkout form is posted. PayU's two documented hosts; the test host takes test
    /// credentials only, which is why a test run needs test credentials rather than live ones.
    /// </summary>
    public string CheckoutUrl => IsLive
        ? "https://secure.payu.in/_payment"
        : "https://test.payu.in/_payment";

    /// <summary>
    /// PayU's server-to-server verification host (<c>postservice.php?form=2</c>), which is what
    /// <c>verify_payment</c> is asked on. This is the endpoint that decides a payment was real; the
    /// browser's return is only a prompt to come and ask it.
    /// </summary>
    public string VerificationUrl => IsLive
        ? "https://info.payu.in/merchant/postservice.php?form=2"
        : "https://test.payu.in/merchant/postservice.php?form=2";

    /// <summary>
    /// Whether an order can be opened and its result verified.
    ///
    /// Both the key and the salt are required: a key alone opens a checkout that nothing can then
    /// verify, which is the one outcome worth refusing outright — it ends with a customer charged and
    /// no subscription. <see cref="CallbackBaseUrl"/> is required for the same reason: without
    /// somewhere to receive the result, there is no verification either.
    ///
    /// An unapproved live environment is refused here too. The endpoints already answer 503 when this
    /// is false, so the refusal needs no separate path through them: it reaches a customer as "this is
    /// not available yet", which is true, and never as a real charge nobody approved.
    /// </summary>
    public bool IsConfigured =>
        ProviderSelected
        && !string.IsNullOrWhiteSpace(MerchantKey)
        && !string.IsNullOrWhiteSpace(MerchantSalt)
        && !string.IsNullOrWhiteSpace(CallbackBaseUrl)
        && !LiveModeBlocked;

    /// <summary>
    /// Whether PayU's server-to-server callback can be authenticated. With PayU this is the same
    /// salt that signs everything else — there is no separate webhook secret to configure, unlike
    /// providers that sign webhook bodies with their own key — so it is true whenever the salt is
    /// present. Kept as its own member because the endpoints ask a different question of it.
    /// </summary>
    public bool WebhooksConfigured => !string.IsNullOrWhiteSpace(MerchantSalt);

    /// <summary>
    /// The amount as PayU wants it: rupees with two decimals, invariant culture.
    ///
    /// Every other amount in this project is an integer number of paise, which is the only safe way
    /// to hold money. PayU's field is a decimal string, and it is part of the request hash, so the
    /// formatting is load-bearing: "399" and "399.00" are different strings and therefore different
    /// hashes. Invariant culture because a server set to a locale that uses a comma for the decimal
    /// separator would otherwise send "399,00" and every payment would be refused.
    /// </summary>
    public static string FormatAmount(long amountPaise) =>
        (amountPaise / 100m).ToString("0.00", CultureInfo.InvariantCulture);

    /// <summary>
    /// PayU's decimal rupee amount back to paise, or null when it is not a number.
    ///
    /// Used to compare what PayU says was paid against the order that was opened. Rounding is
    /// away-from-zero on the half, and the result is exact for any amount PayU can express in two
    /// decimals; anything with more precision than a paisa is not a real charge and would not match
    /// an order anyway.
    /// </summary>
    public static long? ParseAmountToPaise(string? amount)
    {
        if (string.IsNullOrWhiteSpace(amount))
        {
            return null;
        }

        return decimal.TryParse(amount.Trim(), NumberStyles.Number, CultureInfo.InvariantCulture, out var rupees)
            ? (long)decimal.Round(rupees * 100m, 0, MidpointRounding.AwayFromZero)
            : null;
    }
}
