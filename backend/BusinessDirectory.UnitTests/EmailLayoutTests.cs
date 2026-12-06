using System.Text;
using BusinessDirectory.Api.Notifications;

namespace BusinessDirectory.UnitTests;

// The shell every email sits inside. Nothing here can tell you whether it looks right in Outlook -
// only a real client can. What it can pin are the properties the templates depend on, each of which
// has a way of being broken by a well-meant tidy-up:
//
//   * the chrome carries no links, so a template that has no URL to print produces an email with
//     none in it;
//   * the document is a complete document, because a mail client given a fragment renders it as one;
//   * everything that goes in is escaped, because a business name is whatever somebody typed.
public class EmailLayoutTests
{
    private static string Render(string title, string body)
    {
        var html = new StringBuilder();
        EmailLayout.Open(html, title);
        html.Append(body);
        EmailLayout.Close(html);
        return html.ToString();
    }

    [Fact]
    public void It_produces_one_complete_document()
    {
        var html = Render("A title", "<p>content</p>");

        Assert.StartsWith("<!doctype html>", html);
        Assert.EndsWith("</html>", html);
        Assert.Contains("<body", html);
        Assert.Contains("</body>", html);
    }

    [Fact]
    public void The_chrome_contains_no_link_at_all()
    {
        /* Load-bearing. EmailTemplatesTests asserts that an approval email for a listing with no
           public page yet contains no "href" anywhere - so a footer link to the site, however
           sensible it looks, would break a promise about a different email entirely. */
        var html = Render("A title", "just words");

        Assert.DoesNotContain("href", html);
        Assert.DoesNotContain("http", html);
    }

    [Fact]
    public void The_title_is_the_preheader_and_the_headline_and_the_document_title()
    {
        // Three places, one string: the inbox list line, the heading inside the card, and the tab
        // title of whatever opens it.
        var html = Render("Ravi Plumbing is now live", "body");

        Assert.Equal(3, CountOccurrences(html, "Ravi Plumbing is now live"));
    }

    [Fact]
    public void A_title_cannot_inject_markup()
    {
        // A title is built from a business name, which is whatever its owner typed.
        var html = Render("<script>alert(1)</script>", "body");

        Assert.DoesNotContain("<script>", html);
        Assert.Contains("&lt;script&gt;", html);
    }

    [Fact]
    public void It_is_responsive_and_says_so_in_both_the_ways_that_work()
    {
        var html = Render("A title", "body");

        // The viewport meta tag, for the phone, and one media query for the clients that keep
        // <style> in the head. Everything the query changes also has a correct inline value, so a
        // client that drops it gets the desktop layout rather than a broken one.
        Assert.Contains("name=\"viewport\"", html);
        Assert.Contains("@media only screen and (max-width:620px)", html);
        Assert.Contains("max-width:600px", html);
    }

    [Fact]
    public void The_brand_appears_in_the_masthead_and_the_footer()
    {
        var html = Render("A title", "body");

        Assert.Equal(2, CountOccurrences(html, EmailLayout.BrandName));
    }

    // ------------------------------------------------------------------ the pieces
    [Fact]
    public void A_paragraph_escapes_its_content() =>
        Assert.Equal("<p style=\"margin:0 0 14px\">Ravi &amp; Sons</p>", EmailLayout.Paragraph("Ravi & Sons"));

    [Fact]
    public void A_detail_row_escapes_both_halves()
    {
        var row = EmailLayout.Detail("From", "<b>Priya</b>");

        Assert.Contains("From", row);
        Assert.Contains("&lt;b&gt;Priya&lt;/b&gt;", row);
        Assert.DoesNotContain("<b>", row);
    }

    [Fact]
    public void A_quote_keeps_the_line_breaks_somebody_typed()
    {
        // A customer's message and a moderator's reason are both multi-line, and the breaks are part
        // of what they wrote.
        var quote = EmailLayout.Quote("line one\nline two");

        Assert.Contains("white-space:pre-wrap", quote);
        Assert.Contains("line one\nline two", quote);
    }

    [Fact]
    public void A_button_with_no_url_is_nothing_at_all()
    {
        /* This is what lets a template call Button unconditionally. Returning an empty string, not a
           disabled-looking button and not href="" - ListingAlertsTests asserts that href="" never
           appears. */
        Assert.Equal(string.Empty, EmailLayout.Button(null, "Go"));
        Assert.Equal(string.Empty, EmailLayout.Button("   ", "Go"));
        Assert.Equal(string.Empty, EmailLayout.TextLink(null, "Go"));
    }

    [Fact]
    public void A_button_with_a_url_is_a_table_not_a_styled_link()
    {
        // Outlook ignores padding on inline elements, which turns a padded link into unreadable text
        // on a coloured strip.
        var button = EmailLayout.Button("https://example.com/account", "Open your listings");

        Assert.Contains("<table", button);
        Assert.Contains("href=\"https://example.com/account\"", button);
        Assert.Contains("Open your listings", button);
    }

    [Fact]
    public void A_url_in_a_button_is_escaped()
    {
        var button = EmailLayout.Button("https://example.com/a\"onmouseover=\"x", "Go");

        Assert.DoesNotContain("onmouseover=\"x", button);
        Assert.Contains("&quot;", button);
    }

    private static int CountOccurrences(string haystack, string needle)
    {
        var count = 0;
        for (var at = haystack.IndexOf(needle, StringComparison.Ordinal);
             at >= 0;
             at = haystack.IndexOf(needle, at + needle.Length, StringComparison.Ordinal))
        {
            count++;
        }
        return count;
    }
}
