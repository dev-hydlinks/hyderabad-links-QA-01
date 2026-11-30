using System.Security.Cryptography;
using System.Text;

namespace BusinessDirectory.Api.Payments;

/// <summary>
/// PayU's three SHA-512 hashes, and the only thing in this project that decides a payment was real.
///
/// <para>
/// All three are SHA-512 over a pipe-separated string ending (or beginning) with the merchant salt,
/// in lower-case hex. PayU's documentation writes them as literal strings with pipes in them; this
/// file builds each one as an ordered list of fields and joins it, because the number of empty
/// fields is the part everybody gets wrong and a list of 17 named slots can be read against the
/// specification, while <c>$"{a}|{b}||||||{c}"</c> cannot.
/// </para>
///
/// <para>
/// <b>The three, and what each is for.</b>
/// </para>
/// <list type="bullet">
///   <item><b>Request</b> (<see cref="ForRequest"/>) — signs the checkout form the browser posts to
///   PayU. Without it PayU refuses the request; with it, nobody can alter the amount or the
///   transaction id on the way through the browser, because the hash would no longer match.</item>
///   <item><b>Response</b> (<see cref="ForResponse"/>) — the same fields in reverse with the status
///   inserted, which is what PayU signs when it posts the result back. It proves the message came
///   from PayU and was not edited. It does <i>not</i> prove the payment settled, which is why
///   <see cref="PayUGateway.VerifyPaymentAsync"/> is still asked afterwards.</item>
///   <item><b>Command</b> (<see cref="ForCommand"/>) — signs a server-to-server call to PayU's
///   <c>postservice.php</c>, such as <c>verify_payment</c>.</item>
/// </list>
///
/// <para>
/// <b>The field order is the specification and must not be "tidied".</b> The request hash carries
/// ten user-defined fields of which this integration uses none, so five of them are empty and the
/// five PayU reserves beyond them are empty too. They still occupy their slots: removing an empty
/// field removes a pipe, changes the string, and every payment is then refused by PayU with nothing
/// to show why.
/// </para>
/// </summary>
public static class PayUHash
{
    /// <summary>
    /// The hash for the checkout request.
    ///
    /// <c>sha512(key|txnid|amount|productinfo|firstname|email|udf1|udf2|udf3|udf4|udf5||||||SALT)</c>
    /// </summary>
    /// <param name="amount">
    /// Exactly the string that goes in the form's <c>amount</c> field. The hash covers the text, not
    /// the number, so "399" and "399.00" are different hashes — see
    /// <see cref="PaymentSettings.FormatAmount"/>, which is the one place that formatting happens.
    /// </param>
    public static string ForRequest(
        string key,
        string txnid,
        string amount,
        string productinfo,
        string firstname,
        string email,
        string salt)
    {
        /* 17 slots, in PayU's order. The five udf fields this integration does not use, and the five
           reserved fields after them, are empty strings rather than absent. */
        var fields = new[]
        {
            key, txnid, amount, productinfo, firstname, email,
            "", "", "", "", "",   // udf1 - udf5
            "", "", "", "", "",   // the five PayU reserves after udf5
            salt,
        };

        return Sha512Hex(string.Join('|', fields));
    }

    /// <summary>
    /// The hash PayU sends with a result, so that a posted-back result can be proved to be PayU's.
    ///
    /// <c>sha512(SALT|status||||||udf5|udf4|udf3|udf2|udf1|email|firstname|productinfo|amount|txnid|key)</c>
    ///
    /// <para>
    /// It is the request's field order reversed, with <c>status</c> inserted after the salt. When
    /// PayU adds a convenience fee it prefixes the whole string with <c>additional_charges|</c>, so
    /// that variant is computed too and either may match — PayU's own documented behaviour, and
    /// accepting only one of the two would refuse every genuine result on an account that has fees
    /// switched on.
    /// </para>
    /// </summary>
    public static bool IsValidResponse(PayUResponseFields response, string? salt)
    {
        if (string.IsNullOrWhiteSpace(salt) || string.IsNullOrWhiteSpace(response.Hash))
        {
            return false;
        }

        var expected = ForResponse(response, salt, additionalCharges: null);
        if (Matches(response.Hash, expected))
        {
            return true;
        }

        return !string.IsNullOrWhiteSpace(response.AdditionalCharges)
            && Matches(response.Hash, ForResponse(response, salt, response.AdditionalCharges));
    }

    /// <summary>The expected response hash. Exposed so the tests can pin the exact string that is hashed.</summary>
    public static string ForResponse(PayUResponseFields response, string salt, string? additionalCharges)
    {
        var fields = new List<string>(19);

        /* PayU's documented variant for an account with a convenience fee: the charge, then the
           whole ordinary string. */
        if (!string.IsNullOrWhiteSpace(additionalCharges))
        {
            fields.Add(additionalCharges);
        }

        fields.AddRange(
        [
            salt,
            response.Status ?? "",
            "", "", "", "", "",   // the five reserved fields, now leading
            "", "", "", "", "",   // udf5 - udf1, none of which this integration sends
            response.Email ?? "",
            response.FirstName ?? "",
            response.ProductInfo ?? "",
            response.Amount ?? "",
            response.TxnId ?? "",
            response.Key ?? "",
        ]);

        return Sha512Hex(string.Join('|', fields));
    }

    /// <summary>
    /// The hash for a server-to-server command, such as <c>verify_payment</c>.
    ///
    /// <c>sha512(key|command|var1|SALT)</c>
    /// </summary>
    public static string ForCommand(string key, string command, string var1, string salt) =>
        Sha512Hex(string.Join('|', key, command, var1, salt));

    /// <summary>Lower-case hex SHA-512, which is the only form PayU uses.</summary>
    public static string Sha512Hex(string payload) =>
        Convert.ToHexStringLower(SHA512.HashData(Encoding.UTF8.GetBytes(payload)));

    /// <summary>
    /// Fixed-time comparison, so a hash cannot be discovered one character at a time. The length
    /// check first is safe: the length of a SHA-512 hex digest is not a secret.
    /// </summary>
    private static bool Matches(string supplied, string expected)
    {
        var given = supplied.Trim().ToLowerInvariant();
        if (given.Length != expected.Length)
        {
            return false;
        }

        return CryptographicOperations.FixedTimeEquals(
            Encoding.ASCII.GetBytes(given),
            Encoding.ASCII.GetBytes(expected));
    }
}

/// <summary>
/// The fields of a PayU result that the response hash covers, exactly as they arrived.
///
/// <para>
/// They are carried as strings and never re-formatted, because the hash is over the text PayU sent.
/// Parsing <c>amount</c> to a decimal and writing it back would turn "399.0" into "399.00" and the
/// verification would fail on a genuine message — so the amount is compared as a number only after
/// the hash has been checked, never before.
/// </para>
/// </summary>
/// <param name="Key">The merchant key PayU echoes back. Checked against ours, so a result signed for
/// another merchant is not accepted for this one.</param>
/// <param name="TxnId">Our own transaction id, which is the order id in <c>subscription_payments</c>.</param>
/// <param name="Status">PayU's word: <c>success</c>, <c>failure</c>, or <c>pending</c>.</param>
/// <param name="AdditionalCharges">Present only on accounts with a convenience fee; changes the hash.</param>
public sealed record PayUResponseFields(
    string? Key,
    string? TxnId,
    string? Amount,
    string? ProductInfo,
    string? FirstName,
    string? Email,
    string? Status,
    string? Hash,
    string? AdditionalCharges = null,
    string? MihpayId = null,
    string? ErrorCode = null,
    string? ErrorMessage = null);
