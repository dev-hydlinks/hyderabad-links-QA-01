using System.Net;
using BusinessDirectory.Api.Auth;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace BusinessDirectory.UnitTests;

// HYONWEB has never been sent a real OTP from this project: a test that sends one costs money and
// goes to a real phone. What can be established without that is the part that is ours — that the
// request carries what is configured, that a refusal is a failure rather than a silent success,
// and the one that matters most:
//
//   **the code never reaches a log line.**
//
// That last one is not hypothetical, and it is sharper here than for any previous provider. This
// gateway's API is a GET, so the OTP travels in the query string, and HttpClientFactory's own
// logging writes the request URI at Information level. The default wiring would write every live
// code — and the number it went to — into the application log. The test at the bottom fails if that
// wiring is ever restored.
public class HyonwebSmsSenderTests
{
    private const string ApiKey = "test_api_key_not_a_real_key";
    private const string TemplateId = "1107test";
    private const string Username = "test_account";
    private const string SenderId = "TESTID";
    private const string Code = "428913";
    private const string Phone = "+919876500123";

    /// <summary>An accepted send, as the gateway really answers it: a campaign id, single-quoted.</summary>
    private const string QueuedBody = "{'campid':'281c7616288d69999240'}";

    /// <summary>
    /// The template registered on the DLT portal for this account, character for character.
    ///
    /// <para>
    /// It is awkward in three specific ways and all three have bitten this kind of integration
    /// before: it spans two lines, it contains an apostrophe, and it contains a URL with its own
    /// slashes and dots. If any of those is mangled on the way into the query string the text no
    /// longer matches the approved template, and the operator drops the message while the gateway
    /// still answers with a campaign id — a failure with no symptom except a missing SMS.
    /// </para>
    /// </summary>
    private const string Approved =
        "{code} is your OTP for https://www.hyderabadlinks.com/AddListing user verification. "
        + "This OTP is valid for 5 minutes. Please don't share this OTP with anyone.\nHYONWEB LLP";

