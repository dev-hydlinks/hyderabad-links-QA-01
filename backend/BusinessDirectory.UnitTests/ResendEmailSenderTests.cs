using System.Net;
using System.Text.Json;
using BusinessDirectory.Api.Notifications;
using Microsoft.Extensions.Logging.Abstractions;

namespace BusinessDirectory.UnitTests;

// Resend has never been sent a real message from this project. What these tests can establish
// without one is the part that is ours: that a half-configuration is reported as not configured
// rather than attempted, that the request carries what Resend's API expects, that the key travels as
// a bearer token, and that a refusal throws with the reason rather than passing silently. Whether
// Resend then accepts the message is not something a test here can know.
public class ResendEmailSenderTests
{
    private static EmailSettings Settings(string? key = "re_test_key", string? from = "no-reply@example.com",
                                          string? replyTo = null) =>
        new("resend", key, from, replyTo, "https://example.com");

    private static EmailMessage Message() =>
        new("owner@example.com", "New enquiry for Ravi Kumar Plumbing", "Plain text body", "<p>HTML body</p>");

    /// <summary>
    /// Captures every request instead of sending it, and answers with whatever the test wants.
    ///
    /// It counts attempts as well as keeping the last one, because the retry behaviour is only
    /// observable as "how many times did it ask".
    /// </summary>
    private sealed class CapturingHandler(HttpStatusCode status, string body) : HttpMessageHandler
    {
        private readonly List<string> idempotencyKeys = [];

        public HttpRequestMessage? Request { get; private set; }
        public string? RequestBody { get; private set; }
        public int Attempts { get; private set; }

        /// <summary>Set to throw instead of answering, for the network-failure cases.</summary>
        public Func<Exception>? Throw { get; set; }

        public IReadOnlyList<string> IdempotencyKeys => idempotencyKeys;

        protected override async Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Attempts++;
            Request = request;
            RequestBody = request.Content is null ? null : await request.Content.ReadAsStringAsync(cancellationToken);
            idempotencyKeys.Add(
                request.Headers.TryGetValues("Idempotency-Key", out var values)
                    ? string.Join(",", values)
                    : "(none)");

            if (Throw is not null)
            {
                throw Throw();
            }

