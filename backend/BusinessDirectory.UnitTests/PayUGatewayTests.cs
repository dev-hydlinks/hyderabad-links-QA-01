using BusinessDirectory.Api.Payments;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;

namespace BusinessDirectory.UnitTests;

/// <summary>
/// Preparing a checkout, and reading PayU's answer about what became of it.
///
/// <para>
/// Nothing here touches the network. <see cref="PayUGateway.CreateOrder"/> performs no HTTP call by
/// design — PayU's hosted checkout has no server-side order creation step — and the verification
/// answer is interpreted by <see cref="PayUGateway.Interpret"/>, which is separated from the call
/// precisely so the shapes can be pinned without one.
/// </para>
///
/// <para>No real key or salt appears here, and no request is made to PayU.</para>
/// </summary>
public class PayUGatewayTests
{
    private const string Key = "testkey";
    private const string Salt = "testsalt";

    /// <summary>
    /// A configured gateway. Entries in <paramref name="extra"/> override the defaults rather than
    /// being appended to them, so a test can switch one setting off -- passing a key twice to the
    /// in-memory configuration provider throws.
    /// </summary>
    private static PayUGateway Gateway(params (string Key, string? Value)[] extra)
    {
        var values = new Dictionary<string, string?>
        {
            ["Payments:Provider"] = "payu",
            ["Payments:MerchantKey"] = Key,
            ["Payments:MerchantSalt"] = Salt,
            ["Payments:CallbackBaseUrl"] = "https://api.example.test",
        };

        foreach (var (key, value) in extra)
        {
            values[key] = value;
        }

        var settings = PaymentSettings.Load(
            new ConfigurationBuilder().AddInMemoryCollection(values).Build());

        return new PayUGateway(new HttpClient(), settings, NullLogger<PayUGateway>.Instance);
    }

    private static readonly PaymentCustomer Customer = new("Asha", "owner@example.test", "+919999900000");

    private static PaymentOrder Order(PayUGateway gateway) =>
        gateway.CreateOrder(39900, "INR", "listing-7-20261130120000", "Verified", Customer);

    // ---------------------------------------------------------------- preparing the checkout
    [Fact]
    public void A_prepared_checkout_carries_every_field_payu_requires()
    {
        var order = Order(Gateway());

        foreach (var required in new[]
                 { "key", "txnid", "amount", "productinfo", "firstname", "email", "phone", "surl", "furl", "hash" })
        {
            Assert.True(order.Fields.ContainsKey(required), $"the form has no '{required}' field");
            Assert.False(string.IsNullOrWhiteSpace(order.Fields[required]), $"'{required}' is empty");
        }
    }

    [Fact]
    public void The_amount_reaches_the_form_as_rupees_and_the_record_as_paise()
    {
        /* Two representations of one amount, on purpose: paise is the only safe way to hold money
           and is what the database stores, while PayU's field is a decimal string. */
        var order = Order(Gateway());

        Assert.Equal("399.00", order.Fields["amount"]);
        Assert.Equal(39900, order.AmountPaise);
        Assert.Equal("INR", order.Currency);
    }

    [Fact]
    public void The_hash_in_the_form_is_the_one_payu_would_expect()
    {
        var order = Order(Gateway());

        Assert.Equal(
            PayUHash.ForRequest(
                Key, order.Fields["txnid"], order.Fields["amount"], order.Fields["productinfo"],
                order.Fields["firstname"], order.Fields["email"], Salt),
            order.Fields["hash"]);
    }

    [Fact]
    public void The_salt_never_reaches_the_form()
    {
        /* The one thing that must not travel to the browser. Checked across every value rather than
           on a named field, so a future field cannot smuggle it. */
        var order = Order(Gateway());

        Assert.DoesNotContain(Salt, order.Fields.Values);
        Assert.All(order.Fields.Values, value => Assert.DoesNotContain(Salt, value));
    }

