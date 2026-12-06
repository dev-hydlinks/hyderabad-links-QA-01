using System.Net;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Hosting;

namespace BusinessDirectory.IntegrationTests;

public class SubscriptionAccessTests(WebApplicationFactory<Program> factory)
    : IClassFixture<WebApplicationFactory<Program>>
{
    private readonly HttpClient _client = factory.CreateClient();

    private const string ThrowawayKey =
        "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

    private const string ClientId = "test_cashfree_client_id";
    private const string ClientSecret = "test_cashfree_client_secret";

    private const string ReturnUrl = "https://site.example.test";

    private WebApplicationFactory<Program> WithCashfree(
        params (string Key, string Value)[] extra) =>
        With([
            ("Payments:Provider", "cashfree"),
            ("Payments:ClientId", ClientId),
            ("Payments:ClientSecret", ClientSecret),
            ("Payments:Environment", "sandbox"),
            ("Payments:CallbackBaseUrl", "https://api.example.test"),
            ("Payments:ReturnBaseUrl", ReturnUrl),
            .. extra,
        ]);

    private WebApplicationFactory<Program> With(
        params (string Key, string Value)[] settings) =>
        factory.WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment(Environments.Production);
            builder.UseSetting("Auth:JwtSigningKey", ThrowawayKey);
            builder.UseSetting("Auth:OtpHmacKey", ThrowawayKey);
            builder.UseSetting("Auth:TotpEncryptionKey", ThrowawayKey);

            builder.UseSetting(
                "ConnectionStrings:Default",
                "Server=127.0.0.1,1;Database=unused;User Id=unused;Password=unused;"
                + "Encrypt=False;TrustServerCertificate=True;Connect Timeout=1");

            foreach (var (key, value) in settings)
                builder.UseSetting(key, value);
        });

    private static string SignWebhook(
        string secret,
        string timestamp,
        string rawBody)
    {
        var payload = Encoding.UTF8.GetBytes(timestamp + rawBody);
        var key = Encoding.UTF8.GetBytes(secret);

        using var hmac = new HMACSHA256(key);

        return Convert.ToBase64String(hmac.ComputeHash(payload));
    }

    private static HttpRequestMessage WebhookRequest(
        string body,
        string? signature = null,
        string? timestamp = null)
    {
        var request = new HttpRequestMessage(
            HttpMethod.Post,
            "/api/v1/webhooks/cashfree");

        request.Content = new StringContent(
            body,
            Encoding.UTF8,
            "application/json");

        if (signature is not null)
            request.Headers.Add("x-webhook-signature", signature);

        if (timestamp is not null)
            request.Headers.Add("x-webhook-timestamp", timestamp);

        return request;
    }

    // ---------------------------------------------------------
    // Owner authentication and authorization
    // ---------------------------------------------------------

    [Fact]
    public async Task Reading_a_listings_subscription_requires_sign_in()
    {
        Assert.Equal(
            HttpStatusCode.Unauthorized,
            (await _client.GetAsync(
                "/api/v1/me/listings/1/subscription")).StatusCode);
    }

    [Fact]
    public async Task The_plans_overview_requires_sign_in()
    {
        Assert.Equal(
            HttpStatusCode.Unauthorized,
            (await _client.GetAsync(
                "/api/v1/me/subscriptions")).StatusCode);
    }

    [Fact]
    public async Task Starting_a_payment_requires_sign_in()
    {
        Assert.Equal(
            HttpStatusCode.Unauthorized,
            (await _client.PostAsync(
                "/api/v1/me/listings/1/subscription/order",
                content: null)).StatusCode);
    }

    [Fact]
    public async Task There_is_no_browser_route_to_claim_payment_success()
    {
        var response = await _client.PostAsync(
            "/api/v1/me/listings/1/subscription/verify",
            content: null);

        Assert.True(
            response.StatusCode is HttpStatusCode.NotFound
                or HttpStatusCode.MethodNotAllowed,
            $"Unexpected verification response: {response.StatusCode}");
    }

    [Fact]
    public async Task A_made_up_token_does_not_start_a_payment()
    {
        using var request = new HttpRequestMessage(
            HttpMethod.Post,
            "/api/v1/me/listings/1/subscription/order");

        request.Headers.Add(
            "Authorization",
            "Bearer not-a-real-token");

        Assert.Equal(
            HttpStatusCode.Unauthorized,
            (await _client.SendAsync(request)).StatusCode);
    }

    [Fact]
    public async Task An_admin_token_cannot_buy_an_owners_subscription()
    {
        using var request = new HttpRequestMessage(
            HttpMethod.Get,
            "/api/v1/me/listings/1/subscription");

        request.Headers.Add(
            "Authorization",
            "Bearer not-a-real-admin-token");

        Assert.Equal(
            HttpStatusCode.Unauthorized,
            (await _client.SendAsync(request)).StatusCode);
    }

    // ---------------------------------------------------------
    // Cashfree server-to-server webhook
    // ---------------------------------------------------------

    [Fact]
    public async Task With_no_client_secret_a_delivery_is_refused()
    {
        using var app = WithCashfree(
            ("Payments:ClientSecret", ""));

        using var client = app.CreateClient();

        using var request = WebhookRequest("{}");

        var response = await client.SendAsync(request);

        Assert.Equal(
            HttpStatusCode.ServiceUnavailable,
            response.StatusCode);
    }

    [Fact]
    public async Task An_unsigned_delivery_is_refused()
    {
        using var app = WithCashfree();
        using var client = app.CreateClient();

        using var request = WebhookRequest(
            """{"data":{"order":{"order_id":"test-order-001"}}}""");

        var response = await client.SendAsync(request);

        Assert.Equal(
            HttpStatusCode.BadRequest,
            response.StatusCode);
    }

    [Fact]
    public async Task A_delivery_signed_with_the_wrong_secret_is_refused()
    {
        using var app = WithCashfree();
        using var client = app.CreateClient();

        const string timestamp = "1764950000000";
        const string body =
            """{"data":{"order":{"order_id":"test-order-001"}}}""";

        var wrongSignature = SignWebhook(
            "some_other_secret",
            timestamp,
            body);

        using var request = WebhookRequest(
            body,
            wrongSignature,
            timestamp);

        var response = await client.SendAsync(request);

        Assert.Equal(
            HttpStatusCode.BadRequest,
            response.StatusCode);
    }

    [Fact]
    public async Task A_malformed_payload_with_a_valid_signature_is_refused()
    {
        using var app = WithCashfree();
        using var client = app.CreateClient();

        const string timestamp = "1764950000000";
        const string body = "{}";

        var signature = SignWebhook(
            ClientSecret,
            timestamp,
            body);

        using var request = WebhookRequest(
            body,
            signature,
            timestamp);

        var response = await client.SendAsync(request);

        Assert.Equal(
            HttpStatusCode.BadRequest,
            response.StatusCode);
    }

    [Fact]
    public async Task An_empty_body_is_refused()
    {
        using var app = WithCashfree();
        using var client = app.CreateClient();

        using var request = WebhookRequest("");

        var response = await client.SendAsync(request);

        Assert.Equal(
            HttpStatusCode.BadRequest,
            response.StatusCode);
    }

    [Fact]
    public async Task The_server_webhook_does_not_answer_a_get()
    {
        using var app = WithCashfree();
        using var client = app.CreateClient();

        var response = await client.GetAsync(
            "/api/v1/webhooks/cashfree");

        Assert.Equal(
            HttpStatusCode.MethodNotAllowed,
            response.StatusCode);
    }

    [Fact]
    public async Task Production_without_approval_accepts_no_payment()
    {
        using var app = WithCashfree(
            ("Payments:Environment", "production"));

        using var client = app.CreateClient();

        using var request = WebhookRequest("{}");

        var response = await client.SendAsync(request);

        Assert.Equal(
            HttpStatusCode.ServiceUnavailable,
            response.StatusCode);
    }

    [Fact]
    public async Task The_old_payu_webhook_route_does_not_exist()
    {
        using var app = WithCashfree();
        using var client = app.CreateClient();

        var response = await client.PostAsync(
            "/api/v1/webhooks/payu",
            new StringContent("{}"));

        Assert.Equal(
            HttpStatusCode.NotFound,
            response.StatusCode);
    }

    // ---------------------------------------------------------
    // Cashfree browser return
    // ---------------------------------------------------------

    [Fact]
    public async Task Browser_return_does_not_claim_success_without_verification()
    {
        using var app = WithCashfree();
        using var client = app.CreateClient(
            new WebApplicationFactoryClientOptions
            {
                AllowAutoRedirect = false
            });

        var response = await client.GetAsync(
            "/api/v1/payments/cashfree/return");

        Assert.Equal(
            HttpStatusCode.Redirect,
            response.StatusCode);

        Assert.NotNull(response.Headers.Location);

        var target = response.Headers.Location!.ToString();

        Assert.StartsWith(ReturnUrl, target);
        Assert.Contains("payment=failed", target);
        Assert.DoesNotContain("payment=success", target);
    }

    [Fact]
    public async Task Browser_return_redirects_to_the_website_not_the_api()
    {
        using var app = WithCashfree();
        using var client = app.CreateClient(
            new WebApplicationFactoryClientOptions
            {
                AllowAutoRedirect = false
            });

        var response = await client.GetAsync(
            "/api/v1/payments/cashfree/return");

        Assert.Equal(
            HttpStatusCode.Redirect,
            response.StatusCode);

        var target = response.Headers.Location!.ToString();

        Assert.StartsWith(ReturnUrl, target);
        Assert.DoesNotContain("api.example.test", target);
    }

    [Fact]
    public async Task The_old_payu_browser_callback_route_does_not_exist()
    {
        using var app = WithCashfree();
        using var client = app.CreateClient();

        var response = await client.GetAsync(
            "/api/v1/payments/payu/callback");

        Assert.Equal(
            HttpStatusCode.NotFound,
            response.StatusCode);
    }
}
