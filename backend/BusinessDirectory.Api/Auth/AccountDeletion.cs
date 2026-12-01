using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Auth;

/// <summary>
/// An owner asking for their account to be removed, and the seven days in which they may change
/// their mind.
/// </summary>
/// <remarks>
/// <para>
/// <b>The state is a status on dbo.users.</b> That is enough because the owner routes are gated by
/// one thing: <see cref="ActiveAccount.RequireActiveAccount"/> runs on the whole
/// <c>/api/v1/me</c> group and refuses any account whose status is not <c>active</c> before a
/// handler sees the request. So the moment the status changes, every owner route -- including ones
/// written later, including ones whose author never heard of deletion -- starts answering 401. A
/// request-time token is not re-issued and not consulted, so a still-valid access token buys
/// nothing.
/// <para>
/// This is why there is no "is the caller allowed" helper here: adding one would invite endpoints
/// to check for themselves, and an endpoint that forgets to call it is exactly the hole the group
/// filter does not have.
/// </para>
/// </para>
/// <para>
/// <b>Nothing here decides the time.</b> The deadline is computed once, by the database, from
/// <c>SYSUTCDATETIME()</c>. A client that could supply one would supply the past, and a deadline
/// recalculated on each read would be a deadline nobody could rely on.
/// </para>
/// </remarks>
public static class AccountDeletion
{
    /// <summary>How long an owner has to change their mind. Seven days, as the screen promises.</summary>
    public const int GraceDays = 7;

    /// <summary>The status a requested-but-not-yet-finalised account holds.</summary>
    public const string PendingStatus = "deletion_pending";

    /// <summary>The status a finalised account holds. The row stays; the person is gone from it.</summary>
    public const string DeletedStatus = "deleted";

    /// <summary>The OTP purpose for confirming a deletion request.</summary>
    public const string RequestPurpose = "owner_delete";

    /// <summary>The OTP purpose for taking a deletion request back.</summary>
    public const string RevokePurpose = "owner_delete_revoke";

    /// <summary>What an account's deletion looks like from outside, or null when none is pending.</summary>
    public sealed record Pending(DateTimeOffset RequestedAt, DateTimeOffset ScheduledFor);

    /// <summary>
    /// Marks an account for deletion and returns the deadline the server chose.
    /// </summary>
    /// <remarks>
    /// Idempotent on purpose. A second confirmed request -- two tabs, a retried submit -- must not
    /// move the deadline, or an owner could keep their own grace period running forever by asking
    /// again. The WHERE clause only matches an account that is still active, so the second call
    /// changes nothing and the existing deadline is read back and returned.
    /// </remarks>
    public static async Task<Pending?> RequestAsync(
        SqlConnection conn, SqlTransaction tx, long userId, CancellationToken ct)
    {
        await using (var mark = new SqlCommand(
            @"UPDATE dbo.users
              SET status = @pending,
                  deletion_requested_at = SYSUTCDATETIME(),
                  deletion_scheduled_for = DATEADD(day, @days, SYSUTCDATETIME()),
                  updated_at = SYSDATETIMEOFFSET()
              WHERE id = @id AND status = 'active'", conn, tx))
        {
            mark.Parameters.AddWithValue("pending", PendingStatus);
            mark.Parameters.AddWithValue("days", GraceDays);
            mark.Parameters.AddWithValue("id", userId);
            await mark.ExecuteNonQueryAsync(ct);
        }

        return await ReadPendingAsync(conn, tx, userId, ct);
    }

    /// <summary>
    /// Takes a deletion request back, if the account is still pending.
    /// </summary>
    /// <remarks>
    /// Returns false when the row is no longer pending -- already finalised, or revoked by another
    /// request a moment earlier. The caller turns that into a refusal rather than a silent success,
    /// because "your account is back" is the wrong thing to tell somebody whose account is gone.
    /// <para>
    /// The deadline is deliberately not consulted. The finaliser locks the row it is about to act
    /// on, so a revocation either wins the lock and this update matches, or loses it and finds the
    /// status already changed. Comparing timestamps here instead would be a second opinion about
    /// who got there first, and the two could disagree.
    /// </para>
    /// <para>
    /// It restores the account and nothing else. Listings keep whatever status they had: a listing
    /// that was archived, rejected or waiting for a moderator before the request is in exactly that
    /// state after it, because none of them were touched when the request was made.
    /// </para>
    /// </remarks>
    public static async Task<bool> RevokeAsync(
        SqlConnection conn, SqlTransaction tx, long userId, CancellationToken ct)
    {
        await using var restore = new SqlCommand(
            @"UPDATE dbo.users
              SET status = 'active',
                  deletion_requested_at = NULL,
                  deletion_scheduled_for = NULL,
                  updated_at = SYSDATETIMEOFFSET()
              WHERE id = @id AND status = @pending", conn, tx);
        restore.Parameters.AddWithValue("id", userId);
        restore.Parameters.AddWithValue("pending", PendingStatus);

        return await restore.ExecuteNonQueryAsync(ct) == 1;
    }

    /// <summary>The pending request on an account, or null when there is none.</summary>
    public static async Task<Pending?> ReadPendingAsync(
        SqlConnection conn, SqlTransaction? tx, long userId, CancellationToken ct)
    {
        await using var read = new SqlCommand(
            @"SELECT deletion_requested_at, deletion_scheduled_for
              FROM dbo.users
              WHERE id = @id AND status = @pending", conn, tx);
        read.Parameters.AddWithValue("id", userId);
        read.Parameters.AddWithValue("pending", PendingStatus);

        await using var reader = await read.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct) || reader.IsDBNull(0) || reader.IsDBNull(1))
        {
            return null;
        }

        return new Pending(
            reader.GetFieldValue<DateTimeOffset>(0),
            reader.GetFieldValue<DateTimeOffset>(1));
    }

    /// <summary>
    /// The account behind a phone number, for the sign-in that has to decide where to send somebody.
    /// </summary>
    /// <returns>
    /// The id and status of the owner account, or null when the number has no owner account at all.
    /// A finalised account answers with its row and the status <c>deleted</c>; the caller must treat
    /// that as "no account", or a deleted identity would be reachable by signing in again.
    /// </returns>
    public static async Task<(long Id, string Status)?> FindByPhoneAsync(
        SqlConnection conn, SqlTransaction? tx, string phoneE164, CancellationToken ct)
    {
        await using var find = new SqlCommand(
            "SELECT id, status FROM dbo.users WHERE phone_e164 = @phone", conn, tx);
        find.Parameters.Add(new SqlParameter("phone", System.Data.SqlDbType.VarChar) { Value = phoneE164 });

        await using var reader = await find.ExecuteReaderAsync(ct);
        return await reader.ReadAsync(ct)
            ? (reader.GetInt64(0), reader.GetString(1))
            : null;
    }
}
