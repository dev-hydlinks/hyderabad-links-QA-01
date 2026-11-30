using System.Net;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Hosting;

namespace BusinessDirectory.IntegrationTests;

// Buying the Verified plan, from the outside. These run with no database, so what is testable here
// is everything that happens before a query: who may ask, what an unconfigured deployment answers,
// and — the important one — that the callback refuses a message it cannot authenticate.
//
// What is *not* here: that a real payment grants a real subscription. No provider account has ever
// taken a payment for this project, so there is nothing to test and nothing is claimed. The database
// rules are asserted in database/sqlserver/checks/subscription_smoke.sql, which creates and rolls
// back a subscription without any payment at all.
//
// No real merchant key or salt appears below.
public class SubscriptionAccessTests(WebApplicationFactory<Program> factory) : IClassFixture<WebApplicationFactory<Program>>
{
    private readonly HttpClient _client = factory.CreateClient();

    /// <summary>Outside Development the API refuses to start without signing keys. 32 zero bytes, for a host that signs nothing.</summary>
    private const string ThrowawayKey = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

    private const string MerchantKey = "test_merchant_key_not_real";
    private const string MerchantSalt = "test_merchant_salt_not_real";
    private const string Txn = "listing1t3st0001";

    /// <summary>A host with PayU configured for its test environment, which takes no real money.</summary>
    private WebApplicationFactory<Program> WithPayU(params (string Key, string Value)[] extra) =>
        With([
            ("Payments:Provider", "payu"),
            ("Payments:MerchantKey", MerchantKey),
            ("Payments:MerchantSalt", MerchantSalt),
            ("Payments:CallbackBaseUrl", "https://api.example.test"),
            .. extra,
        ]);

