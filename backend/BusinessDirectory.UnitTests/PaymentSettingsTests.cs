using BusinessDirectory.Api.Payments;
using Microsoft.Extensions.Configuration;

namespace BusinessDirectory.UnitTests;

public class PaymentSettingsTests
{
    private const string ClientId = "test-client-id";
    private const string ClientSecret = "test-client-secret";
    private const string Callback = "https://api.example.test";
    private const string ReturnUrl = "https://website.example.test";

    private static PaymentSettings Load(params (string Key, string? Value)[] settings) =>
        PaymentSettings.Load(new ConfigurationBuilder()
            .AddInMemoryCollection(settings.Select(s =>
                new KeyValuePair<string, string?>(s.Key, s.Value)))
            .Build());

    private static PaymentSettings Configured(
    params (string Key, string? Value)[] extra)
{
    var values = new Dictionary<string, string?>
    {
        ["Payments:Provider"] = "cashfree",
        ["Payments:ClientId"] = ClientId,
        ["Payments:ClientSecret"] = ClientSecret,
        ["Payments:Environment"] = "sandbox",
        ["Payments:CallbackBaseUrl"] = Callback,
        ["Payments:ReturnBaseUrl"] = ReturnUrl
    };

    foreach (var item in extra)
        values[item.Key] = item.Value;

    return PaymentSettings.Load(
        new ConfigurationBuilder()
            .AddInMemoryCollection(values)
            .Build());
}

    [Fact]
    public void Nothing_about_payments_is_hardcoded()
    {
        var settings = Load();

        Assert.Null(settings.Provider);
        Assert.Null(settings.ClientId);
        Assert.Null(settings.ClientSecret);
        Assert.Null(settings.CallbackBaseUrl);
        Assert.Null(settings.ReturnBaseUrl);
        Assert.False(settings.ProviderSelected);
        Assert.False(settings.IsConfigured);
        Assert.False(settings.WebhooksConfigured);
    }

    [Fact]
    public void Plan_and_period_have_defaults()
    {
        var settings = Load();

        Assert.Equal("verified", settings.PlanSlug);
        Assert.Equal(12, settings.PeriodMonths);
    }

    [Fact]
    public void Full_sandbox_configuration_is_configured()
    {
        var settings = Configured();

        Assert.True(settings.ProviderSelected);
        Assert.True(settings.IsConfigured);
        Assert.True(settings.WebhooksConfigured);
        Assert.False(settings.IsLive);
        Assert.False(settings.LiveModeBlocked);
        Assert.Equal("https://sandbox.cashfree.com/pg", settings.ApiBaseUrl);
    }

    [Theory]
    [InlineData(null, ClientSecret, Callback, ReturnUrl)]
    [InlineData(ClientId, null, Callback, ReturnUrl)]
    [InlineData(ClientId, ClientSecret, null, ReturnUrl)]
    [InlineData(ClientId, ClientSecret, Callback, null)]
    [InlineData("", ClientSecret, Callback, ReturnUrl)]
    [InlineData(ClientId, "   ", Callback, ReturnUrl)]
    [InlineData(ClientId, ClientSecret, " ", ReturnUrl)]
    [InlineData(ClientId, ClientSecret, Callback, " ")]
    public void Incomplete_configuration_is_not_configured(
        string? clientId, string? clientSecret,
        string? callback, string? returnUrl)
    {
        var settings = Load(
            ("Payments:Provider", "cashfree"),
            ("Payments:ClientId", clientId),
            ("Payments:ClientSecret", clientSecret),
            ("Payments:Environment", "sandbox"),
            ("Payments:CallbackBaseUrl", callback),
            ("Payments:ReturnBaseUrl", returnUrl));

        Assert.False(settings.IsConfigured);
    }

    [Fact]
    public void Another_provider_name_does_not_enable_cashfree()
    {
        var settings = Load(
            ("Payments:Provider", "some-other-gateway"),
            ("Payments:ClientId", ClientId),
            ("Payments:ClientSecret", ClientSecret),
            ("Payments:CallbackBaseUrl", Callback),
            ("Payments:ReturnBaseUrl", ReturnUrl));

        Assert.False(settings.ProviderSelected);
        Assert.False(settings.IsConfigured);
    }

    [Fact]
    public void Provider_name_is_case_insensitive()
    {
        var settings = Configured(("Payments:Provider", "CASHFREE"));

        Assert.True(settings.ProviderSelected);
        Assert.True(settings.IsConfigured);
    }

    [Fact]
    public void Production_without_approval_is_blocked()
    {
        var settings = Configured(("Payments:Environment", "production"));

        Assert.True(settings.IsLive);
        Assert.True(settings.LiveModeBlocked);
        Assert.False(settings.IsConfigured);
    }

    [Fact]
    public void Production_with_approval_is_allowed()
    {
        var settings = Configured(
            ("Payments:Environment", "production"),
            ("Payments:LiveModeApproved", "true"));

        Assert.True(settings.IsLive);
        Assert.False(settings.LiveModeBlocked);
        Assert.True(settings.IsConfigured);
        Assert.Equal("https://api.cashfree.com/pg", settings.ApiBaseUrl);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("sandbox")]
    [InlineData("SANDBOX")]
    [InlineData("test")]
    [InlineData("staging")]
    [InlineData("prod")]
    public void Non_production_environment_uses_sandbox(string? environment)
    {
        var settings = Configured(("Payments:Environment", environment));

        Assert.False(settings.IsLive);
        Assert.False(settings.LiveModeBlocked);
        Assert.True(settings.IsConfigured);
        Assert.Equal("https://sandbox.cashfree.com/pg", settings.ApiBaseUrl);
    }

    [Fact]
    public void Live_approval_does_not_switch_environment()
    {
        var settings = Configured(("Payments:LiveModeApproved", "true"));

        Assert.False(settings.IsLive);
        Assert.True(settings.IsConfigured);
        Assert.Equal("https://sandbox.cashfree.com/pg", settings.ApiBaseUrl);
    }

    [Fact]
    public void Api_version_has_a_default()
    {
        Assert.Equal("2025-01-01", Configured().ApiVersion);
    }

    [Fact]
    public void Api_version_can_be_overridden()
    {
        var settings = Configured(("Payments:ApiVersion", "2025-02-01"));

        Assert.Equal("2025-02-01", settings.ApiVersion);
    }
}