    [Fact]
    public void Both_return_urls_point_at_this_api_and_not_at_a_website()
    {
        /* Verification needs the salt, so the result has to land where the salt is. A result posted
           straight to a website could not be verified there. */
        var order = Order(Gateway());

        Assert.Equal("https://api.example.test/api/v1/payments/payu/callback", order.Fields["surl"]);
        Assert.Equal(order.Fields["surl"], order.Fields["furl"]);
    }

    [Fact]
    public void A_failure_url_is_set_as_well_as_a_success_url()
    {
        // PayU requires both. Without furl a failed payment has nowhere to report to, and the
        // attempt would stay open for ever.
        var order = Order(Gateway());

        Assert.False(string.IsNullOrWhiteSpace(order.Fields["furl"]));
    }

    [Fact]
    public void A_transaction_id_is_unique_per_order()
    {
        /* Two orders for the same listing in the same second must not collide: the transaction id
           is the key the whole verification path turns on. */
        var gateway = Gateway();
        var ids = Enumerable.Range(0, 50).Select(_ => Order(gateway).Id).ToList();

        Assert.Equal(ids.Count, ids.Distinct().Count());
    }

    [Fact]
    public void A_transaction_id_is_alphanumeric_and_short_enough_for_payu()
    {
        // PayU documents a 25-character limit and rejects punctuation.
        var id = Order(Gateway()).Id;

        Assert.InRange(id.Length, 1, 25);
        Assert.All(id, c => Assert.True(char.IsLetterOrDigit(c), $"'{c}' is not alphanumeric"));
    }

    [Fact]
    public void The_transaction_id_is_what_the_form_carries()
    {
        var order = Order(Gateway());

        Assert.Equal(order.Id, order.Fields["txnid"]);
    }

    [Fact]
    public void Test_and_live_post_to_different_hosts()
    {
        Assert.Equal("https://test.payu.in/_payment", Order(Gateway()).CheckoutUrl);

        var live = Gateway(("Payments:Environment", "live"), ("Payments:LiveModeApproved", "true"));
        Assert.Equal("https://secure.payu.in/_payment", Order(live).CheckoutUrl);
    }

    [Fact]
    public void An_unconfigured_gateway_refuses_to_prepare_anything()
    {
        var gateway = Gateway(("Payments:MerchantSalt", null));

        Assert.False(gateway.IsConfigured);
        Assert.Null(gateway.CheckoutKey);
        Assert.Throws<InvalidOperationException>(() => Order(gateway));
    }

    [Fact]
    public void A_live_environment_without_approval_refuses_to_prepare_anything()
    {
        // The protection that stops a real card being charged by accident.
        var gateway = Gateway(("Payments:Environment", "live"));

        Assert.False(gateway.IsConfigured);
        Assert.Throws<InvalidOperationException>(() => Order(gateway));
    }

    [Fact]
    public void A_currency_payu_does_not_settle_is_refused_rather_than_mislabelled()
    {
        var gateway = Gateway();

        var ex = Assert.Throws<InvalidOperationException>(
            () => gateway.CreateOrder(39900, "USD", "listing-7", "Verified", Customer));
        Assert.Contains("INR", ex.Message);
    }

    [Fact]
    public async Task The_unconfigured_gateway_throws_on_both_halves_of_the_interface()
    {
        var gateway = new UnconfiguredPaymentGateway();

        Assert.False(gateway.IsConfigured);
        Assert.Null(gateway.CheckoutKey);
        Assert.Throws<InvalidOperationException>(
            () => gateway.CreateOrder(39900, "INR", "r", "Verified", Customer));
        await Assert.ThrowsAsync<InvalidOperationException>(
            () => gateway.VerifyPaymentAsync("txn", CancellationToken.None));
    }

    // ---------------------------------------------------------------- reading PayU's verdict
    private static PaymentVerification Interpret(string body, string txnid = "txn123") =>
        PayUGateway.Interpret(txnid, body, NullLogger<PayUGatewayTests>.Instance);

