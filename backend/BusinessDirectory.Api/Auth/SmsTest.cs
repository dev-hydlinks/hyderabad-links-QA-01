using Microsoft.Extensions.Logging;

namespace BusinessDirectory.Api.Auth;

/// <summary>
/// `-- sms-test --phone +91XXXXXXXXXX` sends one real login code through the configured SMS
/// provider and reports what the provider said.
///
/// It exists because there was no way to answer "are my SMS credentials right?" short of deploying
/// and asking a real person to try signing in — and when that failed, the only evidence was a 503
/// and a log line. This runs the *same* sender the API registers, chosen the same way, with the same
/// configuration, so a pass here means the live path works rather than that something like it does.
///
/// Two things it deliberately does not do:
///   * **It never prints the code.** The point is to see whether the SMS arrives on the phone, and a
///     code echoed to a console is a code in a terminal history (CLAUDE.md).
///   * **It never stores a challenge.** Nothing here can be verified against; this tests delivery,
///     not sign-in. The number does not even need an account.
///
/// It sends a real SMS, which costs real money, so the number has to be typed in full. There is no
/// default and no "last used".
/// </summary>
public static class SmsTest
{
    public static int Run(IConfiguration configuration, string[] args)
    {
        var phone = Argument(args, "--phone");

        if (phone is null)
        {
            Console.Error.WriteLine(
                "Usage: dotnet run --project backend/BusinessDirectory.Api -- sms-test --phone +919876543210");
            Console.Error.WriteLine();
            Console.Error.WriteLine(
                "Sends one real login code to that number through the configured SMS provider. It costs money.");
            return 1;
        }

        if (!PhoneNumber.TryNormalizeIndia(phone, out var normalised))
        {
            Console.Error.WriteLine($"'{phone}' is not a valid Indian mobile number.");
            return 1;
        }

        var settings = SmsSettings.Load(configuration);

        if (!SmsSettings.IsRecognised(settings.Provider))
        {
            Console.Error.WriteLine($"Sms:Provider is '{settings.Provider}', which this build does not recognise.");
            Console.Error.WriteLine($"  known values: {string.Join(", ", SmsSettings.KnownProviders)}");
            return 1;
        }

        /* isDevelopment: false — a real send is the whole point of this command, so the console
           sender is never what it wants, even when run on a laptop. Resolving the provider the same
           way the API does is what makes a pass here mean the live path works. */
        var provider = SmsSettings.Resolve(settings.Provider, isDevelopment: false);

        return provider switch
        {
            SmsProvider.Hyonweb => SendThroughHyonweb(configuration, normalised),

            /* Only reachable by asking for it by name, since the fallback path never chooses the
               console sender here. Refused rather than run: it would print "accepted" having sent
               nothing, which is the one answer this command must never give. */
            SmsProvider.Console => Refuse(
                "Sms:Provider is 'console', which writes the code to this console and sends no SMS.",
                "Set Sms:Provider to a real provider before using sms-test."),

            _ => Refuse(
                "No SMS provider is configured, so there is nothing to test.",
                "Set Sms:Provider (and that provider's credentials) with user-secrets locally, or as "
                + "App Service settings in Azure."),
        };
    }

    private static int Refuse(string what, string next)
    {
        Console.Error.WriteLine(what);
        Console.Error.WriteLine();
        Console.Error.WriteLine(next);
        return 1;
    }

