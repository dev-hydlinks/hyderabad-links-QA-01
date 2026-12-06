using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Notifications;

/// <summary>
/// The welcome email, sent once, when an owner finishes registration.
///
/// <para>
/// <b>Why it is here and not inside the onboarding transaction.</b> Registration creates a user, a
/// business, a draft listing and an audit row in one transaction, and that transaction is the thing
/// the person actually asked for. A notification row written inside it would make a failure to
/// record the email a failure to register — and the one failure that is genuinely likely is a
/// <c>notifications.kind</c> this database's CHECK constraint has not heard of yet, because
/// <c>S0039</c> has not been applied. That is exactly the shape of accident that must not cost
/// somebody their account.
/// </para>
///
/// <para>
/// So it runs after the commit, on the same connection, in a transaction of its own, and every
/// failure inside it is logged and swallowed. <see cref="Payments.SubscriptionNotifications"/> is
/// built the same way for the same reason.
/// </para>
/// </summary>
public static class RegistrationNotifications
{
    /// <summary>
    /// Records and sends the welcome email. Call it <b>after</b> the onboarding transaction has
    /// committed, with the connection it used.
    ///
    /// <para>
    /// Duplicate protection is two-layered and belongs here rather than in the caller: the read
    /// below catches the ordinary repeat, and <c>S0039</c>'s unique index catches the race, through
    /// <see cref="Notifier.TryRecordPendingEmailAsync"/>. A second welcome email is not a small
    /// annoyance — it is the message that says "your account is ready", and sending it twice reads
    /// as a second account.
    /// </para>
    /// </summary>
    /// <param name="email">The address the owner typed during registration, already validated.</param>
    public static async Task SendWelcomeAsync(
        SqlConnection conn,
        Notifier notifier,
        long userId,
        string ownerName,
        string email,
        string businessName,
        ILogger logger,
        CancellationToken ct)
    {
        try
        {
            // Validated again at the boundary: ProfileValidator accepted it, but this is the value
            // that is about to become a notifications row whose CHECK constraint is stricter than
            // "contains an @", and a refused insert here would be a logged mystery.
            if (!EmailAddress.TryNormalize(email, out var recipient))
            {
                logger.LogInformation(
                    "User {UserId} registered without an address this API would send to, so no welcome email was sent.",
                    userId);
                return;
            }

            // Ever, not within a window: registration happens once per account, so an existing row
            // means the email has already been sent or is about to be.
            if (await Notifier.AlreadyRecordedAsync(
                    conn, null, NotificationKinds.OwnerRegistered, recipient, "user", userId, within: null, ct))
            {
                return;
            }

            long? notificationId;
            await using (var tx = (SqlTransaction)await conn.BeginTransactionAsync(ct))
            {
                notificationId = await Notifier.TryRecordPendingEmailAsync(
                    conn, tx, NotificationKinds.OwnerRegistered, recipient, userId, "user", userId, ct);
                await tx.CommitAsync(ct);
            }

            if (notificationId is null)
            {
                // The unique index refused it: another request got there first. Nothing to do.
                return;
            }

            var message = EmailTemplates.OwnerWelcomeEmail(
                recipient,
                new EmailTemplates.OwnerWelcome(
                    ownerName,
                    businessName,
                    /* Always true as onboarding stands: it asks for a business name, an area and a
                       category, and a reviewer needs the address and the description, which is why
                       the listing it creates is a draft. Passed as a fact rather than assumed inside
                       the template, so the wording follows the form if the form ever changes. */
                    NeedsAddressAndDescription: true),
                notifier.SiteBaseUrl);

            await notifier.DeliverAsync(conn, notificationId.Value, message, ct);
        }
        catch (Exception ex) when (ex is SqlException or InvalidOperationException)
        {
            logger.LogError(
                ex,
                "User {UserId} registered but the welcome email could not be prepared. The account and its listing are unaffected.",
                userId);
        }
    }
}
