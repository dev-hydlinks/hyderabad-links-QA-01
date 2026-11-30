using BusinessDirectory.Api.Payments;
using Microsoft.Extensions.Configuration;

namespace BusinessDirectory.UnitTests;

// What "configured" means, and that a half-configuration counts as not configured. This matters
// more here than it does for email: an unsendable email is a failed notification row, while a
// checkout that opens and cannot then be verified is a customer charged for nothing.
//
// No real key or salt appears below.
public class PaymentSettingsTests
{
    private const string Key = "testmerchantkey";
    private const string Salt = "testmerchantsalt";
    private const string Callback = "https://api.example.test";

    private static PaymentSettings Load(params (string Key, string? Value)[] settings) =>
        PaymentSettings.Load(new ConfigurationBuilder()
            .AddInMemoryCollection(settings.Select(s => new KeyValuePair<string, string?>(s.Key, s.Value)))
            .Build());

    private static PaymentSettings Configured(params (string Key, string? Value)[] extra) =>
        Load([
            ("Payments:Provider", "payu"),
            ("Payments:MerchantKey", Key),
            ("Payments:MerchantSalt", Salt),
            ("Payments:CallbackBaseUrl", Callback),
            .. extra,
        ]);

    [Fact]
    public void Nothing_about_payments_is_hardcoded()
    {
        var settings = Load();

        Assert.Null(settings.Provider);
        Assert.Null(settings.MerchantKey);
        Assert.Null(settings.MerchantSalt);
        Assert.Null(settings.CallbackBaseUrl);
        Assert.False(settings.ProviderSelected);
        Assert.False(settings.IsConfigured);
        Assert.False(settings.WebhooksConfigured);
    }

    [Fact]
    public void The_plan_and_period_have_defaults_because_they_are_not_secrets()
    {
        // The slug and the period are product facts, not credentials: 'verified' is the only paid
        // plan S0009 leaves active, and the plan is sold by the year.
        var settings = Load();

        Assert.Equal("verified", settings.PlanSlug);
        Assert.Equal(12, settings.PeriodMonths);
    }

    [Fact]
    public void A_full_configuration_is_configured()
    {
        var settings = Configured();

        Assert.True(settings.IsConfigured);
        Assert.True(settings.WebhooksConfigured);
    }

    [Theory]
    [InlineData(null, Salt, Callback)]
    [InlineData(Key, null, Callback)]
    [InlineData(Key, Salt, null)]
    [InlineData("", Salt, Callback)]
    [InlineData(Key, "   ", Callback)]
    [InlineData(Key, Salt, "  ")]
    public void A_half_configuration_is_not_configured(string? key, string? salt, string? callback)
    {
        /* Each of the three is load-bearing. The key alone opens a checkout nothing can verify; the
           salt alone signs nothing anybody asked for; without a callback URL there is nowhere for
           the result to arrive, so again nothing is verified. */
        var settings = Load(
            ("Payments:Provider", "payu"),
            ("Payments:MerchantKey", key),
            ("Payments:MerchantSalt", salt),
            ("Payments:CallbackBaseUrl", callback));

        Assert.False(settings.IsConfigured);
    }

    [Fact]
    public void Another_provider_name_switches_payments_off_rather_than_guessing()
    {
        // The credentials are all present and the provider is not ours. Nothing is inferred from
        // "there are keys lying about", because the keys belong to whichever gateway is named.
        var settings = Load(
            ("Payments:Provider", "some-other-gateway"),
            ("Payments:MerchantKey", Key),
            ("Payments:MerchantSalt", Salt),
            ("Payments:CallbackBaseUrl", Callback));

        Assert.False(settings.ProviderSelected);
        Assert.False(settings.IsConfigured);
    }

    // ---------------------------------------------------------------- live mode
    [Fact]
    public void Live_without_approval_is_refused()
    {
        /* The protection that matters most in this file. PayU does not mark its credentials as test
           or live, so the environment is a setting -- and it is the one setting that can charge a
           real card by accident. */
        var settings = Configured(("Payments:Environment", "live"));

        Assert.True(settings.IsLive);
        Assert.True(settings.LiveModeBlocked);
        Assert.False(settings.IsConfigured);
    }