            return new HttpResponseMessage(status) { Content = new StringContent(body) };
        }
    }

    private static (ResendEmailSender Sender, CapturingHandler Handler) Build(
        EmailSettings settings,
        HttpStatusCode status = HttpStatusCode.OK,
        string body = """{"id":"abc-123"}""",
        ResendRetryPolicy? retry = null)
    {
        var handler = new CapturingHandler(status, body);
        var sender = new ResendEmailSender(
            // No retry unless a test asks for it: the other tests are asserting one response, and a
            // test that really waits between attempts is a test nobody runs.
            new HttpClient(handler), settings, retry ?? ResendRetryPolicy.None,
            NullLogger<ResendEmailSender>.Instance);
        return (sender, handler);
    }

    /// <summary>Three attempts with no waiting, so the retry path is testable in microseconds.</summary>
    private static ResendRetryPolicy Immediate => new(3, TimeSpan.Zero);

    [Fact]
    public void A_key_and_a_from_address_together_count_as_configured() =>
        Assert.True(Build(Settings()).Sender.IsConfigured);

    [Theory]
    [InlineData(null, "no-reply@example.com")]
    [InlineData("re_test_key", null)]
    [InlineData(null, null)]
    [InlineData("   ", "no-reply@example.com")]
    public void Half_a_configuration_is_not_configured(string? key, string? from) =>
        // Reporting "configured" here would make a caller skip its own fallback and then fail anyway.
        Assert.False(Build(Settings(key, from)).Sender.IsConfigured);

    [Fact]
    public async Task Sending_without_configuration_throws_rather_than_returning_quietly()
    {
        var (sender, handler) = Build(Settings(key: null));

        await Assert.ThrowsAsync<InvalidOperationException>(() => sender.SendAsync(Message(), default));
        Assert.Null(handler.Request);   // and nothing was sent
    }

    [Fact]
    public async Task The_request_carries_what_Resend_expects()
    {
        var (sender, handler) = Build(Settings(replyTo: "hello@example.com"));

        await sender.SendAsync(Message(), default);

        Assert.NotNull(handler.Request);
        Assert.Equal(HttpMethod.Post, handler.Request!.Method);
        Assert.Equal("https://api.resend.com/emails", handler.Request.RequestUri!.ToString());
        Assert.Equal("Bearer", handler.Request.Headers.Authorization!.Scheme);
        Assert.Equal("re_test_key", handler.Request.Headers.Authorization.Parameter);

        using var sent = JsonDocument.Parse(handler.RequestBody!);
        var root = sent.RootElement;
        Assert.Equal("no-reply@example.com", root.GetProperty("from").GetString());
        Assert.Equal("owner@example.com", root.GetProperty("to")[0].GetString());
        Assert.Equal("New enquiry for Ravi Kumar Plumbing", root.GetProperty("subject").GetString());
        Assert.Equal("Plain text body", root.GetProperty("text").GetString());
        Assert.Equal("<p>HTML body</p>", root.GetProperty("html").GetString());
        Assert.Equal("hello@example.com", root.GetProperty("reply_to")[0].GetString());
    }

    [Fact]
    public async Task No_reply_to_is_left_out_of_the_request_entirely()
    {
        // Sending reply_to: null would have Resend either reject it or strip it; leaving the field
        // out is the documented way to say "no reply-to".
        var (sender, handler) = Build(Settings());

        await sender.SendAsync(Message(), default);

        using var sent = JsonDocument.Parse(handler.RequestBody!);
        Assert.False(sent.RootElement.TryGetProperty("reply_to", out _));
    }

    [Fact]
    public async Task A_refusal_throws_and_carries_the_status_and_the_reason()
    {
        var (sender, _) = Build(
            Settings(),
            HttpStatusCode.UnprocessableEntity,
            """{"message":"The example.com domain is not verified."}""");

        var error = await Assert.ThrowsAsync<InvalidOperationException>(() => sender.SendAsync(Message(), default));

        Assert.Contains("422", error.Message);
        Assert.Contains("not verified", error.Message);
    }

    [Fact]
    public async Task A_refusal_does_not_leak_the_api_key()
    {
        var (sender, _) = Build(Settings(), HttpStatusCode.Unauthorized, """{"message":"Invalid API key"}""");

        var error = await Assert.ThrowsAsync<InvalidOperationException>(() => sender.SendAsync(Message(), default));

        Assert.DoesNotContain("re_test_key", error.Message);
    }

    [Fact]
    public async Task An_enormous_error_body_is_truncated()
    {
        // A provider outage can answer with an HTML error page; that must not become a megabyte of
        // log line or notification row.
        var (sender, _) = Build(Settings(), HttpStatusCode.BadGateway, new string('x', 10_000));

        var error = await Assert.ThrowsAsync<InvalidOperationException>(() => sender.SendAsync(Message(), default));

        Assert.True(error.Message.Length < 800, $"message was {error.Message.Length} characters");
    }

    [Fact]
    public async Task A_success_with_no_id_in_the_body_still_counts_as_sent() =>
        // Resend returns an id; if a future response shape omits it that is not a delivery failure,
        // and treating it as one would record a sent message as failed.
        await Build(Settings(), HttpStatusCode.OK, "{}").Sender.SendAsync(Message(), default);

    // ------------------------------------------------------------------ what must not be sent
    [Theory]
    [InlineData("not-an-address")]
    [InlineData("two@addresses.com, other@example.com")]
    [InlineData("ok@example.com\nBcc: someone@example.com")]
    public async Task A_from_address_that_is_not_one_address_stops_the_send(string from)
    {
        /* The From address comes from configuration, so a stray newline in an App Service settings
           box would otherwise be posted straight into the provider's JSON -- and a newline in an
           address is how an extra header travels. */
        var (sender, handler) = Build(Settings(from: from));

        await Assert.ThrowsAsync<InvalidOperationException>(() => sender.SendAsync(Message(), default));

        Assert.Equal(0, handler.Attempts);
    }

    [Fact]
    public async Task A_reply_to_that_is_not_an_address_stops_the_send()
    {
        var (sender, handler) = Build(Settings(replyTo: "hello@example.com\r\nBcc: x@example.com"));

        await Assert.ThrowsAsync<InvalidOperationException>(() => sender.SendAsync(Message(), default));

        Assert.Equal(0, handler.Attempts);
    }

    [Fact]
    public async Task A_recipient_that_is_not_an_address_stops_the_send()
    {
        var (sender, handler) = Build(Settings());

        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            sender.SendAsync(Message() with { To = "owner@example.com\nBcc: x@example.com" }, default));

        Assert.Equal(0, handler.Attempts);
    }

    [Fact]
    public async Task The_recipient_is_normalised_on_the_way_out()
    {
        var (sender, handler) = Build(Settings());

        await sender.SendAsync(Message() with { To = "  OWNER@Example.COM " }, default);

        using var sent = JsonDocument.Parse(handler.RequestBody!);
        Assert.Equal("owner@example.com", sent.RootElement.GetProperty("to")[0].GetString());
    }

    // ------------------------------------------------------------------ duplicate protection
    [Fact]
    public async Task An_idempotency_key_travels_as_the_header_the_provider_documents()
    {
        // This is what stops a retried request becoming a second email, and it is what makes the
        // retry policy below safe to have at all.
        var (sender, handler) = Build(Settings());

        await sender.SendAsync(Message() with { IdempotencyKey = "hl-notification-4321" }, default);

        Assert.Equal(["hl-notification-4321"], handler.IdempotencyKeys);
    }

    [Fact]
    public async Task No_key_means_no_header_rather_than_an_empty_one()
    {
        var (sender, handler) = Build(Settings());

        await sender.SendAsync(Message(), default);

        Assert.Equal(["(none)"], handler.IdempotencyKeys);
    }

    [Fact]
    public async Task Every_retry_of_one_message_carries_the_same_key()
    {
        // Three requests with three different keys would be three emails. The whole point is that
        // they are one.
        var (sender, handler) = Build(
            Settings(), HttpStatusCode.ServiceUnavailable, "upstream down", Immediate);

        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            sender.SendAsync(Message() with { IdempotencyKey = "hl-notification-9" }, default));

        Assert.Equal(3, handler.Attempts);
        Assert.All(handler.IdempotencyKeys, key => Assert.Equal("hl-notification-9", key));
    }

    // ------------------------------------------------------------------ retrying
    [Theory]
    [InlineData(HttpStatusCode.TooManyRequests)]
    [InlineData(HttpStatusCode.InternalServerError)]
    [InlineData(HttpStatusCode.BadGateway)]
    [InlineData(HttpStatusCode.ServiceUnavailable)]
    public async Task A_rate_limit_or_a_provider_fault_is_tried_again(HttpStatusCode status)
    {
        var (sender, handler) = Build(Settings(), status, "busy", Immediate);

        await Assert.ThrowsAsync<InvalidOperationException>(() => sender.SendAsync(Message(), default));

        Assert.Equal(3, handler.Attempts);
    }

    [Theory]
    [InlineData(HttpStatusCode.Unauthorized)]
    [InlineData(HttpStatusCode.Forbidden)]
    [InlineData(HttpStatusCode.UnprocessableEntity)]
    [InlineData(HttpStatusCode.BadRequest)]
    public async Task A_refusal_is_not_tried_again(HttpStatusCode status)
    {
        /* An unverified domain, a bad key or a recipient the account may not write to will refuse
           identically a second time. Retrying would turn one honest failure into three and delay the
           notification row that says so. */
        var (sender, handler) = Build(Settings(), status, """{"message":"no"}""", Immediate);

        await Assert.ThrowsAsync<InvalidOperationException>(() => sender.SendAsync(Message(), default));

        Assert.Equal(1, handler.Attempts);
    }

    [Fact]
    public async Task A_network_failure_is_tried_again_and_then_reported()
    {
        var (sender, handler) = Build(Settings(), retry: Immediate);
        handler.Throw = () => new HttpRequestException("connection refused");

        var error = await Assert.ThrowsAsync<InvalidOperationException>(() =>
            sender.SendAsync(Message(), default));

        Assert.Equal(3, handler.Attempts);
        Assert.Contains("could not be reached", error.Message);
    }

    [Fact]
    public async Task The_callers_own_cancellation_is_not_retried()
    {
        // Retrying a request the caller has abandoned is just waiting.
        var (sender, handler) = Build(Settings(), retry: Immediate);
        using var cancelled = new CancellationTokenSource();
        await cancelled.CancelAsync();

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            sender.SendAsync(Message(), cancelled.Token));

        Assert.True(handler.Attempts <= 1, $"it attempted {handler.Attempts} times");
    }

    [Fact]
    public void The_default_policy_backs_off_rather_than_hammering()
    {
        var policy = ResendRetryPolicy.Default;

        Assert.Equal(3, policy.MaxAttempts);
        Assert.Equal(policy.FirstDelay, policy.DelayBefore(2));
        Assert.Equal(policy.FirstDelay * 2, policy.DelayBefore(3));
    }
}