    /// <summary>
    /// A verify_payment answer in the shape PayU documents: a transaction_details object keyed by
    /// the transaction id. Built by concatenation rather than as a raw string literal, because the
    /// closing braces of the JSON collide with C# raw interpolation.
    /// </summary>
    private static string Details(string status, string amount = "399.00", string paymentId = "403993715513078253") =>
        "{\"status\":1,\"msg\":\"1 out of 1 Transactions Fetched Successfully\",\"transaction_details\":{"
        + "\"txn123\":{\"mihpayid\":\"" + paymentId + "\",\"status\":\"" + status + "\","
        + "\"amt\":\"" + amount + "\",\"txnid\":\"txn123\"}}}";

    [Fact]
    public void A_successful_verification_reports_success_with_the_amount_and_the_payment_id()
    {
        var result = Interpret(Details("success"));

        Assert.Equal(PaymentState.Success, result.State);
        Assert.Equal(39900, result.AmountPaise);
        Assert.Equal("403993715513078253", result.ProviderPaymentId);
    }

    [Theory]
    [InlineData("failure")]
    [InlineData("failed")]
    [InlineData("cancelled")]
    [InlineData("userCancelled")]
    public void A_failed_or_cancelled_payment_reports_failure(string status)
    {
        Assert.Equal(PaymentState.Failed, Interpret(Details(status)).State);
    }

    [Theory]
    [InlineData("pending")]
    [InlineData("in progress")]
    [InlineData("initiated")]
    [InlineData("auth")]
    [InlineData("bounced")]
    public void A_payment_still_in_flight_reports_pending(string status)
    {
        Assert.Equal(PaymentState.Pending, Interpret(Details(status)).State);
    }

    [Fact]
    public void A_status_this_code_does_not_know_is_pending_and_never_success()
    {
        /* The asymmetry that matters: a wrong "pending" is asked again, a wrong "success" grants a
           year for nothing. */
        Assert.Equal(PaymentState.Pending, Interpret(Details("some_new_status_payu_invented")).State);
    }

    [Fact]
    public void A_transaction_payu_has_never_heard_of_is_unknown_rather_than_failed()
    {
        /* "No record" and "did not succeed" are different facts. Unknown is logged loudly because it
           can mean somebody paid against another environment sharing the account. */
        var body = """{"status":1,"msg":"No transaction found","transaction_details":{}}""";

        Assert.Equal(PaymentState.Unknown, Interpret(body).State);
    }

    [Fact]
    public void Details_for_a_different_transaction_do_not_settle_this_one()
    {
        // PayU is asked about one transaction; an answer about another is not an answer.
        var body = """
            {"status":1,"transaction_details":{"someoneelse":{"status":"success","amt":"399.00"}}}
            """;

        Assert.Equal(PaymentState.Unknown, Interpret(body).State);
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("<html>Gateway Timeout</html>")]
    [InlineData("{not json")]
    public void An_answer_that_is_not_payus_is_pending_rather_than_a_verdict(string body)
    {
        /* A gateway that did not answer has not said the payment failed. Treating "I could not ask"
           as "it failed" would strand a customer who really paid. */
        Assert.Equal(PaymentState.Pending, Interpret(body).State);
    }

    [Fact]
    public void An_amount_is_read_from_either_field_payu_uses()
    {
        var withAmount = """
            {"status":1,"transaction_details":{"txn123":{"status":"success","amount":"399.00"}}}
            """;

        Assert.Equal(39900, Interpret(withAmount).AmountPaise);
    }

    [Fact]
    public void A_success_with_no_readable_amount_reports_no_amount_rather_than_zero()
    {
        /* Null travels to RecordVerifiedPaymentAsync, which then skips the amount comparison -- so
           this must never be zero, which would compare unequal to the order and refuse a genuine
           payment, nor be invented. */
        var body = """
            {"status":1,"transaction_details":{"txn123":{"status":"success","amt":"not-a-number"}}}
            """;

        var result = Interpret(body);

        Assert.Equal(PaymentState.Success, result.State);
        Assert.Null(result.AmountPaise);
    }

    [Fact]
    public void A_part_payment_is_reported_as_the_amount_it_really_was()
    {
        // The endpoint compares this against the order; the gateway's job is only to report it
        // faithfully.
        Assert.Equal(100, Interpret(Details("success", amount: "1.00")).AmountPaise);
    }
}