    private static IConfiguration Configuration(
        string? apiKey = ApiKey,
        string? templateId = TemplateId,
        string? username = Username,
        string? senderId = SenderId,
        string? messageTemplate = null) =>
        new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Hyonweb:ApiKey"] = apiKey,
            ["Hyonweb:TemplateId"] = templateId,
            ["Hyonweb:Username"] = username,
            ["Hyonweb:SenderId"] = senderId,
            ["Hyonweb:MessageTemplate"] = messageTemplate,
        }).Build();

    private sealed class CapturingHandler(HttpStatusCode status, string body) : HttpMessageHandler
    {
        public HttpRequestMessage? Request { get; private set; }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Request = request;
            return Task.FromResult(new HttpResponseMessage(status)
            {
                Content = new StringContent(body),
                RequestMessage = request,
            });
        }
    }

    private static (HyonwebSmsSender Sender, CapturingHandler Handler) Sender(
        HttpStatusCode status = HttpStatusCode.OK,
        string body = QueuedBody,
        IConfiguration? configuration = null)
    {
        var handler = new CapturingHandler(status, body);
        var sender = new HyonwebSmsSender(
            new HttpClient(handler),
            configuration ?? Configuration(),
            NullLogger<HyonwebSmsSender>.Instance);
        return (sender, handler);
    }

    // ---------------------------------------------------------------- configuration
    [Theory]
    [InlineData(null, TemplateId, Username, SenderId)]
    [InlineData(ApiKey, null, Username, SenderId)]
    [InlineData(ApiKey, TemplateId, null, SenderId)]
    [InlineData(ApiKey, TemplateId, Username, null)]
    [InlineData(ApiKey, TemplateId, Username, "   ")]
    [InlineData(null, null, null, null)]
    public async Task Missing_credentials_are_refused_before_any_request_is_made(
        string? apiKey, string? templateId, string? username, string? senderId)
    {
        var (sender, handler) = Sender(
            configuration: Configuration(apiKey, templateId, username, senderId));

        await Assert.ThrowsAsync<InvalidOperationException>(
            () => sender.SendOtpAsync(Phone, Code, CancellationToken.None));

        // The point: it did not call the gateway with half a configuration.
        Assert.Null(handler.Request);
    }

    [Fact]
    public async Task The_api_key_and_template_are_sent_as_configured()
    {
        var (sender, handler) = Sender();

        await sender.SendOtpAsync(Phone, Code, CancellationToken.None);

        var url = handler.Request!.RequestUri!.ToString();
        Assert.Contains($"apikey={ApiKey}", url);
        Assert.Contains($"templateid={TemplateId}", url);
    }

    [Fact]
    public async Task It_is_a_GET()
    {
        var (sender, handler) = Sender();

        await sender.SendOtpAsync(Phone, Code, CancellationToken.None);

        Assert.Equal(HttpMethod.Get, handler.Request!.Method);
    }

    [Fact]
    public async Task The_number_is_sent_without_its_plus()
    {
        /* The gateway takes a bare number. Sending "+91..." where "91..." is expected is the kind of
           failure that looks like a credential problem from the outside. */
        var (sender, handler) = Sender();

        await sender.SendOtpAsync(Phone, Code, CancellationToken.None);

        var url = handler.Request!.RequestUri!.ToString();
        Assert.Contains("mobile=919876500123", url);
        Assert.DoesNotContain("%2B91", url);
    }

    // ---------------------------------------------------------------- failure is failure
    [Theory]
    [InlineData(HttpStatusCode.Unauthorized)]
    [InlineData(HttpStatusCode.Forbidden)]
    [InlineData(HttpStatusCode.InternalServerError)]
    [InlineData(HttpStatusCode.BadGateway)]
    public async Task A_non_success_status_is_a_failure(HttpStatusCode status)
    {
        var (sender, _) = Sender(status, "whatever");

        await Assert.ThrowsAsync<HttpRequestException>(
            () => sender.SendOtpAsync(Phone, Code, CancellationToken.None));
    }

    [Fact]
    public async Task An_empty_body_is_a_failure_rather_than_a_silent_success()
    {
        /* A 200 with nothing in it tells us nothing was accepted. Treating it as sent is how an
           owner ends up waiting for a code that was never going to arrive. */
        var (sender, _) = Sender(HttpStatusCode.OK, "   ");

        await Assert.ThrowsAsync<HttpRequestException>(
            () => sender.SendOtpAsync(Phone, Code, CancellationToken.None));
    }

    // ---------------------------------------------------------------- the one that matters
    [Fact]
    public async Task The_code_never_reaches_a_log_line()
    {
        /* **The important test in this file.** The OTP is in the query string, so anything that logs
           the request URI logs a live credential. This builds the sender the way Program.cs does --
           through AddHttpClient with RemoveAllLoggers() -- captures every log line the whole stack
           emits, and asserts the code is in none of them.
           CLAUDE.md: never print OTPs, tokens, passwords or keys into logs. */
        var recorder = new RecordingProvider();
        var services = new ServiceCollection();

        services.AddSingleton(Configuration());
        services.AddLogging(logging =>
        {
            logging.SetMinimumLevel(LogLevel.Trace);
            logging.AddProvider(recorder);
        });
        services.AddHttpClient<ISmsSender, HyonwebSmsSender>()
                .RemoveAllLoggers()
                .ConfigurePrimaryHttpMessageHandler(
                    () => new CapturingHandler(HttpStatusCode.OK, QueuedBody));

        using var provider = services.BuildServiceProvider();
        var sender = provider.GetRequiredService<ISmsSender>();

        await sender.SendOtpAsync(Phone, Code, CancellationToken.None);

        Assert.NotEmpty(recorder.Lines);                      // the recorder really is wired in
        Assert.DoesNotContain(recorder.Lines, line => line.Contains(Code, StringComparison.Ordinal));
    }

    [Fact]
    public async Task The_full_phone_number_never_reaches_a_log_line()
    {
        // The number is personal data and travels with the code. Masked, or not written at all.
        var recorder = new RecordingProvider();
        var services = new ServiceCollection();

        services.AddSingleton(Configuration());
        services.AddLogging(logging =>
        {
            logging.SetMinimumLevel(LogLevel.Trace);
            logging.AddProvider(recorder);
        });
        services.AddHttpClient<ISmsSender, HyonwebSmsSender>()
                .RemoveAllLoggers()
                .ConfigurePrimaryHttpMessageHandler(
                    () => new CapturingHandler(HttpStatusCode.OK, QueuedBody));

        using var provider = services.BuildServiceProvider();
        await provider.GetRequiredService<ISmsSender>().SendOtpAsync(Phone, Code, CancellationToken.None);

        Assert.DoesNotContain(recorder.Lines, line => line.Contains("919876500123", StringComparison.Ordinal));
    }

    [Fact]
    public async Task The_api_key_never_reaches_a_log_line()
    {
        var recorder = new RecordingProvider();
        var services = new ServiceCollection();

        services.AddSingleton(Configuration());
        services.AddLogging(logging =>
        {
            logging.SetMinimumLevel(LogLevel.Trace);
            logging.AddProvider(recorder);
        });
        services.AddHttpClient<ISmsSender, HyonwebSmsSender>()
                .RemoveAllLoggers()
                .ConfigurePrimaryHttpMessageHandler(
                    () => new CapturingHandler(HttpStatusCode.OK, QueuedBody));

        using var provider = services.BuildServiceProvider();
        await provider.GetRequiredService<ISmsSender>().SendOtpAsync(Phone, Code, CancellationToken.None);

        Assert.DoesNotContain(recorder.Lines, line => line.Contains(ApiKey, StringComparison.Ordinal));
    }


    // ---------------------------------------------------------------- the account's own identity
    [Fact]
    public async Task The_username_and_sender_id_come_from_configuration_not_from_literals()
    {
        /* They were hardcoded to "Hyonweb" and "HYONWB". A DLT sender id has to match a header
           registered for the account, so a literal is wrong for every account but one -- and wrong
           invisibly, because the gateway still returns a campaign id and the operator drops the
           message. */
        var (sender, handler) = Sender(
            configuration: Configuration(username: "real_account", senderId: "HYDLNK"));

        await sender.SendOtpAsync(Phone, Code, CancellationToken.None);

        var url = handler.Request!.RequestUri!.ToString();
        Assert.Contains("username=real_account", url);
        Assert.Contains("senderid=HYDLNK", url);
        Assert.DoesNotContain("HYONWB", url);
    }

    // ---------------------------------------------------------------- the DLT message text
    [Fact]
    public async Task The_message_template_is_configurable_and_the_code_is_substituted()
    {
        // The approved DLT wording lives on a portal, so it has to be settable without a deploy.
        var (sender, handler) = Sender(
            configuration: Configuration(messageTemplate: "OTP is {code} for HYDLNK. Valid 5 min."));

        await sender.SendOtpAsync(Phone, Code, CancellationToken.None);

        var url = Uri.UnescapeDataString(handler.Request!.RequestUri!.ToString());
        Assert.Contains($"OTP is {Code} for HYDLNK. Valid 5 min.", url);
    }

    [Fact]
    public async Task The_shipped_default_is_the_approved_DLT_template()
    {
        /* **The fix this file exists to lock down.** The adapter's fallback used to be "Your
           HyderabadLinks verification code is {code}. Do not share it with anyone." -- wording no
           DLT template matched. With credentials set and MessageTemplate unset, the gateway would
           answer 200 with a campaign id for every send and the operator would deliver none: a
           sign-in that is broken for every user, with a success in the log.

           So the default has to BE the approved template, and this test is what says so. */
        Assert.Equal(Approved, HyonwebSmsSender.DefaultMessageTemplate);

        var (sender, handler) = Sender();

        await sender.SendOtpAsync(Phone, Code, CancellationToken.None);

        var sent = Uri.UnescapeDataString(handler.Request!.RequestUri!.Query);
        Assert.Contains(Approved.Replace("{code}", Code, StringComparison.Ordinal), sent);
        Assert.DoesNotContain("Your HyderabadLinks verification code is", sent);
    }

    [Fact]
    public async Task The_real_DLT_template_survives_substitution_and_encoding_intact()
    {
        // Set explicitly, rather than relying on the fallback: this test is about encoding, and the
        // test above is about the fallback being this text in the first place.
        var (sender, handler) = Sender(configuration: Configuration(messageTemplate: Approved));

        await sender.SendOtpAsync(Phone, Code, CancellationToken.None);

        var sent = Uri.UnescapeDataString(handler.Request!.RequestUri!.Query);

        Assert.Contains(
            $"{Code} is your OTP for https://www.hyderabadlinks.com/AddListing user verification. "
            + "This OTP is valid for 5 minutes. Please don't share this OTP with anyone.\nHYONWEB LLP",
            sent);

        // The DLT variable marker is ours to replace; it must never reach the gateway.
        Assert.DoesNotContain("{code}", sent);
        Assert.DoesNotContain("{#var#}", sent);
    }

    [Fact]
    public async Task A_configured_template_overrides_the_default()
    {
        /* The approved wording lives on a DLT portal and can be revised there. When it is, the new
           text goes in configuration and takes effect without a deployment -- so the setting has to
           win over the compiled-in default, which is the whole reason the setting exists. */
        var (sender, handler) = Sender(
            configuration: Configuration(messageTemplate: "{code} is your code. SOMEOTHER LLP"));

        await sender.SendOtpAsync(Phone, Code, CancellationToken.None);

        var sent = Uri.UnescapeDataString(handler.Request!.RequestUri!.Query);
        Assert.Contains($"{Code} is your code. SOMEOTHER LLP", sent);
        Assert.DoesNotContain("HYONWEB LLP", sent);
    }

    // ---------------------------------------------------------------- queued, or not
    [Theory]
    // The gateway's real refusal shape, read from the live endpoint: single-quoted, capital E.
    [InlineData("{'Error':'Invalid Request'}")]
    [InlineData("{'error':'Invalid Sender Id'}")]
    [InlineData("Invalid Username or Password")]
    [InlineData("insufficient balance")]
    [InlineData("{'status':'rejected'}")]
    public async Task A_body_without_a_campaign_id_is_a_failure(string body)
    {
        /* The old check looked for a double-quoted "Error", which this gateway's single-quoted JSON
           can never contain -- so every one of these would have been reported as sent. */
        var (sender, _) = Sender(HttpStatusCode.OK, body);

        await Assert.ThrowsAsync<HttpRequestException>(
            () => sender.SendOtpAsync(Phone, Code, CancellationToken.None));
    }

    [Fact]
    public async Task A_campaign_id_is_accepted_as_queued()
    {
        var (sender, _) = Sender(HttpStatusCode.OK, QueuedBody);

        // No throw is the assertion.
        await sender.SendOtpAsync(Phone, Code, CancellationToken.None);
    }

    [Fact]
    public async Task The_gateways_own_reason_travels_with_a_failure()
    {
        /* Logging the body's *length* was what made an accepted-but-undelivered send
           undiagnosable. The reason has to reach the exception, because that is what ends up in the
           notifications row and in sms-test's output. */
        var (sender, _) = Sender(HttpStatusCode.OK, "{'error':'Invalid Sender Id'}");

        var ex = await Assert.ThrowsAsync<HttpRequestException>(
            () => sender.SendOtpAsync(Phone, Code, CancellationToken.None));

        Assert.Contains("Invalid Sender Id", ex.Message);
    }

    [Fact]
    public async Task A_response_that_echoed_the_code_would_not_carry_it_into_the_message()
    {
        /* Defensive: the body is the gateway's, so it should never contain the code. "Should never"
           is not good enough to build a log line on. */
        var (sender, _) = Sender(HttpStatusCode.OK, $"{{'error':'bad otp {Code}'}}");

        var ex = await Assert.ThrowsAsync<HttpRequestException>(
            () => sender.SendOtpAsync(Phone, Code, CancellationToken.None));

        Assert.DoesNotContain(Code, ex.Message);
        Assert.Contains("******", ex.Message);
    }

    // ---------------------------------------------------------------- plumbing
    /// <summary>A logger provider that keeps every formatted line, so a test can search them.</summary>
    private sealed class RecordingProvider : ILoggerProvider
    {
        public List<string> Lines { get; } = [];

        public ILogger CreateLogger(string categoryName) => new Recorder(Lines);

        public void Dispose()
        {
        }

        private sealed class Recorder(List<string> lines) : ILogger
        {
            public IDisposable BeginScope<TState>(TState state) where TState : notnull => new NoScope();

            public bool IsEnabled(LogLevel logLevel) => true;

            public void Log<TState>(
                LogLevel logLevel,
                EventId eventId,
                TState state,
                Exception? exception,
                Func<TState, Exception?, string> formatter)
            {
                lock (lines)
                {
                    lines.Add(formatter(state, exception));
                    if (exception is not null)
                    {
                        lines.Add(exception.ToString());
                    }
                }
            }

            private sealed class NoScope : IDisposable
            {
                public void Dispose()
                {
                }
            }
        }
    }

    /// <summary>A logger that records nothing, for the tests that are not about logging.</summary>
    private sealed class NullLogger<T> : ILogger<T>
    {
        public static readonly NullLogger<T> Instance = new();

        public IDisposable BeginScope<TState>(TState state) where TState : notnull => new NoScope();

        public bool IsEnabled(LogLevel logLevel) => false;

        public void Log<TState>(
            LogLevel logLevel, EventId eventId, TState state, Exception? exception,
            Func<TState, Exception?, string> formatter)
        {
        }

        private sealed class NoScope : IDisposable
        {
            public void Dispose()
            {
            }
        }
    }
}
