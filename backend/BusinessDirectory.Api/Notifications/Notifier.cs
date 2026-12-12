using System.Data;
using BusinessDirectory.Api.Data;
using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Notifications;

/// <summary>The events we notify somebody about. These are the values the V0010 CHECK constraint allows.</summary>
public static class NotificationKinds
{
    public const string EnquiryReceived = "enquiry_received";
    public const string ListingApproved = "listing_approved";
    public const string ListingRejected = "listing_rejected";

    /// <summary>A paid period started or was renewed. Allowed by notifications_kind_check from S0013.</summary>
    public const string SubscriptionActivated = "subscription_activated";

    /// <summary>Staff asked the owner to correct something. Allowed by notifications_kind_check from S0017.</summary>
    public const string ListingAlert = "listing_alert";

    /// <summary>
    /// An owner finished registration and gave us an email address for the first time. Allowed by
    /// notifications_kind_check from <b>S0039</b>, and its subject is the user rather than a listing,
    /// which the same migration admits into notifications_subject_type_check.
    /// </summary>
    public const string OwnerRegistered = "owner_registered";

    /// <summary>
    /// The owner's own confirmation that a listing has gone into the review queue. S0039.
    /// </summary>
    public const string ListingSubmitted = "listing_submitted";

    /// <summary>
    /// Staff's copy of the same event: something is waiting to be reviewed. S0039. The recipient is
    /// the shared staff inbox from <c>Email:AdminAddress</c>, so this is the one kind whose row has
    /// no <c>user_id</c>.
    /// </summary>
    public const string AdminListingSubmitted = "admin_listing_submitted";

    /// <summary>
    /// The kinds <b>S0039</b> adds. Nothing reads this at runtime; it exists so the list of kinds
    /// that need a schema newer than S0038 is written down in one place next to the constants, and
    /// so a test can assert the API and the migration agree about it.
    /// </summary>
    public static readonly string[] AddedByS0039 =
        [OwnerRegistered, ListingSubmitted, AdminListingSubmitted];

    /// <summary>
    /// An owner asked us for one of the Services (S0044). The recipient is the shared staff inbox
    /// from <c>Email:AdminAddress</c>, like <see cref="AdminListingSubmitted"/>, so this row has no
    /// <c>user_id</c>: it is staff's copy of something an owner did.
    /// </summary>
    public const string ServiceRequested = "service_requested";

    /// <summary>
    /// Staff answered, or moved a request along. This one goes to the owner. S0044.
    /// </summary>
    public const string ServiceRequestUpdated = "service_request_updated";

    /// <summary>The kinds <b>S0044</b> adds, written down beside the constants for the same reason.</summary>
    public static readonly string[] AddedByS0044 = [ServiceRequested, ServiceRequestUpdated];
}

/// <summary>
/// Records a notification and then tries to deliver it.
///
/// The order matters and is the whole point of this class. The row is written inside the caller's
/// transaction, alongside the thing that caused it, so a recorded enquiry always has a recorded
/// notification. Delivery happens after the commit, and a failure there only moves the row to
/// 'failed' with the reason: an enquiry that was stored is worth more than an email that went out,
/// so nothing in here is ever allowed to fail the request that triggered it.
///
/// That also means a failure is visible. Without the row, an unconfigured provider or a bounced
/// address would be a silent nothing, and the first person to notice would be an owner wondering
/// why they never hear about their customers.
/// </summary>
public sealed class Notifier(IEmailSender sender, EmailSettings settings, ILogger<Notifier> logger)
{
    /// <summary>How much of a delivery error is kept. Matches the V0010 length constraint.</summary>
    private const int MaxErrorLength = 1000;

    /// <summary>The public site, for links in the templates. Null when not configured.</summary>
    public string? SiteBaseUrl => settings.SiteBaseUrl;

