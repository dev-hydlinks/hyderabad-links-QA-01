using BusinessDirectory.Api.Notifications;

namespace BusinessDirectory.UnitTests;

// The welcome email. It is the only one that is not about something that happened to a listing, so
// it is the one most at risk of drifting into marketing - which is what most of these assert.
public class WelcomeEmailTests
{
    private const string SiteUrl = "https://hyderabadlinks.com";

    private static EmailTemplates.OwnerWelcome Welcome(bool needsMore = true) =>
        new("Priya Sharma", "Ravi Plumbing", needsMore);

    [Fact]
    public void It_names_the_person_and_the_business_in_both_bodies()
    {
        var email = EmailTemplates.OwnerWelcomeEmail("owner@example.com", Welcome(), SiteUrl);

        Assert.Equal("owner@example.com", email.To);
        Assert.Contains("Priya Sharma", email.Subject);

        foreach (var body in new[] { email.TextBody, email.HtmlBody })
        {
            Assert.Contains("Priya Sharma", body);
            Assert.Contains("Ravi Plumbing", body);
        }
    }

    [Fact]
    public void It_says_the_listing_is_a_draft_and_private()
    {
        // The single most useful fact for somebody who has just registered and cannot find their
        // business on the site.
        var email = EmailTemplates.OwnerWelcomeEmail("owner@example.com", Welcome(), SiteUrl);

        foreach (var body in new[] { email.TextBody, email.HtmlBody })
        {
            Assert.Contains("draft", body);
            Assert.Contains("Nobody can see a draft but you", body);
        }
    }

    [Fact]
    public void It_names_the_two_fields_a_reviewer_needs()
    {
        /* Onboarding asks for a business name, an area and a category; a reviewer needs the address
           and a description. Saying which two is the difference between a useful email and a
           greeting. */
        var email = EmailTemplates.OwnerWelcomeEmail("owner@example.com", Welcome(needsMore: true), SiteUrl);

        foreach (var body in new[] { email.TextBody, email.HtmlBody })
        {
            Assert.Contains("address", body);
            Assert.Contains("description", body);
        }
    }

    [Fact]
    public void A_complete_listing_is_not_told_to_add_anything()
    {
        var email = EmailTemplates.OwnerWelcomeEmail("owner@example.com", Welcome(needsMore: false), SiteUrl);

        Assert.DoesNotContain("it needs two more things", email.TextBody);
        Assert.Contains("Submit it when you are ready", email.TextBody);
    }

    [Fact]
    public void It_links_to_the_listings_page_that_exists()
    {
        var email = EmailTemplates.OwnerWelcomeEmail("owner@example.com", Welcome(), SiteUrl);

        Assert.Contains("https://hyderabadlinks.com/account/listings", email.TextBody);
        Assert.Contains("https://hyderabadlinks.com/account/listings", email.HtmlBody);
    }

    [Fact]
    public void Without_a_site_address_it_carries_no_link_at_all()
    {
        var email = EmailTemplates.OwnerWelcomeEmail("owner@example.com", Welcome(), siteBaseUrl: null);

        Assert.DoesNotContain("http", email.TextBody);
        Assert.DoesNotContain("href", email.HtmlBody);
        // The content is still all there: the email is useful without the link.
        Assert.Contains("Ravi Plumbing", email.TextBody);
    }

    [Fact]
    public void It_sells_nothing_and_promises_nothing()
    {
        /* No plan pitch, no feature tour, no claim about traffic or customers. Nothing in this
           system measures any of that, so an email that implied it would be inventing. */
        var email = EmailTemplates.OwnerWelcomeEmail("owner@example.com", Welcome(), SiteUrl);

        foreach (var word in new[] { "upgrade", "Verified plan", "₹", "offer", "discount", "free trial", "views" })
        {
            Assert.DoesNotContain(word, email.TextBody, StringComparison.OrdinalIgnoreCase);
        }
    }

    [Fact]
    public void It_says_there_is_no_password_because_there_is_not_one()
    {
        // Owners sign in with a code sent to their mobile. A welcome email that said nothing about
        // that would leave somebody hunting for a password they were never given.
        var email = EmailTemplates.OwnerWelcomeEmail("owner@example.com", Welcome(), SiteUrl);

        Assert.Contains("no password to remember", email.TextBody);
    }

    [Fact]
    public void A_name_or_a_business_name_cannot_inject_markup()
    {
        var email = EmailTemplates.OwnerWelcomeEmail(
            "owner@example.com",
            new EmailTemplates.OwnerWelcome("<script>alert(1)</script>", "Ravi & Sons <Plumbing>", true),
            SiteUrl);

        Assert.DoesNotContain("<script>", email.HtmlBody);
        Assert.Contains("&lt;script&gt;", email.HtmlBody);
        Assert.Contains("Ravi &amp; Sons &lt;Plumbing&gt;", email.HtmlBody);
        // The plain-text part is not markup, so it keeps what was typed.
        Assert.Contains("Ravi & Sons <Plumbing>", email.TextBody);
    }

    [Fact]
    public void It_produces_both_bodies_and_a_subject()
    {
        var email = EmailTemplates.OwnerWelcomeEmail("owner@example.com", Welcome(), SiteUrl);

        Assert.False(string.IsNullOrWhiteSpace(email.Subject));
        Assert.False(string.IsNullOrWhiteSpace(email.TextBody));
        Assert.StartsWith("<!doctype html>", email.HtmlBody);
        Assert.EndsWith("</html>", email.HtmlBody);
        Assert.DoesNotContain("<p>", email.TextBody);
    }
}
