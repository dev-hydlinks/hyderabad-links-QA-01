using BusinessDirectory.Api.Notifications;

namespace BusinessDirectory.UnitTests;

// The setting that decides who email may reach. It is typed into an App Service settings box by a
// person, so the parsing has to forgive the ways a person writes a list - and it must never forgive
// its way into permitting something that was not written down.
public class RecipientAllowListTests
{
    [Theory]
    [InlineData("one@example.com")]
    [InlineData(" one@example.com ")]
    [InlineData("ONE@Example.com")]
    public void One_address_however_it_is_typed(string configured) =>
        Assert.Equal(["one@example.com"], RecipientAllowList.Parse(configured));

    [Theory]
    [InlineData("a@example.com,b@example.com")]
    [InlineData("a@example.com, b@example.com")]
    [InlineData("a@example.com; b@example.com")]
    [InlineData("a@example.com b@example.com")]
    [InlineData("a@example.com\nb@example.com")]
    [InlineData("a@example.com,,  ;b@example.com")]
    public void Commas_semicolons_spaces_and_newlines_all_separate(string configured)
    {
        var allowed = RecipientAllowList.Parse(configured);

        Assert.Equal(2, allowed.Count);
        Assert.Contains("a@example.com", allowed);
        Assert.Contains("b@example.com", allowed);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    public void Nothing_configured_is_an_empty_set_not_a_wildcard(string? configured) =>
        // Empty has to mean "nobody". If it meant "everybody", forgetting the setting would be the
        // most dangerous thing a deployment could do, and the easiest.
        Assert.Empty(RecipientAllowList.Parse(configured));

    [Fact]
    public void An_entry_that_is_not_an_address_is_dropped_rather_than_kept()
    {
        // A typo should let fewer messages out, never more - and never sit in the set as an
        // unmatchable string that looks like protection.
        var allowed = RecipientAllowList.Parse("good@example.com, rubbish, also-bad@, @nope.com");

        Assert.Equal(["good@example.com"], allowed);
    }

    [Fact]
    public void A_duplicate_is_counted_once()
    {
        var allowed = RecipientAllowList.Parse("a@example.com, A@EXAMPLE.COM, a@example.com");

        Assert.Single(allowed);
    }

    [Fact]
    public void No_entry_can_hold_a_newline()
    {
        /* This is the property that matters, and it is narrower than it first looks. The newline is a
           separator, so "a@example.com\nBcc: x@example.com" becomes three pieces - "a@example.com",
           "Bcc:" (dropped, not an address) and "x@example.com" (kept). So pasting that into the
           setting does allow two addresses; what it cannot do is put a single entry with a header in
           it on the list, which is the thing that would travel into a provider's API.

           Worth being clear about why the first part is not a hole: this setting is server
           configuration. Whoever can write it can already write two addresses on two lines and mean
           it. The untrusted address is the recipient, and that one is checked against this list
           rather than added to it. */
        var allowed = RecipientAllowList.Parse("a@example.com\nBcc: x@example.com");

        Assert.All(allowed, address =>
        {
            Assert.DoesNotContain("\n", address);
            Assert.DoesNotContain("\r", address);
            Assert.DoesNotContain(" ", address);
        });
        Assert.Contains("a@example.com", allowed);
        Assert.DoesNotContain("Bcc:", allowed);
    }

    // ------------------------------------------------------------------ the decision
    [Fact]
    public void An_allow_listed_address_is_permitted()
    {
        var allowed = RecipientAllowList.Parse("a@example.com");

        Assert.True(RecipientAllowList.Permits(allowed, unrestrictedApproved: false, "a@example.com"));
        Assert.False(RecipientAllowList.Permits(allowed, unrestrictedApproved: false, "b@example.com"));
    }

    [Fact]
    public void Approving_unrestricted_sending_permits_anybody()
    {
        // The deliberate, written-down live setting. Nothing else opens this door.
        Assert.True(RecipientAllowList.Permits(
            RecipientAllowList.Parse(null), unrestrictedApproved: true, "anyone@example.com"));
    }
}