    /// <summary>
    /// Writes the 'pending' row, in the caller's transaction. Returns its id, which the caller hands
    /// back to <see cref="DeliverAsync"/> after committing.
    /// </summary>
    /// <param name="recipient">A normalised address. Validate it with <see cref="EmailAddress"/> first.</param>
    /// <param name="userId">The owner being notified, when they have an account. Null otherwise.</param>
    /// <param name="subjectType">What this is about: "enquiry" or "listing".</param>
    public static async Task<long> RecordPendingEmailAsync(
        SqlConnection conn,
        SqlTransaction tx,
        string kind,
        string recipient,
        long? userId,
        string subjectType,
        long subjectId,
        CancellationToken ct)
    {
        await using var command = new SqlCommand(
            @"INSERT INTO dbo.notifications (kind, channel, recipient, user_id, subject_type, subject_id)
              OUTPUT inserted.id
              VALUES (@kind, 'email', @recipient, @user, @subject_type, @subject_id)", conn, tx);
        command.Parameters.AddWithValue("kind", kind);
        command.Parameters.AddWithValue("recipient", recipient);
        command.Parameters.Add(new SqlParameter("user", SqlDbType.BigInt) { Value = (object?)userId ?? DBNull.Value });
        command.Parameters.AddWithValue("subject_type", subjectType);
        command.Parameters.AddWithValue("subject_id", subjectId);
        return (long)(await command.ExecuteScalarAsync(ct))!;
    }

    /// <summary>
    /// <see cref="RecordPendingEmailAsync"/>, but answering null instead of throwing when the row is
    /// already there.
    ///
    /// <para>
    /// This is the second layer of the duplicate protection and the one that actually holds. S0039
    /// puts a unique index on the kinds that may only ever be sent once per subject, so two requests
    /// racing each other end with one row and one loser — and the loser's correct behaviour is to do
    /// nothing, not to fail the request that triggered it. Only a uniqueness error is swallowed;
    /// every other SQL error still throws, because "the database is unreachable" and "that email has
    /// already been sent" are not the same answer.
    /// </para>
    /// </summary>
    public static async Task<long?> TryRecordPendingEmailAsync(
        SqlConnection conn,
        SqlTransaction tx,
        string kind,
        string recipient,
        long? userId,
        string subjectType,
        long subjectId,
        CancellationToken ct)
    {
        try
        {
            return await RecordPendingEmailAsync(conn, tx, kind, recipient, userId, subjectType, subjectId, ct);
        }
        catch (SqlException ex) when (SqlErrors.IsUniqueViolation(ex))
        {
            return null;
        }
    }

    /// <summary>
    /// The provider-level idempotency key for one notification row. Derived from the row's id,
    /// because that id exists before anything is sent and is the same on every redelivery of the
    /// same notification.
    /// </summary>
    public static string IdempotencyKeyFor(long notificationId) => $"hl-notification-{notificationId}";

    /// <summary>
    /// Whether this exact notification has already been recorded, so a second one should not be.
    ///
    /// <para>
    /// <b>This is the first of two layers, and the weaker one.</b> It is a read, so two requests
    /// arriving together can both see "no" and both insert; the unique index S0039 puts on the
    /// one-per-subject kinds is what actually makes a duplicate impossible, and
    /// <see cref="RecordPendingEmailAsync"/>'s caller is expected to treat a unique violation as
    /// "somebody else already did it". What this adds is the ordinary case: a double-tapped button,
    /// a resubmitted form, a webhook and a browser return arriving a second apart — caught cheaply,
    /// and without an exception in the log for something that is not a problem.
    /// </para>
    ///
    /// <para>
    /// <c>failed</c> rows deliberately do <b>not</b> count. A notification that could not be
    /// delivered has told nobody anything, so a later attempt is a first attempt as far as the
    /// reader is concerned.
    /// </para>
    /// </summary>
    /// <param name="within">
    /// How far back to look. Null means "ever", which is right for a once-in-a-lifetime event like
    /// registration. A window is right for an event that may legitimately recur — a listing
    /// resubmitted next week is news; the same listing resubmitted nine seconds later is a double tap.
    /// </param>
    public static async Task<bool> AlreadyRecordedAsync(
        SqlConnection conn,
        SqlTransaction? tx,
        string kind,
        string recipient,
        string subjectType,
        long subjectId,
        TimeSpan? within,
        CancellationToken ct)
    {
        await using var command = new SqlCommand(
            @"SELECT TOP (1) 1
              FROM dbo.notifications
              WHERE kind = @kind
                AND channel = 'email'
                AND recipient = @recipient
                AND subject_type = @subject_type
                AND subject_id = @subject_id
                AND status IN ('pending', 'sent')
                AND (@seconds IS NULL
                     OR created_at > DATEADD(second, -@seconds, SYSDATETIMEOFFSET()))", conn, tx);
        command.Parameters.AddWithValue("kind", kind);
        command.Parameters.AddWithValue("recipient", recipient);
        command.Parameters.AddWithValue("subject_type", subjectType);
        command.Parameters.AddWithValue("subject_id", subjectId);
        command.Parameters.Add(new SqlParameter("seconds", SqlDbType.Int)
        {
            Value = within is { } window ? (object)(int)Math.Ceiling(window.TotalSeconds) : DBNull.Value,
        });

        return await command.ExecuteScalarAsync(ct) is not null;
    }

    /// <summary>
    /// Sends the message and moves the row to 'sent' or 'failed'. Never throws: by the time this
    /// runs the caller has already committed the work the person actually asked for.
    ///
    /// <paramref name="conn"/> is the caller's own connection, still open after its commit. Using it
    /// keeps this out of the transaction (so the status is not rolled back with anything) without
    /// needing a second connection from the pool.
    /// </summary>
    public async Task DeliverAsync(SqlConnection conn, long notificationId, EmailMessage message, CancellationToken ct)
    {
        try
        {
            /* The key is attached here rather than by the callers, so every send gets one and no
               template has to know the row id. A provider that supports it (Resend does) then
               collapses a repeated delivery of this row into the first one's result. */
            await sender.SendAsync(
                message with { IdempotencyKey = IdempotencyKeyFor(notificationId) }, ct);
            await MarkAsync(conn, notificationId, sent: true, error: null, ct);
        }
        catch (Exception ex)
        {
            // Only the type and message, trimmed. A provider adapter must never put its API key in
            // either, because this ends up in a database row and in the log line below.
            var reason = Trim($"{ex.GetType().Name}: {ex.Message}");
            logger.LogError(ex, "Notification {NotificationId} could not be delivered.", notificationId);

            try
            {
                await MarkAsync(conn, notificationId, sent: false, reason, ct);
            }
            catch (Exception recordFailure)
            {
                // The database went away between the commit and now. The log is all that is left.
                logger.LogError(recordFailure, "Notification {NotificationId} failed and the failure could not be recorded.", notificationId);
            }
        }
    }

    private static async Task MarkAsync(SqlConnection conn, long notificationId, bool sent, string? error, CancellationToken ct)
    {
        await using var command = new SqlCommand(
            @"UPDATE dbo.notifications
              SET status = @status,
                  attempts = attempts + 1,
                  sent_at = CASE WHEN @status = 'sent' THEN SYSDATETIMEOFFSET() ELSE NULL END,
                  error = @error,
                  updated_at = SYSDATETIMEOFFSET()
              WHERE id = @id", conn);
        command.Parameters.AddWithValue("id", notificationId);
        command.Parameters.AddWithValue("status", sent ? "sent" : "failed");
        command.Parameters.Add(new SqlParameter("error", SqlDbType.NVarChar) { Value = (object?)error ?? DBNull.Value });
        await command.ExecuteNonQueryAsync(ct);
    }

    private static string Trim(string reason) =>
        reason.Length <= MaxErrorLength ? reason : reason[..MaxErrorLength];
}
