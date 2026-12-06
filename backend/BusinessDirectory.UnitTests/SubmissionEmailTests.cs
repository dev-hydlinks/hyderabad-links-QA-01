using BusinessDirectory.Api.Notifications;

namespace BusinessDirectory.UnitTests;

// The two emails one submission sends: the owner's acknowledgement and the staff inbox's work item.
// They describe the same event to two readers who need different things from it, which is the only
// reason there are two templates rather than one with a flag.
public class SubmissionEmailTests
{
    private const string SiteUrl = "https://hyderabadlinks.com";
    private const string StaffUrl = "https://staff.hyderabadlinks.com";

    private static readonly DateTimeOffset Submitted = new(2026, 10, 20, 9, 30, 0, TimeSpan.Zero);

    // ------------------------------------------------------------------ the owner's copy
    private static EmailTemplates.ListingSubmitted Owners() => new("Ravi Plumbing", Submitted);

    [Fact]
    public void The_owner_is_told_it_is_waiting_and_when_it_went_in()
    {
        var email = EmailTemplates.ListingSubmittedEmail("owner@example.com", Owners(), SiteUrl);

        Assert.Equal("Ravi Plumbing is waiting to be reviewed", email.Subject);
        foreach (var body in new[] { email.TextBody, email.HtmlBody })
        {
            Assert.Contains("Ravi Plumbing", body);
            // 09:30 UTC is 15:00 in Hyderabad, where everyone reading this is.
            Assert.Contains("20 Oct 2026, 3:00 PM IST", body);
        }
    }

    [Fact]
    public void The_owner_is_promised_a_decision_either_way()
    {
        // Somebody whose listing is rejected should not learn it from silence.
        var email = EmailTemplates.ListingSubmittedEmail("owner@example.com", Owners(), SiteUrl);

        Assert.Contains("whichever way it goes", email.TextBody);
        Assert.Contains("whichever way it goes", email.HtmlBody);
    }

    [Fact]
    public void The_owner_is_promised_no_turnaround_time()
    {
        /* Nothing in this system measures or guarantees how long moderation takes, so "within 48
           hours" would be an invention - and the kind that generates a complaint on hour 49. */
        var email = EmailTemplates.ListingSubmittedEmail("owner@example.com", Owners(), SiteUrl);

        foreach (var invention in new[] { "hours", "working day", "business day", "within", "soon as possible" })
        {
            Assert.DoesNotContain(invention, email.TextBody, StringComparison.OrdinalIgnoreCase);
        }
    }

    [Fact]
    public void The_owner_is_told_they_can_still_edit_it()
    {
        var email = EmailTemplates.ListingSubmittedEmail("owner@example.com", Owners(), SiteUrl);

        Assert.Contains("still edit it while it waits", email.TextBody);
        Assert.Contains("https://hyderabadlinks.com/account/listings", email.TextBody);
    }

    [Fact]
    public void Without_a_site_address_the_owners_copy_carries_no_link()
    {
        var email = EmailTemplates.ListingSubmittedEmail("owner@example.com", Owners(), siteBaseUrl: null);

        Assert.DoesNotContain("http", email.TextBody);
        Assert.DoesNotContain("href", email.HtmlBody);
        Assert.Contains("Ravi Plumbing", email.TextBody);
    }

    // ------------------------------------------------------------------ the staff copy
    private static EmailTemplates.AdminListingSubmitted Staffs(
        bool resubmitted = false, string? ownerName = "Priya Sharma") =>
        new(4321, "Ravi Plumbing", "Madhapur", ownerName, Submitted, resubmitted);

    [Fact]
    public void The_staff_copy_reads_as_a_work_item()
    {
        var email = EmailTemplates.AdminListingSubmittedEmail("staff@example.com", Staffs(), StaffUrl);

        Assert.Contains("Review queue", email.Subject);
        foreach (var body in new[] { email.TextBody, email.HtmlBody })
        {
            // What, where, who, and the id to open - which is what moderation actually needs.
            Assert.Contains("4321", body);
            Assert.Contains("Ravi Plumbing", body);
            Assert.Contains("Madhapur", body);
            Assert.Contains("Priya Sharma", body);
        }
    }

