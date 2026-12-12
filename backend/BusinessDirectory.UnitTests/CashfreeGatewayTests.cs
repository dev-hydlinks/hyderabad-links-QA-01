using System.Net;
using BusinessDirectory.Api.Payments;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;

namespace BusinessDirectory.UnitTests;

// No real Cashfree call has ever been made from this project, sandbox or otherwise: every response
// below is a stub. What that can still establish is the part that is ours — which host the gateway
// talks to, which URLs it hands Cashfree to call back, and, above all, how it reads a verification
// reply. That last one decides whether a subscription is activated, so the mapping from Cashfree's
// payment_status to our PaymentState is the most load-bearing untested code in the payment path.
//
// The credentials here are obviously fake strings. Nothing in this file reads real configuration.
public class CashfreeGatewayTests
{
    private const string Callback = "https://api.example.test";
    private const string Website = "https://website.example.test";

    private static PaymentSettings Settings(string environment = "sandbox",
                                            bool liveApproved = false)
    {
        var values = new Dictionary<string, string?>
        {
            ["Payments:Provider"] = "cashfree",
            ["Payments:ClientId"] = "TESTfake-client-id",
            ["Payments:ClientSecret"] = "cfsk_ma_test_fake-secret",
            ["Payments:Environment"] = environment,
            ["Payments:ApiVersion"] = "2025-01-01",
            ["Payments:CallbackBaseUrl"] = Callback,
            ["Payments:ReturnBaseUrl"] = Website
        };

        if (liveApproved)
            values["Payments:LiveModeApproved"] = "true";

        return PaymentSettings.Load(
            new ConfigurationBuilder().AddInMemoryCollection(values).Build());
    }

    /// <summary>Answers with a canned body instead of calling Cashfree, and keeps the request.</summary>
    private sealed class StubHandler(HttpStatusCode status, string body) : HttpMessageHandler
    {
        public HttpRequestMessage? Request { get; private set; }
        public string? RequestBody { get; private set; }

        protected override async Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Request = request;
            RequestBody = request.Content is null
                ? null
                : await request.Content.ReadAsStringAsync(cancellationToken);

