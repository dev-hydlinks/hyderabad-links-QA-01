using System.Text.RegularExpressions;
using BusinessDirectory.Api.Auth;

namespace BusinessDirectory.UnitTests;

/// <summary>
/// The parts of account deletion that can be decided without a database.
/// </summary>
/// <remarks>
/// The state transitions themselves are SQL and belong in
/// <c>database/sqlserver/checks/account_deletion.sql</c>, which asserts them against a real schema.
/// What is here is the arithmetic and the one value that has to satisfy a constraint in another
/// file — the kind of agreement that is easy to write and easy to break.
/// </remarks>
public class AccountDeletionTests
{
    /// <summary>
    /// <c>users_phone_format</c>, copied from S0002 so this test fails if the two stop agreeing.
    /// </summary>
    /// <remarks>
    /// The real constraint is: starts <c>+</c> then a digit 1-9, length between 9 and 16, and
    /// nothing but digits after the <c>+</c>. A retired number that failed it would make the
    /// finaliser throw on the last statement of a transaction that had already deleted the
    /// account's businesses — the worst possible moment to find out.
    /// </remarks>
    private static readonly Regex PhoneFormat = new(@"^\+[1-9][0-9]{7,14}$", RegexOptions.Compiled);

    [Theory]
    [InlineData(1L)]
    [InlineData(42L)]
    [InlineData(999_999L)]
    [InlineData(9_999_999_999L)]
    public void A_retired_number_still_satisfies_the_column_it_is_written_to(long userId)
    {
        var retired = AccountDeletionFinaliser.RetiredPhoneFor(userId);

        Assert.Matches(PhoneFormat, retired);
        Assert.InRange(retired.Length, 9, 16);
    }

    [Fact]
    public void Two_accounts_never_retire_to_the_same_number()
    {
        // phone_e164 is unique. A collision would make the second finalisation throw and retry
        // forever, with the account stuck pending and locked out.
        var numbers = new[] { 1L, 2L, 10L, 100L, 12_345L, 9_999_999_999L }
            .Select(AccountDeletionFinaliser.RetiredPhoneFor)
            .ToArray();

        Assert.Equal(numbers.Length, numbers.Distinct().Count());
    }

    [Fact]
    public void A_retired_number_cannot_be_an_Indian_mobile_somebody_could_sign_in_with()
    {
        /* The point of retiring it is that the real number is released for a fresh account, and the
           old identity becomes unreachable. If the replacement were itself a number the sign-in
           accepts, the deleted account would still be reachable -- which is the one thing
           finalisation must prevent. */
        var retired = AccountDeletionFinaliser.RetiredPhoneFor(77L);

        Assert.StartsWith("+99", retired);
        Assert.False(PhoneNumber.TryNormalizeIndia(retired, out _));
        Assert.False(PhoneNumber.TryNormalizeIndia(retired[1..], out _));
    }

    [Fact]
    public void The_grace_period_is_the_seven_days_the_screens_promise()
    {
        // Three places say seven: this constant, the confirmation page and the pending page. The
        // constant is the one the deadline is computed from, so it is the one that decides.
        Assert.Equal(7, AccountDeletion.GraceDays);
    }

    [Fact]
    public void Each_step_has_its_own_otp_purpose()
    {
        /* OtpFlow.ConsumeCode matches on purpose as well as phone, so distinct purposes are what
           stop a code obtained for one action being spent on another. Sharing the sign-in purpose
           would mean a login code could delete an account. */
        var purposes = new[]
        {
            OtpFlow.OwnerPurpose,
            AccountDeletion.RequestPurpose,
            AccountDeletion.RevokePurpose,
        };

        Assert.Equal(purposes.Length, purposes.Distinct(StringComparer.Ordinal).Count());
        Assert.All(purposes, purpose => Assert.False(string.IsNullOrWhiteSpace(purpose)));
    }

    [Fact]
    public void The_pending_status_is_not_one_the_rest_of_the_code_treats_as_active()
    {
        /* The owner routes are gated by ActiveAccount, whose statement ends in `status = 'active'`.
           That is what blocks a pending account everywhere at once, and it only works while the
           pending status is a different string. */
        Assert.NotEqual("active", AccountDeletion.PendingStatus);
        Assert.NotEqual("active", AccountDeletion.DeletedStatus);
        Assert.NotEqual(AccountDeletion.PendingStatus, AccountDeletion.DeletedStatus);
    }