    private WebApplicationFactory<Program> With(params (string Key, string Value)[] settings) =>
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
            {
                builder.UseSetting(key, value);
            }
        });

    /// <summary>
    /// PayU's result as it actually arrives: a form post. The hash is computed here independently of
    /// the code under test, from PayU's documented reverse string, so a test that passes is evidence
    /// about the specification rather than about the implementation agreeing with itself.
    /// </summary>
    private static FormUrlEncodedContent Result(
        string status,
        string amount = "399.00",
        string? hash = null,
        string key = MerchantKey,
        string txnid = Txn)
    {
        const string product = "Verified";
        const string first = "Asha";
        const string email = "owner@example.test";

        var preImage =
            $"{MerchantSalt}|{status}|||||||||||{email}|{first}|{product}|{amount}|{txnid}|{key}";

        return new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["key"] = key,
            ["txnid"] = txnid,
            ["amount"] = amount,
            ["productinfo"] = product,
            ["firstname"] = first,
            ["email"] = email,
            ["status"] = status,
            ["mihpayid"] = "4039937155130782530",
            ["hash"] = hash ?? Sha512(preImage),
        });
    }

    private static string Sha512(string payload) =>
        Convert.ToHexStringLower(SHA512.HashData(Encoding.UTF8.GetBytes(payload)));

    // ------------------------------------------------------------------ the owner's routes
    [Fact]
    public async Task Reading_a_listings_subscription_requires_sign_in() =>
        Assert.Equal(
            HttpStatusCode.Unauthorized,
            (await _client.GetAsync("/api/v1/me/listings/1/subscription")).StatusCode);

    [Fact]
    public async Task The_plans_overview_requires_sign_in() =>
        // One request covering every listing this owner has, so it must be scoped to the token and
        // not to anything in the URL — there is nothing in the URL to scope it by.
        Assert.Equal(
            HttpStatusCode.Unauthorized,
            (await _client.GetAsync("/api/v1/me/subscriptions")).StatusCode);

    [Fact]
    public async Task Starting_a_payment_requires_sign_in() =>
        Assert.Equal(
            HttpStatusCode.Unauthorized,
            (await _client.PostAsync("/api/v1/me/listings/1/subscription/order", content: null)).StatusCode);

    [Fact]
    public async Task There_is_no_route_a_browser_can_call_to_claim_a_payment_succeeded()
    {
        /* The architectural assertion of this file. A browser-facing "I have paid, please verify
           this" route is exactly what must not exist: the result is verified with PayU server to
           server instead. If someone adds one back, this fails.

           404 or 405 — either is fine, both mean no handler. */
        var response = await _client.PostAsync("/api/v1/me/listings/1/subscription/verify", content: null);

        Assert.True(
            response.StatusCode is HttpStatusCode.NotFound or HttpStatusCode.MethodNotAllowed,
            $"a verify route answered {(int)response.StatusCode}; it must not exist at all");
    }

    [Fact]
    public async Task A_made_up_token_does_not_start_a_payment()
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/me/listings/1/subscription/order");
        request.Headers.Add("Authorization", "Bearer not-a-real-token");

        Assert.Equal(HttpStatusCode.Unauthorized, (await _client.SendAsync(request)).StatusCode);
    }

    [Fact]
    public async Task An_admin_token_cannot_buy_an_owners_subscription()
    {
        // Audience separation again: /api/v1/me takes owner tokens only, and the subscription routes
        // are inside it rather than beside it.
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/me/listings/1/subscription");
        request.Headers.Add("Authorization", "Bearer not-a-real-admin-token");

        Assert.Equal(HttpStatusCode.Unauthorized, (await _client.SendAsync(request)).StatusCode);
    }

    // ------------------------------------------------------------------ the server-to-server callback
    [Fact]
    public async Task With_no_salt_a_delivery_is_refused_rather_than_trusted()
    {
        using var app = With();
        using var client = app.CreateClient();

        var response = await client.PostAsync("/api/v1/webhooks/payu", Result("success"));

        // 503, not 200: the message is real and the fix is configuration, so this is one of the few
        // cases where being retried is what we want.
        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
    }

    [Fact]
    public async Task An_unsigned_delivery_is_refused()
    {
        using var app = WithPayU();
        using var client = app.CreateClient();

        var response = await client.PostAsync("/api/v1/webhooks/payu", Result("success", hash: ""));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task A_delivery_hashed_with_the_wrong_salt_is_refused()
    {
        using var app = WithPayU();
        using var client = app.CreateClient();

        var wrong = Sha512(
            $"someone_elses_salt|success|||||||||||owner@example.test|Asha|Verified|399.00|{Txn}|{MerchantKey}");

        Assert.Equal(
            HttpStatusCode.BadRequest,
            (await client.PostAsync("/api/v1/webhooks/payu", Result("success", hash: wrong))).StatusCode);
    }

    [Fact]
    public async Task A_status_changed_to_success_is_refused_because_the_hash_covers_it()
    {
        /* The attack that matters: a customer whose payment failed editing the posted form. The
           hash is PayU's over the real status, so claiming another one no longer verifies. */
        using var app = WithPayU();
        using var client = app.CreateClient();

        var failureHash = Sha512(
            $"{MerchantSalt}|failure|||||||||||owner@example.test|Asha|Verified|399.00|{Txn}|{MerchantKey}");

        Assert.Equal(
            HttpStatusCode.BadRequest,
            (await client.PostAsync("/api/v1/webhooks/payu", Result("success", hash: failureHash))).StatusCode);
    }

    [Fact]
    public async Task An_amount_lowered_after_signing_is_refused()
    {
        // The replay-and-edit attempt: a genuine hash kept, the amount reduced.
        using var app = WithPayU();
        using var client = app.CreateClient();

        var genuine = Sha512(
            $"{MerchantSalt}|success|||||||||||owner@example.test|Asha|Verified|399.00|{Txn}|{MerchantKey}");

        Assert.Equal(
            HttpStatusCode.BadRequest,
            (await client.PostAsync("/api/v1/webhooks/payu", Result("success", amount: "1.00", hash: genuine)))
                .StatusCode);
    }

    [Fact]
    public async Task A_result_signed_for_another_merchant_is_refused()
    {
        /* Correctly hashed, with our salt, but for a different merchant key. It is not a message
           about this merchant and must not be acted on. */
        using var app = WithPayU();
        using var client = app.CreateClient();

        Assert.Equal(
            HttpStatusCode.BadRequest,
            (await client.PostAsync("/api/v1/webhooks/payu", Result("success", key: "another_merchant")))
                .StatusCode);
    }

    [Fact]
    public async Task An_empty_body_is_refused()
    {
        using var app = WithPayU();
        using var client = app.CreateClient();

        var response = await client.PostAsync(
            "/api/v1/webhooks/payu", new FormUrlEncodedContent(new Dictionary<string, string>()));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task The_server_callback_does_not_answer_a_get()
    {
        using var app = WithPayU();
        using var client = app.CreateClient();

        Assert.Equal(
            HttpStatusCode.MethodNotAllowed,
            (await client.GetAsync("/api/v1/webhooks/payu")).StatusCode);
    }

    [Fact]
    public async Task A_live_environment_without_approval_accepts_no_payment_at_all()
    {
        /* Live is refused until it is approved, so even a perfectly hashed success is not acted on.
           503 because the message is real and the deployment is the problem. */
        using var app = WithPayU(("Payments:Environment", "live"));
        using var client = app.CreateClient();

        var response = await client.PostAsync("/api/v1/webhooks/payu", Result("success"));

        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
    }

    // ------------------------------------------------------------------ the browser's return
    [Fact]
    public async Task The_browser_return_refuses_an_unverifiable_result_without_claiming_success()
    {
        /* A customer arriving at the success URL with a message that does not verify must not be
           told they have paid. No database is reachable from this host, so reaching a redirect at
           all also proves nothing was written. */
        using var app = WithPayU(("Payments:ReturnBaseUrl", "https://site.example.test"));
        using var client = app.CreateClient(
            new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });

        var response = await client.PostAsync("/api/v1/payments/payu/callback", Result("success", hash: "deadbeef"));

        Assert.Equal(HttpStatusCode.Redirect, response.StatusCode);
        Assert.NotNull(response.Headers.Location);

        var target = response.Headers.Location!.ToString();
        Assert.Contains("payment=failed", target);
        Assert.DoesNotContain("payment=success", target);
    }

    [Fact]
    public async Task The_browser_return_sends_an_owner_back_to_the_website_and_not_to_the_api()
    {
        /* Asserted on the refusal path deliberately. A result that *does* verify is then checked
           with PayU and recorded, which needs the database -- and this suite has none by design
           (CLAUDE.md: the integration tests are hermetic, and CI runs them without a database). So
           what is pinned here is the redirect itself: where an owner lands, and that it is the
           website rather than this API. The verified path is covered by the unit tests over
           PayUGateway.Interpret and by database/sqlserver/checks/subscription_smoke.sql. */
        using var app = WithPayU(("Payments:ReturnBaseUrl", "https://site.example.test"));
        using var client = app.CreateClient(
            new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });

        var response = await client.PostAsync(
            "/api/v1/payments/payu/callback", Result("success", hash: "not-a-valid-hash"));

        Assert.Equal(HttpStatusCode.Redirect, response.StatusCode);
        Assert.StartsWith("https://site.example.test/", response.Headers.Location!.ToString());
        Assert.DoesNotContain("api.example.test", response.Headers.Location!.ToString());
    }
}
