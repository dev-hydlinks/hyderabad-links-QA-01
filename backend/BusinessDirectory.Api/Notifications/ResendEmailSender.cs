using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Serialization;

namespace BusinessDirectory.Api.Notifications;

/// <summary>
/// How many times one message may be put to Resend, and how long to wait between tries.
///
/// <para>
/// A singleton rather than a constant so a test can set the delay to zero: a retry test that really
/// waits is a test nobody runs. The defaults are deliberately small — three attempts over about two
/// seconds. This is a request a person is waiting behind, not a background queue, and the
/// notifications table already makes a give-up visible.
/// </para>
/// </summary>
/// <param name="MaxAttempts">Including the first. 1 disables retrying.</param>
/// <param name="FirstDelay">Before the second attempt; doubled before each one after that.</param>
public sealed record ResendRetryPolicy(int MaxAttempts = 3, TimeSpan FirstDelay = default)
{
    public static readonly ResendRetryPolicy Default = new(3, TimeSpan.FromMilliseconds(400));

    /// <summary>No waiting and no second try, for a test that is asserting the first response.</summary>
    public static readonly ResendRetryPolicy None = new(1, TimeSpan.Zero);

    public TimeSpan DelayBefore(int attempt) =>
        FirstDelay <= TimeSpan.Zero
            ? TimeSpan.Zero
            // attempt 2 waits FirstDelay, attempt 3 waits twice that, and so on.
            : FirstDelay * Math.Pow(2, attempt - 2);
}

