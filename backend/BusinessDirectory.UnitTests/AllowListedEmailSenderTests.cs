using BusinessDirectory.Api.Notifications;
using Microsoft.Extensions.Logging.Abstractions;

namespace BusinessDirectory.UnitTests;

// The last thing between a rendered message and a real inbox.
//
// These are the tests that matter most for QA: the environment's whole protection against emailing
// real customers while the integration is being proved is this one class, so what it refuses - and
// that a refusal is loud rather than quiet - is worth pinning precisely.
public class AllowListedEmailSenderTests
{
    /// <summary>Records what it was asked to send, and whether it was asked at all.</summary>
    private sealed class RecordingSender(bool configured = true) : IEmailSender
    {
        public bool IsConfigured { get; } = configured;

        public List<EmailMessage> Sent { get; } = [];

        public Task SendAsync(EmailMessage message, CancellationToken cancellationToken)
        {
            Sent.Add(message);
            return Task.CompletedTask;
        }
    }

    private static EmailSettings Settings(string? allowed = null, bool unrestricted = false) =>
        new("resend", "re_test_key", "no-reply@example.com", null, "https://example.com",
            StaffBaseUrl: null, AdminAddress: null, AllowedRecipients: allowed,
            UnrestrictedSendApproved: unrestricted);

    private static (AllowListedEmailSender Sender, RecordingSender Inner) Build(
        string? allowed = null, bool unrestricted = false, bool innerConfigured = true)
    {
        var inner = new RecordingSender(innerConfigured);
        return (
            new AllowListedEmailSender(inner, Settings(allowed, unrestricted),
                NullLogger<AllowListedEmailSender>.Instance),
            inner);
    }

    private static EmailMessage To(string recipient) =>
        new(recipient, "A subject", "Plain text", "<p>Html</p>");

    // ------------------------------------------------------------------ fail closed
    [Fact]
    public async Task With_no_allow_list_and_no_approval_nothing_is_delivered()
    {
        /* The direction of this failure is the whole design. An environment that has forgotten to
           name its one verified address sends no email, rather than sending to whatever real people
           happen to be in the database. */
        var (sender, inner) = Build(allowed: null);

        var refusal = await Assert.ThrowsAsync<InvalidOperationException>(() =>
            sender.SendAsync(To("owner@example.com"), default));

        Assert.Empty(inner.Sent);
        Assert.Contains("Email:AllowedRecipients", refusal.Message);
    }

    [Fact]
    public void With_no_allow_list_it_does_not_claim_to_be_configured() =>
        // Reporting "configured" while refusing every message is the half-configuration problem one
        // layer up.
        Assert.False(Build(allowed: null).Sender.IsConfigured);

    [Fact]
    public void A_usable_allow_list_over_a_configured_provider_is_configured() =>
        Assert.True(Build(allowed: "owner@example.com").Sender.IsConfigured);

    [Fact]
    public void An_unconfigured_provider_underneath_is_still_unconfigured() =>
        Assert.False(Build(allowed: "owner@example.com", innerConfigured: false).Sender.IsConfigured);

    // ------------------------------------------------------------------ who gets through
    [Fact]
    public async Task An_allow_listed_recipient_is_passed_through()
    {
        var (sender, inner) = Build(allowed: "owner@example.com");

        await sender.SendAsync(To("owner@example.com"), default);

        Assert.Single(inner.Sent);
        Assert.Equal("owner@example.com", inner.Sent[0].To);
    }

    [Fact]
    public async Task Anybody_else_is_refused_and_nothing_is_sent()
    {
        var (sender, inner) = Build(allowed: "verified@example.com");

        var refusal = await Assert.ThrowsAsync<InvalidOperationException>(() =>
            sender.SendAsync(To("a.real.customer@example.com"), default));

        Assert.Empty(inner.Sent);
        // The reason has to name the address, because it ends up in the notifications row that a
        // person later reads to find out why nothing arrived.
        Assert.Contains("a.real.customer@example.com", refusal.Message);
        Assert.Contains("Nothing was sent", refusal.Message);
    }

    [Theory]
    [InlineData("OWNER@Example.com")]
    [InlineData("  owner@example.com  ")]
    public async Task Matching_ignores_case_and_padding(string recipient)
    {
        // The address comes out of the database as somebody typed it; the allow-list is a setting
        // somebody else typed. Neither should have to match the other's keyboard habits.
        var (sender, inner) = Build(allowed: "owner@example.com");

        await sender.SendAsync(To(recipient), default);

        Assert.Equal("owner@example.com", inner.Sent[0].To);
    }

    [Fact]
    public async Task Approving_unrestricted_sending_lets_everybody_through()
    {
        var (sender, inner) = Build(allowed: null, unrestricted: true);

        await sender.SendAsync(To("anyone@example.com"), default);

        Assert.Single(inner.Sent);
    }

    // ------------------------------------------------------------------ what is not an address
    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("not-an-address")]
    [InlineData("owner@example.com\nBcc: someone.else@example.com")]
    [InlineData("owner@example.com\r\nBcc: someone.else@example.com")]
    public async Task Something_that_is_not_one_address_never_reaches_the_provider(string recipient)
    {
        /* A newline in a recipient is how an extra header reaches a provider's API. The callers
           validate too; this is the one place every send goes through, so it checks again. */
        var (sender, inner) = Build(allowed: "owner@example.com", unrestricted: true);

        await Assert.ThrowsAsync<InvalidOperationException>(() => sender.SendAsync(To(recipient), default));

        Assert.Empty(inner.Sent);
    }

    [Fact]
    public async Task A_refusal_does_not_put_the_recipient_in_the_message_when_there_is_no_recipient()
    {
        // Nothing to name, so the subject is what makes the row findable.
        var (sender, _) = Build(allowed: "owner@example.com");

        var refusal = await Assert.ThrowsAsync<InvalidOperationException>(() =>
            sender.SendAsync(To("   "), default));

        Assert.Contains("A subject", refusal.Message);
    }

    // ------------------------------------------------------------------ what it passes on
    [Fact]
    public async Task The_message_reaches_the_provider_otherwise_unchanged()
    {
        var (sender, inner) = Build(allowed: "owner@example.com");
        var message = new EmailMessage(
            "owner@example.com", "Subject", "Text", "<p>Html</p>", IdempotencyKey: "hl-notification-7");

        await sender.SendAsync(message, default);

        Assert.Equal(message, inner.Sent[0]);
    }
}
