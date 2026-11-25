using Microsoft.Extensions.Logging;

namespace BusinessDirectory.Api.Auth;

public sealed class HyonwebSmsSender : ISmsSender
{
    private readonly HttpClient _httpClient;
    private readonly IConfiguration _configuration;
    private readonly ILogger<HyonwebSmsSender> _logger;

    public HyonwebSmsSender(
        HttpClient httpClient,
        IConfiguration configuration,
        ILogger<HyonwebSmsSender> logger)
    {
        _httpClient = httpClient;
        _configuration = configuration;
        _logger = logger;
    }

    public async Task SendOtpAsync(
        string phoneE164,
        string code,
        CancellationToken cancellationToken)
    {
        var apiKey = _configuration["Hyonweb:ApiKey"];
        var templateId = _configuration["Hyonweb:TemplateId"];

        /* The account username and the DLT-registered sender id (the "header"). These were hardcoded
           to "Hyonweb" and "HYONWB", which is the wrong shape of thing to hardcode twice over: the
           username belongs to one account, and the sender id must match a header registered on the
           operator's DLT portal for that account. Neither can be guessed, and getting the sender id
           wrong is invisible from here -- the gateway accepts the request, returns a campaign id and
           the operator drops the message, which is exactly the failure that sent us looking. */
        var username = _configuration["Hyonweb:Username"];
        var senderId = _configuration["Hyonweb:SenderId"];

        if (string.IsNullOrWhiteSpace(apiKey) ||
            string.IsNullOrWhiteSpace(templateId) ||
            string.IsNullOrWhiteSpace(username) ||
            string.IsNullOrWhiteSpace(senderId))
        {
            /* Named individually, because "not configured" over four settings is a guessing game.
               No value is echoed: the key is a secret and the others are identifying. */
            throw new InvalidOperationException(
                "HYONWEB is not fully configured. Missing: "
                + string.Join(", ", new[]
                {
                    string.IsNullOrWhiteSpace(username) ? "Hyonweb:Username" : null,
                    string.IsNullOrWhiteSpace(apiKey) ? "Hyonweb:ApiKey" : null,
                    string.IsNullOrWhiteSpace(senderId) ? "Hyonweb:SenderId" : null,
                    string.IsNullOrWhiteSpace(templateId) ? "Hyonweb:TemplateId" : null,
                }.Where(name => name is not null))
                + ".");
        }

        var mobile = phoneE164.StartsWith("+")
            ? phoneE164[1..]
            : phoneE164;

        /* The message text, which has to match the DLT-approved template for `templateid`
           **exactly** -- the operator compares them and silently drops anything that differs, down
           to a word or a full stop. So it is configuration, not a string literal in C#: the
           approved wording lives on a DLT portal, it can be revised there without a code change,
           and a brand name hardcoded in a sender class is the kind of thing that is wrong for
           months without anybody being able to see why.

           `{code}` is where the login code goes. The default below is the wording this adapter
           shipped with, kept so that setting nothing changes nothing. */
        var template = _configuration["Hyonweb:MessageTemplate"];
        if (string.IsNullOrWhiteSpace(template))
        {
            template = "Your HyderabadLinks verification code is {code}. Do not share it with anyone.";
        }

        var message = template.Replace("{code}", code, StringComparison.Ordinal);

        var parameters = new Dictionary<string, string>
        {
            ["username"] = username,
            ["apikey"] = apiKey,
            ["senderid"] = senderId,
            ["mobile"] = mobile,
            ["message"] = message,
            ["templateid"] = templateId
        };

        var query = string.Join("&",
            parameters.Select(p =>
                $"{Uri.EscapeDataString(p.Key)}={Uri.EscapeDataString(p.Value)}"));

        var requestUrl = $"https://smslogin.co/v3/api.php?{query}";

        using var request = new HttpRequestMessage(HttpMethod.Get, requestUrl);

        using var response = await _httpClient.SendAsync(
            request,
            cancellationToken);

        var responseBody = await response.Content.ReadAsStringAsync(
            cancellationToken);

        /* The gateway's own words, which are the only thing that distinguishes "queued" from "wrong
           sender id", "template not approved" and "no balance" -- all of which can arrive as an
           HTTP 200. Logging the body's *length* told us a reply existed and nothing about it, which
           is how an accepted-but-undelivered send became undiagnosable. Carried here for the same
           reason the previous provider's adapter carried it. */
        var reason = Describe(responseBody, code);

        _logger.LogInformation(
            "HYONWEB returned HTTP {StatusCode}. {Reason}", (int)response.StatusCode, reason);

        if (!response.IsSuccessStatusCode)
        {
            _logger.LogError(
                "HYONWEB SMS request failed with HTTP status {StatusCode}. {Reason}",
                (int)response.StatusCode, reason);

            throw new HttpRequestException(
                $"HYONWEB SMS request failed with HTTP status {(int)response.StatusCode}. {reason}".TrimEnd());
        }

        if (string.IsNullOrWhiteSpace(responseBody))
        {
            _logger.LogError("HYONWEB returned an empty response.");

            throw new HttpRequestException(
                "HYONWEB returned an empty response.");
        }

        /* Success is a campaign id, not the absence of the word "Error".

           An accepted send answers HTTP 200 with `{'campid':'281c7616288d69999240'}` -- observed,
           not assumed. Note the single quotes: the previous check looked for a double-quoted
           `"Error"`, which this gateway's JSON can never contain, so *every* refusal would have
           been read as a success. Requiring the thing that means "queued" is the safe way round,
           because the cost of the two mistakes is not symmetric: a false failure writes a
           `failed` row and answers 503, while a false success leaves somebody waiting for a code
           that is never coming. */
        if (!responseBody.Contains("campid", StringComparison.OrdinalIgnoreCase))
        {
            _logger.LogError("HYONWEB did not queue the message. {Reason}", reason);

            throw new HttpRequestException(
                $"HYONWEB did not queue the message. {reason}".TrimEnd());
        }

        _logger.LogInformation(
            "HYONWEB SMS request submitted for phone ending in {LastFour}.",
            mobile.Length >= 4 ? mobile[^4..] : mobile);
    }

    /// <summary>
    /// The gateway's reply, made safe to log: capped, and with the login code removed.
    /// </summary>
    /// <remarks>
    /// The redaction is defensive rather than a response to a known behaviour. This body is the
    /// gateway's, not ours, so it should never contain the code — but "should never" is not a thing
    /// to write a log line on when the alternative is a live OTP in the application log
    /// (CLAUDE.md). The cap is there so an unexpected HTML error page does not become a megabyte of
    /// log.
    /// </remarks>
    private static string Describe(string? responseBody, string code)
    {
        if (string.IsNullOrWhiteSpace(responseBody))
        {
            return "(empty response)";
        }

        var body = responseBody.Trim().ReplaceLineEndings(" ");
        if (body.Length > 500)
        {
            body = body[..500];
        }

        return body.Replace(code, "******", StringComparison.Ordinal);
    }
}