/// <summary>
/// Sends email through Resend's HTTP API (decision D14).
///
/// **Nothing here has sent a real message from this repository.** It is written against Resend's
/// documented `POST /emails` contract so that it works the moment a key and a verified From address
/// are set, but the integration is not claimed to work until a real email has gone out and been
/// received. Until then `Notifier` records every attempt, and a failure is a `failed` notification
/// row rather than a silent loss.
///
/// No SDK. One POST with a bearer token does not justify a dependency, and `AddHttpClient` already
/// gives the pooling and timeout handling an SDK would bring.
///
/// Three things it does that are easy to get wrong:
///
///   * **It sends an `Idempotency-Key`** when the caller supplies one, which Resend uses to collapse
///     a repeated request into the first one's result for 24 hours. That is what makes the retrying
///     below safe: a request that was accepted but whose response was lost cannot become a second
///     email.
///   * **It retries only what is worth retrying** — 429, 5xx and a network failure — and never a 4xx,
///     because an unverified domain or a malformed address will refuse exactly the same way again.
///   * **It never swallows a failure.** A refusal throws, carrying the status and Resend's own
///     message, because the point of the notifications table is that a message nobody received is
///     visible as such. The exception message never includes the API key.
/// </summary>
public sealed class ResendEmailSender(
    HttpClient client,
    EmailSettings settings,
    ResendRetryPolicy retry,
    ILogger<ResendEmailSender> logger) : IEmailSender
{
    private const string Endpoint = "https://api.resend.com/emails";

    /// <summary>
    /// Both are required: a key with no verified From address cannot send, and an address with no key
    /// cannot authenticate. Reporting "configured" on half a configuration would make the caller
    /// skip its own fallback and then fail anyway.
    /// </summary>
    public bool IsConfigured =>
        !string.IsNullOrWhiteSpace(settings.ApiKey) && !string.IsNullOrWhiteSpace(settings.FromAddress);

    public async Task SendAsync(EmailMessage message, CancellationToken cancellationToken)
    {
        if (!IsConfigured)
        {
            // The same shape of failure as UnconfiguredEmailSender, so a half-configured deployment
            // behaves like an unconfigured one instead of failing in some third way.
            throw new InvalidOperationException(
                "Resend is selected but Email:ApiKey and/or Email:FromAddress are not configured.");
        }

        /* The From address is checked here rather than trusted. It comes from configuration, so a
           stray newline in an App Service settings box would otherwise be posted straight into the
           provider's JSON — and the whole reason EmailAddress refuses whitespace is that a newline in
           an address is how an extra header travels. Refusing now also turns "somebody typed the
           address wrong" into one clear notification row instead of a 422 nobody can read. */
        if (!EmailAddress.TryNormalize(settings.FromAddress, out var from))
        {
            throw new InvalidOperationException(
                "Email:FromAddress is not a valid address, so nothing was sent. Set it to a single "
                + "address on a domain verified with the provider.");
        }

        string? replyTo = null;
        if (!string.IsNullOrWhiteSpace(settings.ReplyTo) && !EmailAddress.TryNormalize(settings.ReplyTo, out replyTo))
        {
            throw new InvalidOperationException(
                "Email:ReplyTo is set but is not a valid address, so nothing was sent.");
        }

        if (!EmailAddress.TryNormalize(message.To, out var to))
        {
            throw new InvalidOperationException(
                $"The recipient of \"{message.Subject}\" is not an address this API will send to.");
        }

        var payload = new ResendRequest(
            From: from,
            // Resend takes an array; this project never sends to more than one person at a time,
            // which is also why EmailMessage.To is a single address.
            To: [to],
            Subject: message.Subject,
            Text: message.TextBody,
            Html: message.HtmlBody,
            ReplyTo: replyTo is null ? null : [replyTo]);

        InvalidOperationException? lastTransientFailure = null;

        for (var attempt = 1; attempt <= Math.Max(1, retry.MaxAttempts); attempt++)
        {
            if (attempt > 1)
            {
                var wait = retry.DelayBefore(attempt);
                if (wait > TimeSpan.Zero)
                {
                    await Task.Delay(wait, cancellationToken);
                }
            }

            var outcome = await AttemptAsync(payload, message.IdempotencyKey, attempt, cancellationToken);
            if (outcome.Succeeded)
            {
                return;
            }

            if (!outcome.WorthRetrying)
            {
                throw outcome.Failure!;
            }

            lastTransientFailure = outcome.Failure;
            logger.LogWarning(
                "Resend did not accept the message on attempt {Attempt} of {MaxAttempts}. {Reason}",
                attempt, retry.MaxAttempts, outcome.Failure!.Message);
        }

        // Out of attempts. The last transient reason is the useful one for the notification row.
        throw lastTransientFailure!;
    }

    /// <summary>What one attempt produced: sent, refused for good, or worth another try.</summary>
    private readonly record struct Attempt(bool Succeeded, bool WorthRetrying, InvalidOperationException? Failure)
    {
        public static readonly Attempt Sent = new(true, false, null);

        public static Attempt Refused(InvalidOperationException failure) => new(false, false, failure);

        public static Attempt Transient(InvalidOperationException failure) => new(false, true, failure);
    }

    private async Task<Attempt> AttemptAsync(
        ResendRequest payload, string? idempotencyKey, int attempt, CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, Endpoint)
        {
            Content = JsonContent.Create(payload),
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", settings.ApiKey);

        /* Resend's documented header for "this is the same message I sent you a moment ago". It is
           what makes the retry above safe, and it is also the backstop for the duplicate protection
           in the database: two deliveries of one notification row carry one key, so even if both
           reach Resend only the first becomes an email. */
        if (!string.IsNullOrWhiteSpace(idempotencyKey))
        {
            request.Headers.TryAddWithoutValidation("Idempotency-Key", idempotencyKey);
        }

        HttpResponseMessage response;
        try
        {
            response = await client.SendAsync(request, cancellationToken);
        }
        catch (Exception ex) when (ex is HttpRequestException
                                      || (ex is TaskCanceledException && !cancellationToken.IsCancellationRequested))
        {
            /* A connection that never opened, or our own timeout. Worth one more try: it says
               nothing about whether Resend would accept the message. The caller's own cancellation
               is excluded, because retrying a request the caller has abandoned is just waiting.

               Only the exception type and its message, never the request: the bearer token is on it. */
            return Attempt.Transient(new InvalidOperationException(
                $"Resend could not be reached on attempt {attempt} ({ex.GetType().Name}: {ex.Message})."));
        }

        using (response)
        {
            if (response.IsSuccessStatusCode)
            {
                // The id is what makes a delivery traceable in Resend's own dashboard later.
                var accepted = await response.Content.ReadFromJsonAsync<ResendResponse>(cancellationToken);
                logger.LogInformation(
                    "Email accepted by Resend. Subject: {Subject} | provider id: {Id}",
                    payload.Subject, accepted?.Id ?? "(none returned)");
                return Attempt.Sent;
            }

            // Resend explains refusals (an unverified domain, a malformed address) in the body, and
            // that explanation is the useful part of the notification row. Read it, but cap it: an
            // unexpected HTML error page should not become a megabyte of log.
            var body = await ReadShortBody(response, cancellationToken);
            var failure = new InvalidOperationException(
                $"Resend refused the message ({(int)response.StatusCode} {response.ReasonPhrase}). {body}".TrimEnd());

            /* 429 is Resend's rate limit — it publishes a low per-second ceiling, and two
               notifications landing together is an ordinary way to hit it. 5xx is theirs, not ours.
               Everything else is a refusal that would refuse again: an unverified sending domain, a
               bad key, a recipient the account may not write to. Retrying those would turn one
               honest failure into three identical ones and delay the notification row saying so. */
            var worthRetrying =
                (int)response.StatusCode == 429 || (int)response.StatusCode >= 500;

            return worthRetrying ? Attempt.Transient(failure) : Attempt.Refused(failure);
        }
    }

    private static async Task<string> ReadShortBody(HttpResponseMessage response, CancellationToken ct)
    {
        try
        {
            var body = await response.Content.ReadAsStringAsync(ct);
            return body.Length > 500 ? body[..500] : body;
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
        {
            return string.Empty;
        }
    }

    /// <summary>Resend's documented field names, which are snake_case for reply_to.</summary>
    private sealed record ResendRequest(
        [property: JsonPropertyName("from")] string From,
        [property: JsonPropertyName("to")] string[] To,
        [property: JsonPropertyName("subject")] string Subject,
        [property: JsonPropertyName("text")] string Text,
        [property: JsonPropertyName("html")] string Html,
        [property: JsonPropertyName("reply_to"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
        string[]? ReplyTo);

    private sealed record ResendResponse([property: JsonPropertyName("id")] string? Id);
}