    /// <summary>
    /// The HYONWEB path: the same sender the API registers, the same configuration, and the
    /// gateway's own refusal carried through to the console.
    /// </summary>
    private static int SendThroughHyonweb(IConfiguration configuration, string normalised)
    {
        var username = configuration["Hyonweb:Username"];
        var apiKey = configuration["Hyonweb:ApiKey"];
        var senderId = configuration["Hyonweb:SenderId"];
        var templateId = configuration["Hyonweb:TemplateId"];

        /* All four, matching what the sender requires. Checked here as well as in the sender so the
           answer is a table rather than an exception message, and so a missing SenderId -- the one
           that fails invisibly downstream -- is named before a single paisa is spent.
           Only presence is reported, never a value: the key is a secret and the rest identify the
           account (CLAUDE.md). */
        if (string.IsNullOrWhiteSpace(username) || string.IsNullOrWhiteSpace(apiKey)
            || string.IsNullOrWhiteSpace(senderId) || string.IsNullOrWhiteSpace(templateId))
        {
            Console.Error.WriteLine("HYONWEB is selected but not fully configured.");
            Console.Error.WriteLine($"  Hyonweb:Username   {(string.IsNullOrWhiteSpace(username) ? "MISSING" : "set")}");
            Console.Error.WriteLine($"  Hyonweb:ApiKey     {(string.IsNullOrWhiteSpace(apiKey) ? "MISSING" : "set")}");
            Console.Error.WriteLine($"  Hyonweb:SenderId   {(string.IsNullOrWhiteSpace(senderId) ? "MISSING" : "set")}");
            Console.Error.WriteLine($"  Hyonweb:TemplateId {(string.IsNullOrWhiteSpace(templateId) ? "MISSING" : "set")}");
            Console.Error.WriteLine();
            Console.Error.WriteLine("Set each with user-secrets locally, or as App Service settings in Azure:");
            Console.Error.WriteLine("  dotnet user-secrets set \"Hyonweb:ApiKey\" \"...\" --project backend/BusinessDirectory.Api");
            return 1;
        }

        Console.WriteLine($"Sending a login code to {PhoneNumber.Mask(normalised)} through HYONWEB.");
        Console.WriteLine($"  template:  {templateId}");
        Console.WriteLine($"  sender id: {senderId}");
        /* Which wording is going out, because "accepted but never delivered" is almost always this.
           Only its source is named, not the text: the whole template on screen invites checking it
           against the DLT portal by eye, which is exactly the comparison a human eye fails at. If
           it does not arrive, diff the two in a text editor. */
        Console.WriteLine(
            string.IsNullOrWhiteSpace(configuration["Hyonweb:MessageTemplate"])
                ? "  message:   the approved template compiled into the sender (Hyonweb:MessageTemplate is unset)"
                : "  message:   Hyonweb:MessageTemplate, as configured");
        Console.WriteLine("  the code is not printed here on purpose: look at the phone.");
        Console.WriteLine();

        // The same sender the API registers, with its own logging turned down so the output is the
        // result and not a request trace.
        using var loggerFactory = LoggerFactory.Create(logging => logging
            .AddSimpleConsole(options => options.SingleLine = true)
            .SetMinimumLevel(LogLevel.Information));

        // The same 20 seconds the API's registered client uses, so a timeout here means a timeout there.
        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(20) };
        var sender = new HyonwebSmsSender(http, configuration, loggerFactory.CreateLogger<HyonwebSmsSender>());

        try
        {
            sender.SendOtpAsync(normalised, OtpCodes.Generate(), CancellationToken.None)
                  .GetAwaiter().GetResult();
        }
        catch (Exception ex) when (ex is InvalidOperationException or HttpRequestException or TaskCanceledException)
        {
            Console.Error.WriteLine("FAILED.");
            Console.Error.WriteLine($"  {ex.Message}");
            Console.Error.WriteLine();
            Console.Error.WriteLine("The usual causes:");
            Console.Error.WriteLine("  401 / invalid key       the API key is wrong, or the account is suspended");
            Console.Error.WriteLine("  template not approved   the DLT template is not live yet on this account");
            Console.Error.WriteLine("  insufficient balance    top the account up");
            Console.Error.WriteLine("  invalid number          the number is not reachable on this route");
            return 1;
        }

        Console.WriteLine("HYONWEB accepted the request.");
        Console.WriteLine();
        Console.WriteLine("Accepted is not delivered. If no SMS arrives within a minute or two, the");
        Console.WriteLine("DLT template is the first thing to check: the message this sender composes has to");
        Console.WriteLine("match the approved template exactly, or the gateway accepts the request and the");
        Console.WriteLine("message is dropped downstream.");
        return 0;
    }

    /// <summary>Reads `--name value` from the command line. Null when the flag is absent or last.</summary>
    private static string? Argument(string[] args, string name)
    {
        var index = Array.IndexOf(args, name);
        return index >= 0 && index + 1 < args.Length ? args[index + 1] : null;
    }
}
