using System.Security.Cryptography;
using System.Text;
using BusinessDirectory.Api.Payments;

namespace BusinessDirectory.UnitTests;

/// <summary>
/// PayU's three hashes. These are the only thing in this project that decides a payment was real, so
/// they are pinned twice over: the <b>exact string that gets hashed</b>, which is what can be read
/// against PayU's published specification by a human, and the digest of it.
///
/// <para>
/// Pinning only the digest would be circular — it would assert that the implementation agrees with
/// itself. Pinning the pre-image is what makes these tests evidence: the specification writes the
/// request hash as
/// <c>sha512(key|txnid|amount|productinfo|firstname|email|udf1|udf2|udf3|udf4|udf5||||||SALT)</c>,
/// and the string asserted below is that, with the udf fields empty.
/// </para>
///
/// <para>No real key or salt appears here.</para>
/// </summary>
public class PayUHashTests
{
    private const string Key = "testkey";
    private const string Salt = "testsalt";
    private const string Txn = "txn123";
    private const string Amount = "399.00";
    private const string Product = "Verified";
    private const string First = "Asha";
    private const string Email = "owner@example.test";

    /// <summary>An independent SHA-512, so the digest assertions do not go through the code under test.</summary>
    private static string Sha512(string payload) =>
        Convert.ToHexStringLower(SHA512.HashData(Encoding.UTF8.GetBytes(payload)));

    // ---------------------------------------------------------------- the request hash
    [Fact]
    public void The_request_hash_covers_payus_documented_field_order()
    {
        /* Read this string against PayU's documentation. Six named fields, then five empty udf
           fields, then the five PayU reserves, then the salt -- which renders as six pipes between
           the email and the salt plus the five udf separators. */
        var expectedPreImage = $"{Key}|{Txn}|{Amount}|{Product}|{First}|{Email}|||||||||||{Salt}";

        Assert.Equal(
            Sha512(expectedPreImage),
            PayUHash.ForRequest(Key, Txn, Amount, Product, First, Email, Salt));
    }

    [Fact]
    public void The_request_hash_has_exactly_sixteen_separators()
    {
        /* Seventeen slots, so sixteen pipes. This is the assertion that catches an "unused" empty
           field being tidied away: the digest would change, PayU would refuse every payment, and
           nothing else in this suite would notice. */
        var preImage = $"{Key}|{Txn}|{Amount}|{Product}|{First}|{Email}|||||||||||{Salt}";

        Assert.Equal(16, preImage.Count(c => c == '|'));
        Assert.Equal(Sha512(preImage), PayUHash.ForRequest(Key, Txn, Amount, Product, First, Email, Salt));
    }

    [Fact]
    public void The_amount_is_hashed_as_text_so_its_formatting_matters()
    {
        // "399" and "399.00" are the same money and different hashes. This is why there is one
        // place that formats an amount.
        Assert.NotEqual(
            PayUHash.ForRequest(Key, Txn, "399", Product, First, Email, Salt),
            PayUHash.ForRequest(Key, Txn, "399.00", Product, First, Email, Salt));
    }

    [Fact]
    public void Changing_any_field_changes_the_request_hash()
    {
        var baseline = PayUHash.ForRequest(Key, Txn, Amount, Product, First, Email, Salt);

        Assert.NotEqual(baseline, PayUHash.ForRequest("other", Txn, Amount, Product, First, Email, Salt));
        Assert.NotEqual(baseline, PayUHash.ForRequest(Key, "other", Amount, Product, First, Email, Salt));
        Assert.NotEqual(baseline, PayUHash.ForRequest(Key, Txn, "1.00", Product, First, Email, Salt));
        Assert.NotEqual(baseline, PayUHash.ForRequest(Key, Txn, Amount, "other", First, Email, Salt));
        Assert.NotEqual(baseline, PayUHash.ForRequest(Key, Txn, Amount, Product, "other", Email, Salt));
        Assert.NotEqual(baseline, PayUHash.ForRequest(Key, Txn, Amount, Product, First, "other@example.test", Salt));
        Assert.NotEqual(baseline, PayUHash.ForRequest(Key, Txn, Amount, Product, First, Email, "othersalt"));
    }

    // ---------------------------------------------------------------- the response hash
    private static PayUResponseFields Response(string status, string? hash, string? additionalCharges = null) =>
        new(Key, Txn, Amount, Product, First, Email, status, hash, additionalCharges);

    /// <summary>The documented reverse string: the request's order backwards, with status after the salt.</summary>
    private static string ResponsePreImage(string status) =>
        $"{Salt}|{status}|||||||||||{Email}|{First}|{Product}|{Amount}|{Txn}|{Key}";

    [Fact]
    public void The_response_hash_is_the_request_order_reversed_with_the_status_inserted()
    {
        var expected = Sha512(ResponsePreImage("success"));

        Assert.Equal(expected, PayUHash.ForResponse(Response("success", null), Salt, additionalCharges: null));
        Assert.True(PayUHash.IsValidResponse(Response("success", expected), Salt));
    }

