namespace BusinessDirectory.Api.Notifications;

/// <summary>
/// One email, already rendered. Both bodies are always present: a plain-text part because some
/// people and most spam filters prefer it, and an HTML part because most mail clients show it.
/// </summary>
/// <param name="To">A single recipient. Nothing we send goes to more than one person at a time.</param>
/// <param name="IdempotencyKey">
/// A stable key for this exact message, so a provider that supports one can refuse to deliver it
/// twice. <see cref="Notifier.DeliverAsync"/> fills it in from the notification row's id — the row
/// exists before anything is sent, so its id is the one thing that identifies the message and is
/// the same on a retry. Null means "no key", which a provider adapter treats as an ordinary send.
/// </param>
public sealed record EmailMessage(
    string To,
    string Subject,
    string TextBody,
    string HtmlBody,
    string? IdempotencyKey = null);

/// <summary>
/// Sends an email. The same shape as <see cref="Auth.ISmsSender"/>, for the same reason: the code
/// that wants to notify somebody should not know which provider is behind it, and in Development
/// there is no provider at all.
///
/// No provider implementation exists yet. Resend is the candidate (decision D14) but it has never
/// been configured or tested, and this project does not claim an integration works until it has been.
/// </summary>
public interface IEmailSender
{
    /// <summary>
    /// False when no provider is configured. Callers use it to skip work rather than to decide
    /// whether to record a notification: a notification that could not be sent is still worth a row.
    /// </summary>
    bool IsConfigured { get; }

    Task SendAsync(EmailMessage message, CancellationToken cancellationToken);
}

/// <summary>
/// Where email comes from and who a reply reaches. Nothing here has a production default: an unset
/// provider means email is simply not configured, which is honest.
/// </summary>
/// <param name="Provider">
/// Which provider to use ("console" in Development, "resend" once D14 is settled and tested).
/// </param>
/// <param name="ApiKey">
/// The provider's secret. It comes from Key Vault or an app setting, never from a committed file,
/// and it is never written to a log or an error message.
/// </param>
/// <param name="FromAddress">The envelope sender. Must be a domain the provider has verified.</param>
/// <param name="ReplyTo">
/// Where a reply should land when that is not the From address — an inbox a person actually reads.
/// </param>
/// <param name="SiteBaseUrl">
/// The public site, e.g. "https://hyderabadlinks.com". Email has no "current page", so a link in it
/// has to be absolute. Left unset, the templates leave the links out rather than printing a broken one.
/// </param>
/// <param name="StaffBaseUrl">
/// The staff site, for the links in an email addressed to staff rather than to an owner. A different
/// host from <paramref name="SiteBaseUrl"/>, and unset on purpose until somebody sets it: an admin
/// notification with no console link is still useful, one with a wrong link is not.
/// </param>
/// <param name="AdminAddress">
/// Where an admin notification goes — the shared staff inbox, not a person. Unset means the admin
/// notifications are simply not sent, which is the honest state for an environment that has not
/// named an inbox.
/// </param>
/// <param name="AllowedRecipients">
/// The only addresses delivery is allowed to reach, comma- or semicolon-separated. This is the QA
/// safety rail: with Resend's shared <c>onboarding@resend.dev</c> sender, Resend itself only accepts
/// the account owner's own address, and the point of naming it here is that an attempt to reach
/// anybody else is refused by <i>this</i> code, before a request leaves the machine, and recorded as
/// a failed notification saying why. Empty means nothing may be delivered at all unless
/// <paramref name="UnrestrictedSendApproved"/> says otherwise — fail closed, not fail open.
/// </param>
/// <param name="UnrestrictedSendApproved">
/// The deliberate, written-down decision to email the real world. Until it is true and an
/// allow-list is absent, <see cref="AllowListedEmailSender"/> refuses every send. The same shape as
/// <c>Payments:LiveModeApproved</c>, for the same reason: the dangerous state should need a sentence
/// somebody typed on purpose.
/// </param>
public sealed record EmailSettings(
    string? Provider,
    string? ApiKey,
    string? FromAddress,
    string? ReplyTo,
    string? SiteBaseUrl,
    string? StaffBaseUrl = null,
    string? AdminAddress = null,
    string? AllowedRecipients = null,
    bool UnrestrictedSendApproved = false)
{
    /// <summary>
    /// The addresses delivery may reach, normalised and de-duplicated. Empty when none is configured.
    ///
    /// Computed rather than stored on purpose. A record's <c>with</c> expression copies fields and
    /// does not re-run an initialiser, so a stored set would quietly go stale the first time a test
    /// or a caller wrote <c>settings with { AllowedRecipients = ... }</c> — and a stale allow-list is
    /// the one kind of bug this whole class exists to prevent.
    /// </summary>
    public IReadOnlySet<string> AllowedRecipientSet => RecipientAllowList.Parse(AllowedRecipients);

    public static EmailSettings Load(IConfiguration configuration) => new(
        configuration["Email:Provider"],
        /* `Resend:ApiKey` and `Resend:FromEmail` are read as a second choice because that is how the
           QA App Service was configured (`Resend__ApiKey`, `Resend__FromEmail`), and renaming a
           setting on a deployed environment restarts it. `Email:` wins where both exist, so the
           documented key is still the authoritative one and nothing silently prefers the alias.

           Note what this does NOT do: it does not make a provider out of a key. `Email:Provider`
           still has to say `resend`, or no provider is configured. A key appearing in configuration
           must never be the thing that switches real email on. */
        configuration["Email:ApiKey"] ?? configuration["Resend:ApiKey"],
        configuration["Email:FromAddress"] ?? configuration["Resend:FromEmail"],
        configuration["Email:ReplyTo"],
        configuration["Email:SiteBaseUrl"],
        configuration["Email:StaffBaseUrl"],
        configuration["Email:AdminAddress"],
        configuration["Email:AllowedRecipients"],
        configuration.GetValue("Email:UnrestrictedSendApproved", false));
}

/// <summary>
/// Development only: writes the whole message to the API console instead of sending it. This is how
/// the templates get checked on a laptop without a single real email leaving the machine.
/// </summary>
public sealed class ConsoleEmailSender(ILogger<ConsoleEmailSender> logger) : IEmailSender
{
    public bool IsConfigured => true;

    public Task SendAsync(EmailMessage message, CancellationToken cancellationToken)
    {
        // The plain-text body only: the HTML version says the same thing and would fill the console.
        logger.LogWarning(
            "DEVELOPMENT ONLY - email not sent. To: {To} | Subject: {Subject}\n{Body}",
            message.To, message.Subject, message.TextBody);
        return Task.CompletedTask;
    }
}

/// <summary>
/// Used everywhere except Development until a real provider is configured. It throws rather than
/// returning quietly, so nothing can report that an owner was told something when nobody was.
/// The callers treat that throw as a delivery failure and record it (see <see cref="Notifier"/>).
/// </summary>
public sealed class UnconfiguredEmailSender : IEmailSender
{
    public bool IsConfigured => false;

    public Task SendAsync(EmailMessage message, CancellationToken cancellationToken) =>
        throw new InvalidOperationException("No email provider is configured (Email:Provider).");
}