    // ---------------------------------------------------------------- the lockout
    //
    // A pending account keeps whatever access token it already holds -- the token is a signed
    // string and nothing can recall it -- so what stops it acting is the filter on the route group,
    // which asks the database on every request. These assertions pin the two halves of that:
    // the statement admits only `active`, and neither deletion status is `active`. The behaviour
    // against real rows belongs in database/sqlserver/checks/account_deletion.sql, and that the
    // filter is still *applied* to the group is pinned in scripts/check-account-deletion.test.mjs.
    [Theory]
    [InlineData("deletion_pending")]
    [InlineData("deleted")]
    public void The_owner_gate_admits_no_status_but_active(string status)
    {
        var sql = ActiveAccount.Owner.Sql;

        Assert.Contains("status = 'active'", sql);
        Assert.DoesNotContain(status, sql);
        /* No second branch. An `OR` added here -- to let a pending owner "see their dashboard one
           last time", say -- would reopen every owner route to an account that is being deleted. */
        Assert.DoesNotContain(" OR ", sql);
    }

    [Fact]
    public void The_statuses_the_gate_refuses_are_the_ones_deletion_sets()
    {
        // Spelt out so a renamed status cannot pass the test above by being absent from both.
        Assert.Equal("deletion_pending", AccountDeletion.PendingStatus);
        Assert.Equal("deleted", AccountDeletion.DeletedStatus);
    }

    // ---------------------------------------------------------------- the OTP allowance
    [Fact]
    public void Deleting_and_signing_in_do_not_share_one_hourly_allowance()
    {
        /* The grace period exists so an owner can change their mind. If the codes they already
           spent on signing in could use up the allowance, the code that *cancels* the deletion
           would be unobtainable -- locked out of the one action the grace period is for. */
        var signIn = OtpFlow.AllowanceFamily(OtpFlow.OwnerPurpose);
        var deletion = OtpFlow.AllowanceFamily(AccountDeletion.RequestPurpose);

        Assert.DoesNotContain(AccountDeletion.RequestPurpose, signIn);
        Assert.DoesNotContain(AccountDeletion.RevokePurpose, signIn);
        Assert.DoesNotContain(OtpFlow.OwnerPurpose, deletion);
        Assert.DoesNotContain(OtpFlow.CustomerPurpose, deletion);
    }

    [Fact]
    public void Asking_to_delete_and_asking_to_cancel_share_one_allowance()
    {
        // Within the family they are counted together, so the split does not hand anybody twice
        // the codes for the same decision.
        var family = OtpFlow.AllowanceFamily(AccountDeletion.RevokePurpose);

        Assert.Contains(AccountDeletion.RequestPurpose, family);
        Assert.Contains(AccountDeletion.RevokePurpose, family);
    }

    [Fact]
    public void The_two_sign_ins_still_share_one_allowance()
    {
        // Unchanged from before deletion existed: the same number may hold both identities, and the
        // allowance belongs to the number.
        var family = OtpFlow.AllowanceFamily(OtpFlow.CustomerPurpose);

        Assert.Contains(OtpFlow.OwnerPurpose, family);
        Assert.Contains(OtpFlow.CustomerPurpose, family);
    }

    [Theory]
    [InlineData("owner_login")]
    [InlineData("customer_login")]
    [InlineData("owner_delete")]
    [InlineData("owner_delete_revoke")]
    [InlineData("something_added_later")]
    public void Every_purpose_has_a_family_of_exactly_two(string purpose)
    {
        /* Exactly two, because the count in SendCode binds two parameters: `purpose IN (@familyA,
           @familyB)`. A third member would be silently dropped from the count, which fails open --
           so a family that grows has to change that statement, and this is what says so.

           An unknown purpose falls into the sign-in family rather than into none: an empty family
           would count nothing and refuse nobody, and a new purpose must inherit a limit rather
           than inherit an exemption. */
        var family = OtpFlow.AllowanceFamily(purpose);

        Assert.Equal(2, family.Count);
        Assert.Equal(2, family.Distinct(StringComparer.Ordinal).Count());
    }
}
