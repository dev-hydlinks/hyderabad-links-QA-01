using BusinessDirectory.Api.Auth;
using Microsoft.Extensions.Configuration;

namespace BusinessDirectory.UnitTests;

// Which sender gets registered decides whether anybody can sign in, and OTP is the only way an
// owner or a customer ever does. So the rule these tests hold down is: a deployment sends through
// the gateway it names, or it does not send. Nothing is guessed from whichever credentials happen
// to be lying around.
public class SmsSettingsTests
{
    // ---------------------------------------------------------------- an explicit choice
    [Theory]
    [InlineData("console")]
    [InlineData("CONSOLE")]
    [InlineData("  console  ")]
    public void Console_is_honoured_whatever_its_case_or_padding(string provider)
    {
        // Resolved outside Development, so only the setting can be deciding.
        Assert.Equal(SmsProvider.Console, SmsSettings.Resolve(provider, isDevelopment: false));
    }

    [Theory]
    [InlineData("hyonweb")]
    [InlineData("HYONWEB")]
    [InlineData(" Hyonweb ")]
    public void Hyonweb_is_honoured_whatever_its_case_or_padding(string provider)
    {
        Assert.Equal(SmsProvider.Hyonweb, SmsSettings.Resolve(provider, isDevelopment: false));
    }

    [Fact]
    public void Hyonweb_asked_for_by_name_is_registered_even_without_its_keys()
    {
        /* Deliberate: the caller warns about the missing credentials, and the sender's own failure
           names them. Silently falling back to "unconfigured" would hide a misconfiguration behind
           a different, vaguer one. */
        Assert.Equal(SmsProvider.Hyonweb, SmsSettings.Resolve("hyonweb", isDevelopment: false));
    }

    [Fact]
    public void None_is_an_explicit_choice_and_is_honoured()
    {
        // "Do not send" has to be expressible, or a staging box cannot be silenced.
        Assert.Equal(SmsProvider.Unconfigured, SmsSettings.Resolve("none", isDevelopment: false));
    }

    [Theory]
    [InlineData("hyonwb")]
    [InlineData("twilio")]
    [InlineData("gupshup")]
    public void An_unrecognised_provider_sends_nothing_rather_than_picking_one(string provider)
    {
        /* The dangerous reading of a typo would be "ignore it and use whatever is available". A
           deployment that meant to send through one gateway must not quietly send through another.
           A gateway this build does not have must land here rather than anywhere that could appear
           to work. */
        Assert.Equal(SmsProvider.Unconfigured, SmsSettings.Resolve(provider, isDevelopment: false));
    }

    // ---------------------------------------------------------------- an unset switch
    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    public void With_no_provider_set_development_prints_to_the_console(string? provider)
    {
        Assert.Equal(SmsProvider.Console, SmsSettings.Resolve(provider, isDevelopment: true));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    public void With_no_provider_set_nothing_is_sent_outside_development(string? provider)
    {
        /* No credential sniffing. An earlier version of this chose a gateway when its keys happened
           to be present, which meant the provider in use was decided by what was in the secret
           store rather than by what anyone had configured. */
        Assert.Equal(SmsProvider.Unconfigured, SmsSettings.Resolve(provider, isDevelopment: false));
    }

    [Fact]
    public void Development_can_opt_in_to_a_real_provider()
    {
        // The same escape hatch Email has: Development is a default, not a cage.
        Assert.Equal(SmsProvider.Hyonweb, SmsSettings.Resolve("hyonweb", isDevelopment: true));
    }

    // ---------------------------------------------------------------- recognition and loading
    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("console")]
    [InlineData("hyonweb")]
    [InlineData("none")]
    [InlineData("  HYONWEB  ")]
    public void Recognised_providers_include_every_known_name_and_the_unset_case(string? provider)
    {
        // Unset is recognised: it means "decide for me", which Resolve does.
        Assert.True(SmsSettings.IsRecognised(provider));
    }

    [Theory]
    [InlineData("twilio")]
    [InlineData("resend")]
    [InlineData("gupshup")]
    public void An_unknown_name_is_not_recognised(string provider)
    {
        /* A gateway this build does not implement has to produce the loud unrecognised-provider
           warning rather than passing silently. The pairing to fear is "recognised but
           unresolvable": it is the one combination that would send nothing while saying nothing. */
        Assert.False(SmsSettings.IsRecognised(provider));
    }

    [Fact]
    public void Every_known_provider_name_resolves_to_a_real_sender()
    {
        /* Stops KnownProviders becoming a list of names the switch does not handle -- which would
           print a reassuring "known values" line naming a provider that silently sends nothing. */
        foreach (var name in SmsSettings.KnownProviders)
        {
            var resolved = SmsSettings.Resolve(name, isDevelopment: false);

            if (!string.Equals(name, "none", StringComparison.OrdinalIgnoreCase))
            {
                Assert.NotEqual(SmsProvider.Unconfigured, resolved);
            }
        }
    }

    [Fact]
    public void The_provider_is_read_from_Sms_Provider()
    {
        var configuration = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["Sms:Provider"] = "hyonweb" })
            .Build();

        Assert.Equal("hyonweb", SmsSettings.Load(configuration).Provider);
    }

    [Fact]
    public void A_missing_section_loads_as_null_rather_than_throwing()
    {
        var configuration = new ConfigurationBuilder().AddInMemoryCollection([]).Build();

        Assert.Null(SmsSettings.Load(configuration).Provider);
    }
}
