namespace BusinessDirectory.Api.Auth;

/// <summary>Which implementation of <see cref="ISmsSender"/> sends the login code.</summary>
public enum SmsProvider
{
    /// <summary>Write the code to the API console. Development only; sends nothing.</summary>
    Console,

    /// <summary>HYONWEB's HTTP API (<see cref="HyonwebSmsSender"/>).</summary>
    Hyonweb,

    /// <summary>No provider. Sending throws, so a failure is visible rather than silent.</summary>
    Unconfigured,
}

/// <summary>
/// The SMS provider choice, configured under <c>Sms:</c>.
///
/// <para>
/// <b>Why this exists.</b> SMS was the only integration in this project with no way to say "not
/// this one". Email, payments and media each pick an adapter from configuration and fall back to an
/// explicit *unconfigured* implementation; SMS registered its one gateway unconditionally outside
/// Development, whether or not its credentials existed, and <see cref="UnconfiguredSmsSender"/> was
/// never registered anywhere at all. So a deployment with no SMS account had a sender that could
/// only throw, and the one class written to say so honestly was dead code.
/// </para>
///
/// <para>
/// <b>Credentials stay with the sender.</b> This type carries the provider *name* and nothing else.
/// Each sender reads its own keys from <see cref="IConfiguration"/> when it sends, so adding a
/// provider does not mean widening a settings record that every other provider then ignores. A
/// gateway needing a URL, a sender id and a password declares those under its own section.
/// </para>
/// </summary>
/// <param name="Provider">
/// <c>console</c>, <c>hyonweb</c>, or <c>none</c>. Unset means Development prints to the console and
/// every other environment sends nothing — see <see cref="Resolve"/>.
/// </param>
public sealed record SmsSettings(string? Provider)
{
    public static SmsSettings Load(IConfiguration configuration) => new(configuration["Sms:Provider"]);

    /// <summary>The provider names this build understands, for the message when one is misspelt.</summary>
    public static readonly string[] KnownProviders = ["console", "hyonweb", "none"];

    /// <summary>
    /// Whether <paramref name="provider"/> is a name this build knows. An unset provider is
    /// "recognised": it means *decide for me*, which <see cref="Resolve"/> does.
    /// </summary>
    public static bool IsRecognised(string? provider) =>
        string.IsNullOrWhiteSpace(provider)
        || KnownProviders.Contains(provider.Trim(), StringComparer.OrdinalIgnoreCase);

    /// <summary>
    /// Which sender to register.
    ///
    /// <para>
    /// <b>An unset provider never sends.</b> Development prints to the console; every other
    /// environment gets <see cref="SmsProvider.Unconfigured"/>, so sending throws, <c>OtpFlow</c>
    /// answers 503 and the challenge is deleted rather than counting against the caller's
    /// five-codes-an-hour allowance. There is deliberately no "guess from whichever credentials
    /// happen to be present": a deployment sends through the gateway it names, or it does not send.
    /// </para>
    ///
    /// <para>
    /// An unrecognised name also resolves to <see cref="SmsProvider.Unconfigured"/> rather than
    /// throwing. Refusing to start would take the whole public directory down over a typo in one
    /// setting, and search, categories and every listing page work without SMS. The caller
    /// announces it loudly instead; see <see cref="IsRecognised"/>.
    /// </para>
    /// </summary>
    /// <param name="provider">The configured <c>Sms:Provider</c>, or null when unset.</param>
    /// <param name="isDevelopment">Whether the host environment is Development.</param>
    public static SmsProvider Resolve(string? provider, bool isDevelopment)
    {
        if (!string.IsNullOrWhiteSpace(provider))
        {
            var chosen = provider.Trim();

            if (string.Equals(chosen, "console", StringComparison.OrdinalIgnoreCase))
            {
                return SmsProvider.Console;
            }

            if (string.Equals(chosen, "hyonweb", StringComparison.OrdinalIgnoreCase))
            {
                return SmsProvider.Hyonweb;
            }

            /* "none" is an explicit choice and is honoured as one. Anything else is a mistake, and
               lands in the same place because there is nothing safe to guess. */
            return SmsProvider.Unconfigured;
        }

        return isDevelopment ? SmsProvider.Console : SmsProvider.Unconfigured;
    }
}
