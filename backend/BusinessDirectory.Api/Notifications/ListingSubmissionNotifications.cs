using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Notifications;

/// <summary>
/// The two emails one submission sends: the owner's acknowledgement, and the staff inbox's work item.
///
/// <para>
/// Both go out after the owner's transaction has committed, in transactions of their own, with every
/// failure logged and swallowed — the same arrangement as
/// <see cref="RegistrationNotifications"/> and <see cref="Payments.SubscriptionNotifications"/>, and
/// for the same reason: a listing that reached the queue matters more than an email about it, and
/// the kinds these write need <c>S0039</c>, which a database may not have yet.
/// </para>
///
/// <para>
/// <b>Two listings' worth of care about duplicates.</b> A submission is not a once-ever event: a
/// rejected listing is corrected and submitted again, and that second submission is real news for
/// both readers. So the guard is a short window rather than a unique index — long enough to absorb a
/// double-tapped button or the save-then-submit pair that the dashboard can produce in one sitting,
/// short enough that next week's genuine resubmission is not swallowed.
/// </para>
/// </summary>
public static class ListingSubmissionNotifications
{
    /// <summary>
    /// How close together two submissions of one listing have to be before the second is treated as
    /// the same event. Fifteen minutes: an owner correcting a rejection comes back in hours or days,
    /// and the accidental repeats all happen in seconds.
    /// </summary>
    public static readonly TimeSpan DuplicateWindow = TimeSpan.FromMinutes(15);

    /// <summary>What both emails need, read once from the database after the submission is committed.</summary>
    private sealed record Details(
        string BusinessName,
        string LocalityName,
        string? OwnerName,
        DateTimeOffset SubmittedAt,
        bool Resubmitted);

    /// <summary>
    /// Sends what this submission is worth sending: an acknowledgement to the owner if they have an
    /// address, and a work item to the staff inbox if one is configured. Neither is required for the
    /// other to go out.
    /// </summary>
    /// <param name="wasRejected">
    /// The listing's status immediately before the submission. The caller knows it; reading it back
    /// afterwards would find <c>pending_review</c> and lose the distinction.
    /// </param>
    public static async Task SendSubmittedAsync(
        SqlConnection conn,
        Notifier notifier,
        EmailSettings settings,
        long listingId,
        bool wasRejected,
        ILogger logger,
        CancellationToken ct)
    {
        try
        {
            var details = await ReadDetails(conn, listingId, wasRejected, ct);
            if (details is null)
            {
                return;
            }

            await TellTheOwner(conn, notifier, listingId, details, logger, ct);
            await TellTheStaff(conn, notifier, settings, listingId, details, logger, ct);
        }
        catch (Exception ex) when (ex is SqlException or InvalidOperationException)
        {
            logger.LogError(
                ex,
                "Listing {ListingId} entered the review queue but the notifications about it could not be prepared. The submission is unaffected.",
                listingId);
        }
    }

    private static async Task TellTheOwner(
        SqlConnection conn,
        Notifier notifier,
        long listingId,
        Details details,
        ILogger logger,
        CancellationToken ct)
    {
        // No address on file is the ordinary case for an owner who signed in by phone and never
        // typed an email. Nothing to send, and nothing is wrong.
        var owner = await OwnerLookup.ForListing(conn, null, listingId, ct);
        if (owner is null)
        {
            return;
        }

        if (await Notifier.AlreadyRecordedAsync(
                conn, null, NotificationKinds.ListingSubmitted, owner.Email, "listing", listingId,
                DuplicateWindow, ct))
        {
            logger.LogInformation(
                "Listing {ListingId} was submitted again within {Minutes} minutes, so no second acknowledgement was sent.",
                listingId, DuplicateWindow.TotalMinutes);
            return;
        }

        long? notificationId;
        await using (var tx = (SqlTransaction)await conn.BeginTransactionAsync(ct))
        {
            notificationId = await Notifier.TryRecordPendingEmailAsync(
                conn, tx, NotificationKinds.ListingSubmitted, owner.Email, owner.UserId, "listing", listingId, ct);
            await tx.CommitAsync(ct);
        }

        if (notificationId is null)
        {
            return;
        }

        var message = EmailTemplates.ListingSubmittedEmail(
            owner.Email,
            new EmailTemplates.ListingSubmitted(details.BusinessName, details.SubmittedAt),
            notifier.SiteBaseUrl);

        await notifier.DeliverAsync(conn, notificationId.Value, message, ct);
    }

    private static async Task TellTheStaff(
        SqlConnection conn,
        Notifier notifier,
        EmailSettings settings,
        long listingId,
        Details details,
        ILogger logger,
        CancellationToken ct)
    {
        /* No inbox named, nothing sent, and that is the right default rather than a gap: picking an
           address for staff mail is a decision somebody makes, not one this code can guess. Staff
           also have the queue itself, which is the surface they actually work from. */
        if (!EmailAddress.TryNormalize(settings.AdminAddress, out var inbox))
        {
            if (!string.IsNullOrWhiteSpace(settings.AdminAddress))
            {
                logger.LogWarning(
                    "Email:AdminAddress is set but is not an address this API will send to, so no staff notification was sent.");
            }
            return;
        }

        if (await Notifier.AlreadyRecordedAsync(
                conn, null, NotificationKinds.AdminListingSubmitted, inbox, "listing", listingId,
                DuplicateWindow, ct))
        {
            return;
        }

        long? notificationId;
        await using (var tx = (SqlTransaction)await conn.BeginTransactionAsync(ct))
        {
            /* user_id is null: the recipient is an inbox, not an account. The column exists to tie a
               notification to the person it was about, and nobody owns this one. */
            notificationId = await Notifier.TryRecordPendingEmailAsync(
                conn, tx, NotificationKinds.AdminListingSubmitted, inbox, userId: null, "listing", listingId, ct);
            await tx.CommitAsync(ct);
        }

        if (notificationId is null)
        {
            return;
        }

        var message = EmailTemplates.AdminListingSubmittedEmail(
            inbox,
            new EmailTemplates.AdminListingSubmitted(
                listingId,
                details.BusinessName,
                details.LocalityName,
                details.OwnerName,
                details.SubmittedAt,
                details.Resubmitted),
            // The staff site, not the public one. Unset, the email still carries the listing id.
            settings.StaffBaseUrl);

        await notifier.DeliverAsync(conn, notificationId.Value, message, ct);
    }

    /// <summary>
    /// The business name, the area, the owner's name when there is one, and when the row last
    /// changed — which, read immediately after the submission committed, is when it was submitted.
    /// </summary>
    private static async Task<Details?> ReadDetails(
        SqlConnection conn, long listingId, bool wasRejected, CancellationToken ct)
    {
        await using var command = new SqlCommand(
            @"SELECT TOP (1) b.name, lo.name, u.name, li.updated_at
              FROM dbo.listings li
              JOIN dbo.businesses b ON b.id = li.business_id
              JOIN dbo.localities lo ON lo.id = li.locality_id
              LEFT JOIN dbo.business_members bm ON bm.business_id = li.business_id AND bm.role = 'owner'
              LEFT JOIN dbo.users u ON u.id = bm.user_id
              WHERE li.id = @listing
              ORDER BY bm.created_at, u.id", conn);
        command.Parameters.AddWithValue("listing", listingId);

        await using var reader = await command.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct))
        {
            return null;
        }

        return new Details(
            reader.GetString(0),
            reader.GetString(1),
            reader.IsDBNull(2) ? null : reader.GetString(2),
            reader.GetFieldValue<DateTimeOffset>(3),
            wasRejected);
    }
}
