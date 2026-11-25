using System.Text.RegularExpressions;

namespace BusinessDirectory.Api.Auth;

/// <summary>Phone number normalisation. Launch market is India, so only Indian mobile numbers are accepted for now.</summary>
public static partial class PhoneNumber
{
    [GeneratedRegex("^[6-9][0-9]{9}$")]
    private static partial Regex IndianMobile();

    /// <summary>
    /// Accepts 9876543210, 09876543210, 919876543210, +91 98765 43210, +91-98765-43210 and returns +919876543210.
    /// Returns false for anything else (landlines, other countries, letters, too long).
    /// </summary>
    public static bool TryNormalizeIndia(string? input, out string e164)
    {
        e164 = "";
        if (string.IsNullOrWhiteSpace(input) || input.Length > 25)
        {
            return false;
        }

        var digits = new System.Text.StringBuilder(input.Length);
        foreach (var ch in input.Trim())
        {
            if (ch is >= '0' and <= '9')
            {
                digits.Append(ch);
            }
            else if (ch is ' ' or '-' or '(' or ')' || (ch == '+' && digits.Length == 0))
            {
                // allowed formatting characters
            }
            else
            {
                return false;
            }
        }

        var number = digits.ToString();
        if (number.Length == 12 && number.StartsWith("91", StringComparison.Ordinal))
        {
            number = number[2..];
        }
        else if (number.Length == 11 && number.StartsWith('0'))
        {
            number = number[1..];
        }

        if (!IndianMobile().IsMatch(number))
        {
            return false;
        }

        e164 = "+91" + number;
        return true;
    }

    /// <summary>
    /// A number safe to write to a log: the country code, then stars, then the last four digits.
    /// <c>+919876543210</c> becomes <c>+91******3210</c>.
    /// </summary>
    /// <remarks>
    /// It used to live on a provider's own sender class, which made every provider-neutral caller —
    /// <c>OtpFlow</c>'s dummy-OTP branch among them — depend on one gateway for the ability to write a
    /// phone number down safely. Masking is a property of a phone number, so it belongs here, beside
    /// the normalisation that produces the format it assumes.
    /// </remarks>
    public static string Mask(string phoneE164) =>
        phoneE164.Length <= 7
            ? "+91******"
            : phoneE164[..3] + new string('*', phoneE164.Length - 7) + phoneE164[^4..];
}