    [Fact]
    public void An_unclaimed_listing_has_no_owner_line_rather_than_an_empty_one()
    {
        var email = EmailTemplates.AdminListingSubmittedEmail(
            "staff@example.com", Staffs(ownerName: null), StaffUrl);

        Assert.DoesNotContain("Owner", email.TextBody);
        Assert.DoesNotContain("Owner", email.HtmlBody);
        Assert.Contains("Ravi Plumbing", email.TextBody);
    }

    [Fact]
    public void A_resubmission_says_so_in_both_bodies()
    {
        // Worth saying: a resubmission should be read against the note the last moderator left.
        var first = EmailTemplates.AdminListingSubmittedEmail("staff@example.com", Staffs(), StaffUrl);
        var again = EmailTemplates.AdminListingSubmittedEmail(
            "staff@example.com", Staffs(resubmitted: true), StaffUrl);

        Assert.Contains("submitted", first.Subject);
        Assert.DoesNotContain("rejected before", first.TextBody);

        Assert.Contains("resubmitted", again.Subject);
        Assert.Contains("rejected before", again.TextBody);
        Assert.Contains("rejected before", again.HtmlBody);
    }

    [Fact]
    public void The_staff_copy_links_to_the_staff_site_and_not_the_public_one()
    {
        // Two different hosts. Pointing staff at the public site would be a dead end.
        var email = EmailTemplates.AdminListingSubmittedEmail("staff@example.com", Staffs(), StaffUrl);

        Assert.Contains("https://staff.hyderabadlinks.com/admin/listings", email.TextBody);
        Assert.DoesNotContain("hyderabadlinks.com/account", email.TextBody);
    }

    [Fact]
    public void Without_a_staff_address_the_listing_id_is_still_enough_to_find_it()
    {
        /* Email:StaffBaseUrl is unset until somebody sets it, because an admin notification with no
           link is useful and one with a wrong link is not. */
        var email = EmailTemplates.AdminListingSubmittedEmail("staff@example.com", Staffs(), staffBaseUrl: null);

        Assert.DoesNotContain("http", email.TextBody);
        Assert.DoesNotContain("href", email.HtmlBody);
        Assert.Contains("#4321", email.TextBody);
    }

    [Fact]
    public void A_business_name_cannot_inject_markup_into_either_copy()
    {
        var owners = EmailTemplates.ListingSubmittedEmail(
            "owner@example.com", new EmailTemplates.ListingSubmitted("<script>x</script>", Submitted), SiteUrl);
        var staffs = EmailTemplates.AdminListingSubmittedEmail(
            "staff@example.com",
            new EmailTemplates.AdminListingSubmitted(1, "<script>x</script>", "Madhapur", "<b>P</b>", Submitted, false),
            StaffUrl);

        foreach (var email in new[] { owners, staffs })
        {
            Assert.DoesNotContain("<script>", email.HtmlBody);
            Assert.Contains("&lt;script&gt;", email.HtmlBody);
        }
        Assert.DoesNotContain("<b>P</b>", staffs.HtmlBody);
    }

    [Fact]
    public void Both_produce_both_bodies_and_a_subject()
    {
        EmailMessage[] all =
        [
            EmailTemplates.ListingSubmittedEmail("owner@example.com", Owners(), SiteUrl),
            EmailTemplates.AdminListingSubmittedEmail("staff@example.com", Staffs(), StaffUrl),
        ];

        foreach (var email in all)
        {
            Assert.False(string.IsNullOrWhiteSpace(email.Subject));
            Assert.False(string.IsNullOrWhiteSpace(email.TextBody));
            Assert.StartsWith("<!doctype html>", email.HtmlBody);
            Assert.EndsWith("</html>", email.HtmlBody);
            Assert.DoesNotContain("<p>", email.TextBody);
        }
    }
}