    [Fact]
    public void Live_with_approval_is_allowed()
    {
        var settings = Configured(
            ("Payments:Environment", "live"),
            ("Payments:LiveModeApproved", "true"));

        Assert.True(settings.IsLive);
        Assert.False(settings.LiveModeBlocked);
        Assert.True(settings.IsConfigured);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("test")]
    [InlineData("TEST")]
    [InlineData("sandbox")]
    [InlineData("liv")]
    [InlineData("production")]
    public void Anything_that_is_not_the_word_live_is_test(string? environment)
    {
        /* Failing towards test is deliberate: a typo in this setting must not start taking real
           money. "production" is included on purpose -- it is a plausible thing to write and it is
           not the word PayU's documentation uses here, so it must not be read as live. */
        var settings = Configured(("Payments:Environment", environment));

        Assert.False(settings.IsLive);
        Assert.False(settings.LiveModeBlocked);
        Assert.True(settings.IsConfigured);
    }

    [Fact]
    public void Approving_live_does_not_by_itself_make_a_deployment_live()
    {
        // The approval is a permission, not a switch. A deployment with no environment set stays on
        // test even when live has been approved.
        var settings = Configured(("Payments:LiveModeApproved", "true"));

        Assert.False(settings.IsLive);
        Assert.Contains("test.payu.in", settings.CheckoutUrl);
    }

    [Fact]
    public void Test_and_live_use_different_hosts()
    {
        var test = Configured(("Payments:Environment", "test"));
        var live = Configured(("Payments:Environment", "live"), ("Payments:LiveModeApproved", "true"));

        Assert.Equal("https://test.payu.in/_payment", test.CheckoutUrl);
        Assert.Equal("https://secure.payu.in/_payment", live.CheckoutUrl);
        Assert.Contains("test.payu.in", test.VerificationUrl);
        Assert.Contains("info.payu.in", live.VerificationUrl);

        // Verification must never be asked of the other environment: a live payment is unknown to
        // the test host, and "unknown" would be read as "did not happen".
        Assert.NotEqual(test.VerificationUrl, live.VerificationUrl);
    }

    // ---------------------------------------------------------------- money
    [Theory]
    [InlineData(39900, "399.00")]
    [InlineData(100, "1.00")]
    [InlineData(1, "0.01")]
    [InlineData(0, "0.00")]
    [InlineData(123456789, "1234567.89")]
    public void An_amount_is_formatted_as_rupees_with_two_decimals(long paise, string expected)
    {
        /* The formatting is part of the request hash, so it is not cosmetic: "399" and "399.00"
           produce different hashes and one of them is refused by PayU. */
        Assert.Equal(expected, PaymentSettings.FormatAmount(paise));
    }

    [Fact]
    public void An_amount_is_formatted_the_same_way_whatever_the_server_locale_is()
    {
        /* A server set to a locale that uses a comma for the decimal separator would otherwise send
           "399,00", and every payment would be refused with nothing to show why. */
        var original = Thread.CurrentThread.CurrentCulture;
        try
        {
            Thread.CurrentThread.CurrentCulture = new System.Globalization.CultureInfo("de-DE");
            Assert.Equal("399.00", PaymentSettings.FormatAmount(39900));
        }
        finally
        {
            Thread.CurrentThread.CurrentCulture = original;
        }
    }

    [Theory]
    [InlineData("399.00", 39900)]
    [InlineData("399.0", 39900)]
    [InlineData("399", 39900)]
    [InlineData("0.01", 1)]
    [InlineData("1234567.89", 123456789)]
    public void A_reported_amount_comes_back_to_paise(string amount, long expected)
    {
        // PayU is not consistent about trailing zeros, and the comparison that refuses a part
        // payment depends on this being exact.
        Assert.Equal(expected, PaymentSettings.ParseAmountToPaise(amount));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("not-a-number")]
    [InlineData("399.00 INR")]
    public void An_amount_that_is_not_a_number_is_null_rather_than_zero(string? amount)
    {
        /* Null and not zero, because zero would compare equal to a free order and is a number the
           caller could act on. Null makes the caller decide, and the caller refuses. */
        Assert.Null(PaymentSettings.ParseAmountToPaise(amount));
    }
}