    [Fact]
    public void A_genuine_failure_result_verifies_too()
    {
        // Verification is about who sent the message, not about whether it was good news.
        var hash = Sha512(ResponsePreImage("failure"));

        Assert.True(PayUHash.IsValidResponse(Response("failure", hash), Salt));
    }

    [Fact]
    public void A_status_cannot_be_changed_without_breaking_the_hash()
    {
        /* The attack this stops: a customer whose payment failed editing the posted form to say
           success. The hash covers the status, so the message no longer verifies. */
        var failureHash = Sha512(ResponsePreImage("failure"));

        Assert.False(PayUHash.IsValidResponse(Response("success", failureHash), Salt));
    }

    [Fact]
    public void An_amount_cannot_be_changed_without_breaking_the_hash()
    {
        var hash = Sha512(ResponsePreImage("success"));
        var edited = new PayUResponseFields(Key, Txn, "1.00", Product, First, Email, "success", hash);

        Assert.False(PayUHash.IsValidResponse(edited, Salt));
    }

    [Fact]
    public void A_result_signed_with_another_salt_is_refused()
    {
        var hash = Sha512($"othersalt|success|||||||||||{Email}|{First}|{Product}|{Amount}|{Txn}|{Key}");

        Assert.False(PayUHash.IsValidResponse(Response("success", hash), Salt));
    }

    [Fact]
    public void The_convenience_fee_variant_is_accepted_when_the_account_sends_one()
    {
        /* PayU prefixes the string with the charge when an account has a convenience fee switched
           on. Accepting only the plain form would refuse every genuine result on such an account. */
        var charges = "10.00";
        var hash = Sha512($"{charges}|{ResponsePreImage("success")}");

        Assert.True(PayUHash.IsValidResponse(Response("success", hash, charges), Salt));
    }

    [Fact]
    public void The_plain_variant_still_verifies_when_no_fee_is_present()
    {
        var hash = Sha512(ResponsePreImage("success"));

        Assert.True(PayUHash.IsValidResponse(Response("success", hash, additionalCharges: null), Salt));
        Assert.True(PayUHash.IsValidResponse(Response("success", hash, additionalCharges: ""), Salt));
    }

    [Fact]
    public void A_hash_matching_neither_variant_is_refused_however_the_fee_field_is_set()
    {
        /* Both variants are tried, so this pins that "tried both" is not "accepted anything". The
           hash below is a valid SHA-512 of the wrong thing, which is the shape a forged message
           actually has -- a malformed string would be caught by the length check instead and would
           prove less.

           Note what is deliberately NOT asserted: a message carrying additional_charges but signed
           with the plain variant IS accepted, because the plain variant is tried first and matches.
           That leniency is safe -- the amount and the status are inside the plain hash too, so an
           attacker who adds a fee field changes nothing they could profit from -- and refusing it
           would mean guessing which variant PayU chose for an account whose settings we cannot see. */
        var wrong = Sha512("something else entirely");

        Assert.False(PayUHash.IsValidResponse(Response("success", wrong), Salt));
        Assert.False(PayUHash.IsValidResponse(Response("success", wrong, "10.00"), Salt));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("deadbeef")]
    [InlineData("not-hex-at-all")]
    public void A_missing_or_malformed_hash_is_refused_rather_than_throwing(string? hash)
    {
        // A caller who forgot a field and an attacker guessing both deserve the same answer.
        Assert.False(PayUHash.IsValidResponse(Response("success", hash), Salt));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("  ")]
    public void With_no_salt_nothing_verifies(string? salt)
    {
        /* An unconfigured deployment must not accept results. Returning false rather than throwing
           keeps the endpoint's refusal path the same for every kind of bad message. */
        var hash = Sha512(ResponsePreImage("success"));

        Assert.False(PayUHash.IsValidResponse(Response("success", hash), salt));
    }

    [Fact]
    public void A_hash_in_capitals_still_verifies()
    {
        // PayU sends lower-case hex; accepting upper case costs nothing and avoids a refusal that
        // would be very hard to diagnose from a log that cannot print the hash.
        var hash = Sha512(ResponsePreImage("success")).ToUpperInvariant();

        Assert.True(PayUHash.IsValidResponse(Response("success", hash), Salt));
    }

    // ---------------------------------------------------------------- the command hash
    [Fact]
    public void A_command_hash_covers_key_command_var1_and_salt()
    {
        // sha512(key|command|var1|SALT), which is what verify_payment is authenticated with.
        Assert.Equal(
            Sha512($"{Key}|verify_payment|{Txn}|{Salt}"),
            PayUHash.ForCommand(Key, "verify_payment", Txn, Salt));
    }

    [Fact]
    public void A_command_hash_is_specific_to_its_transaction()
    {
        Assert.NotEqual(
            PayUHash.ForCommand(Key, "verify_payment", "txn123", Salt),
            PayUHash.ForCommand(Key, "verify_payment", "txn124", Salt));
    }
}