            return new HttpResponseMessage(status) { Content = new StringContent(body) };
        }
    }

    private static CashfreeGateway Gateway(StubHandler handler, PaymentSettings? settings = null) =>
        new(new HttpClient(handler),
            settings ?? Settings(),
            NullLogger<CashfreeGateway>.Instance);

    private static string Payments(string status, string amount = "399.00",
                                   string paymentId = "4321") =>
        $$"""
        [{"payment_status":"{{status}}","cf_payment_id":"{{paymentId}}",
          "payment_amount":{{amount}},"payment_message":"stub"}]
        """;

    private static Task<PaymentVerification> Verify(
        string body, HttpStatusCode status = HttpStatusCode.OK,
        PaymentSettings? settings = null) =>
        Gateway(new StubHandler(status, body), settings)
            .VerifyPaymentAsync("hl-order-1", CancellationToken.None);

    // ---- which Cashfree a sandbox configuration reaches ----

    [Fact]
    public async Task A_sandbox_configuration_never_calls_the_live_host()
    {
        var handler = new StubHandler(HttpStatusCode.OK, Payments("SUCCESS"));

        await Gateway(handler).VerifyPaymentAsync("hl-order-1", CancellationToken.None);

        Assert.Equal("sandbox.cashfree.com", handler.Request!.RequestUri!.Host);
        Assert.Equal("/pg/orders/hl-order-1/payments", handler.Request.RequestUri.AbsolutePath);
    }

    [Fact]
    public async Task Order_creation_posts_to_the_sandbox_orders_endpoint()
    {
        var handler = new StubHandler(
            HttpStatusCode.OK,
            """{"order_id":"hl-order-1","payment_session_id":"session_stub"}""");

        var order = await Gateway(handler).CreateOrderAsync(
            39900, "INR", "hl-order-1", "Verified plan",
            new PaymentCustomer("Ravi", "owner@example.com", "9999999999"),
            CancellationToken.None);

        Assert.Equal(HttpMethod.Post, handler.Request!.Method);
        Assert.Equal("https://sandbox.cashfree.com/pg/orders",
            handler.Request.RequestUri!.ToString());
        Assert.Equal("session_stub", order.PaymentSessionId);
        Assert.Equal(39900, order.AmountPaise);
    }

    [Fact]
    public async Task The_callbacks_handed_to_cashfree_point_at_our_api()
    {
        var handler = new StubHandler(
            HttpStatusCode.OK,
            """{"order_id":"hl-order-1","payment_session_id":"session_stub"}""");

        await Gateway(handler).CreateOrderAsync(
            39900, "INR", "hl-order-1", "Verified plan",
            new PaymentCustomer("Ravi", "owner@example.com", "9999999999"),
            CancellationToken.None);

        // The webhook is what actually activates anything, so it has to come back to the API that
        // can verify it — not to the website, which has no way to prove a payment happened.
        Assert.Contains($"{Callback}/api/v1/webhooks/cashfree", handler.RequestBody);
        Assert.Contains($"{Callback}/api/v1/payments/cashfree/return?order_id=", handler.RequestBody);
    }

    [Fact]
    public async Task The_credentials_travel_as_headers_not_in_the_body()
    {
        var handler = new StubHandler(
            HttpStatusCode.OK,
            """{"order_id":"hl-order-1","payment_session_id":"session_stub"}""");

        await Gateway(handler).CreateOrderAsync(
            39900, "INR", "hl-order-1", "Verified plan",
            new PaymentCustomer("Ravi", "owner@example.com", "9999999999"),
            CancellationToken.None);

        Assert.True(handler.Request!.Headers.Contains("x-client-id"));
        Assert.True(handler.Request.Headers.Contains("x-client-secret"));
        Assert.Equal("2025-01-01",
            handler.Request.Headers.GetValues("x-api-version").Single());
        Assert.DoesNotContain("client_secret", handler.RequestBody);
    }

    [Fact]
    public async Task A_live_configuration_without_approval_verifies_nothing()
    {
        // Belt and braces with PaymentSettingsTests: the gateway itself refuses, so even a caller
        // that forgot to check IsConfigured cannot reach the live host.
        var handler = new StubHandler(HttpStatusCode.OK, Payments("SUCCESS"));

        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            Gateway(handler, Settings("production")).VerifyPaymentAsync(
                "hl-order-1", CancellationToken.None));

        Assert.Null(handler.Request);
    }

    // ---- the mapping that decides whether a subscription is activated ----

    [Fact]
    public async Task A_successful_payment_is_read_as_success_with_its_amount_in_paise()
    {
        var result = await Verify(Payments("SUCCESS"));

        Assert.Equal(PaymentState.Success, result.State);
        Assert.Equal(39900, result.AmountPaise);
        Assert.Equal("4321", result.ProviderPaymentId);
    }

    [Theory]
    [InlineData("FAILED")]
    [InlineData("CANCELLED")]
    [InlineData("USER_DROPPED")]
    [InlineData("VOID")]
    public async Task A_payment_that_did_not_complete_is_never_read_as_success(string status)
    {
        // Cancelled and user-dropped are the two a person actually produces by closing the
        // checkout. They must land on Failed, because Failed is what RecordVerifiedPaymentAsync
        // refuses to activate on.
        var result = await Verify(Payments(status));

        Assert.Equal(PaymentState.Failed, result.State);
    }

    [Fact]
    public async Task A_pending_payment_stays_pending()
    {
        var result = await Verify(Payments("PENDING"));

        Assert.Equal(PaymentState.Pending, result.State);
    }

    [Fact]
    public async Task An_unrecognised_status_is_not_treated_as_success()
    {
        var result = await Verify(Payments("SOMETHING_NEW"));

        Assert.NotEqual(PaymentState.Success, result.State);
    }

    [Fact]
    public async Task A_success_among_failures_still_counts()
    {
        var body = """
        [{"payment_status":"FAILED","cf_payment_id":"1","payment_amount":399.00},
         {"payment_status":"SUCCESS","cf_payment_id":"2","payment_amount":399.00}]
        """;

        var result = await Verify(body);

        Assert.Equal(PaymentState.Success, result.State);
        Assert.Equal("2", result.ProviderPaymentId);
    }

    [Fact]
    public async Task A_retry_still_in_flight_outranks_the_attempt_that_failed()
    {
        var body = """
        [{"payment_status":"FAILED","cf_payment_id":"1","payment_amount":399.00},
         {"payment_status":"PENDING","cf_payment_id":"2","payment_amount":399.00}]
        """;

        var result = await Verify(body);

        Assert.Equal(PaymentState.Pending, result.State);
    }

    [Fact]
    public async Task An_order_nobody_paid_for_is_pending_rather_than_failed()
    {
        var result = await Verify("[]");

        Assert.Equal(PaymentState.Pending, result.State);
        Assert.Null(result.ProviderPaymentId);
    }

    // ---- a verification we could not carry out must never look like a payment ----

    [Theory]
    [InlineData(HttpStatusCode.NotFound)]
    [InlineData(HttpStatusCode.Unauthorized)]
    [InlineData(HttpStatusCode.InternalServerError)]
    [InlineData(HttpStatusCode.TooManyRequests)]
    public async Task Cashfree_refusing_to_answer_is_pending_not_success(HttpStatusCode status)
    {
        var result = await Verify(Payments("SUCCESS"), status);

        Assert.Equal(PaymentState.Pending, result.State);
        Assert.Null(result.ProviderPaymentId);
    }

    [Theory]
    [InlineData("")]
    [InlineData("not json at all")]
    [InlineData("""{"message":"an object, not the array we expect"}""")]
    public async Task A_reply_we_cannot_read_is_pending_not_success(string body)
    {
        var result = await Verify(body);

        Assert.Equal(PaymentState.Pending, result.State);
    }

    // ---- the amount, which is what an activation is checked against ----

    [Theory]
    [InlineData("399.00", 39900L)]
    [InlineData("\"399.00\"", 39900L)]
    [InlineData("0.01", 1L)]
    [InlineData("1", 100L)]
    public async Task The_amount_is_converted_to_paise_however_cashfree_writes_it(
        string amount, long expected)
    {
        var result = await Verify(Payments("SUCCESS", amount));

        Assert.Equal(expected, result.AmountPaise);
    }

    [Fact]
    public async Task A_success_with_no_amount_carries_none_rather_than_zero()
    {
        // RecordVerifiedPaymentAsync only compares when an amount is present, and the endpoint
        // refuses an activation without one. Inventing a 0 here would turn that into a mismatch.
        var result = await Verify(
            """[{"payment_status":"SUCCESS","cf_payment_id":"4321"}]""");

        Assert.Equal(PaymentState.Success, result.State);
        Assert.Null(result.AmountPaise);
    }

    // ---- order creation refuses what Cashfree would reject anyway ----

    [Theory]
    [InlineData(0L)]
    [InlineData(-1L)]
    public async Task An_order_for_nothing_is_refused_before_it_is_sent(long amountPaise)
    {
        var handler = new StubHandler(HttpStatusCode.OK, "{}");

        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            Gateway(handler).CreateOrderAsync(
                amountPaise, "INR", "hl-order-1", "Verified plan",
                new PaymentCustomer("Ravi", "owner@example.com", "9999999999"),
                CancellationToken.None));

        Assert.Null(handler.Request);
    }

    [Fact]
    public async Task A_reply_with_no_payment_session_is_an_error_not_an_order()
    {
        var handler = new StubHandler(HttpStatusCode.OK, """{"order_id":"hl-order-1"}""");

        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            Gateway(handler).CreateOrderAsync(
                39900, "INR", "hl-order-1", "Verified plan",
                new PaymentCustomer("Ravi", "owner@example.com", "9999999999"),
                CancellationToken.None));
    }
}
