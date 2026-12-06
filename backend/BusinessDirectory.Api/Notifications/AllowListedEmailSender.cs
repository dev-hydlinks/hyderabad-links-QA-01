namespace BusinessDirectory.Api.Notifications;

/// <summary>
/// The last thing between a rendered message and a real inbox.
///
/// <para>
/// It wraps a provider adapter and refuses anything the configuration has not explicitly permitted.
/// Two refusals, in this order:
/// </para>
///
/// <list type="number">
/// <item><b>An address we would not send to.</b> <see cref="EmailAddress.TryNormalize"/> again, at
/// the boundary — not because the callers skip it, but because this is the one place every send goes
/// through, and a newline in a recipient is how a header reaches a provider's API. Belt and braces
/// on the cheapest possible check.</item>
/// <item><b>An address not on the allow-list.</b> With no allow-list and no explicit approval,
/// <i>nothing</i> may be delivered. That is the deliberate direction of the failure: a QA
/// environment that has forgotten to name its one verified address sends no email, rather than
/// sending to whatever real people happen to be in the database.</item>
/// </list>
///
/// <para>
/// <b>Why a refusal throws rather than returning quietly.</b> The caller is always
/// <see cref="Notifier.DeliverAsync"/>, which turns a throw into a <c>failed</c> notification row
/// carrying the reason. So a blocked message is visible afterwards, in the same place a bounce or a
/// dead API key would be, and nothing reports that somebody was told something when nobody was.
/// Returning quietly would mark the row <c>sent</c>, which would be a lie.
/// </para>
///
/// <para>
/// <b>Why only the real provider is wrapped.</b> <see cref="ConsoleEmailSender"/> sends nothing by
/// construction, so wrapping it would add no safety and would stop a developer from checking a
/// template on their laptop. <see cref="UnconfiguredEmailSender"/> already refuses everything. This
/// exists for the adapter that can actually reach somebody.
/// </para>
/// </summary>
public sealed class AllowListedEmailSender(
    IEmailSender inner,
    EmailSettings settings,
    ILogger<AllowListedEmailSender> logger) : IEmailSender
{
    /// <summary>The adapter underneath, for a test or a diagnostic that needs to see through.</summary>
    public IEmailSender Inner => inner;

    /// <summary>
    /// True only when the provider underneath can send <i>and</i> this is allowed to let something
    /// through. Reporting "configured" while refusing every message would be the half-configuration
    /// problem the provider adapter already guards against, one layer up.
    /// </summary>
    public bool IsConfigured => inner.IsConfigured && DeliveryIsPermittedAtAll;

    /// <summary>
    /// Whether any address at all may be reached: one named, or unrestricted sending approved.
    /// </summary>
    public bool DeliveryIsPermittedAtAll =>
        settings.UnrestrictedSendApproved || settings.AllowedRecipientSet.Count > 0;

    public async Task SendAsync(EmailMessage message, CancellationToken cancellationToken)
    {
        if (!EmailAddress.TryNormalize(message.To, out var recipient))
        {
            // No recipient in the message, so nothing to name: the subject is enough to find the row.
            throw new InvalidOperationException(
                $"The recipient of \"{message.Subject}\" is not an address this API will send to.");
        }

        if (!DeliveryIsPermittedAtAll)
        {
            throw new InvalidOperationException(
                "Email delivery is restricted and no recipient is allowed: set Email:AllowedRecipients "
                + "to the address verified with the provider, or Email:UnrestrictedSendApproved to true "
                + "once sending to everybody has been approved.");
        }

        if (!RecipientAllowList.Permits(settings.AllowedRecipientSet, settings.UnrestrictedSendApproved, recipient))
        {
            /* The address is logged, and that is a considered choice: it is already stored in
               dbo.notifications.recipient, it is the only thing that makes this line actionable, and
               it is not a secret. The API key is the secret, and it is not in this class at all. */
            logger.LogWarning(
                "Email to {Recipient} was not sent: it is not in Email:AllowedRecipients. Subject: {Subject}",
                recipient, message.Subject);

            throw new InvalidOperationException(
                $"Email delivery is restricted to Email:AllowedRecipients, and {recipient} is not on it. "
                + "Nothing was sent.");
        }

        // Normalised on the way through, so the provider sees the same address the allow-list matched
        // rather than whatever casing or padding came out of the database.
        await inner.SendAsync(message with { To = recipient }, cancellationToken);
    }
}
