using System.Data;
using BusinessDirectory.Api.Data;
using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Media;

/// <summary>
/// The total-storage budget for the media bucket, and the reservation that makes it hold under
/// concurrency.
///
/// <para>
/// <b>Why an application cap at all.</b> R2 Standard includes 10 GB-month of storage. Nothing in
/// Cloudflare stops a bucket growing past that and starting to cost money -- an R2 bucket has no
/// size limit and no spend ceiling of its own -- so the limit has to live here, in front of every
/// upload. <see cref="MediaStorageSettings.CapBytes"/> is 8 GiB by default, below the free
/// allowance, because the margin absorbs the two things this process cannot see exactly: bytes that
/// were charged earlier in the month and have since been deleted, and objects in the bucket that no
/// database row knows about.
/// </para>
///
/// <para>
/// <b>Why a reservation and not a count.</b> "Sum the sizes, compare, then upload" is wrong the
/// moment two uploads run at once: both read the same total and both are allowed, and the bucket
/// ends up over the cap by one file. So the budget is taken in two phases, and the taking is what
/// serialises:
/// </para>
///
/// <list type="number">
///   <item><see cref="ReserveAsync"/> locks the single ledger row, adds up what is committed and what
///   other uploads have in flight, and either writes a <c>pending</c> reservation or refuses. One
///   row lock, held for microseconds, with no network call inside it.</item>
///   <item>The bytes go to the bucket.</item>
///   <item><see cref="CommitAsync"/> turns the reservation into committed bytes, in the same
///   transaction as the <c>listing_media</c> row.</item>
/// </list>
///
/// <para>
/// A reservation that is never settled -- the process died, the upload timed out -- stops counting
/// at <see cref="MediaStorageSettings.ReservationMinutes"/> and is swept later. That is the only
/// way the cap can be briefly over-committed, and it errs towards refusing uploads rather than
/// accepting them.
/// </para>
///
/// <para>
/// <b>What this cannot promise.</b> It bounds the bytes this application puts in the bucket. It does
/// not bound Cloudflare's bill: the free allowance is account-level and covers operations as well as
/// storage, deleting an object does not refund the GB-hours it has already accrued this month, and
/// anything put in the bucket by another tool is invisible here until
/// <c>media-reconcile</c> runs. See <c>docs/media-storage-budget.md</c>.
/// </para>
/// </summary>
public static class MediaBudget
{
    /// <summary>
    /// The ledger's word for a kind of listing media. One place, so a reservation row and a
    /// <c>listing_media</c> row cannot spell the same kind differently.
    /// </summary>
    public static string LedgerKind(MediaKind kind) => kind.ToString().ToLowerInvariant();

    /// <summary>
    /// What a category icon's reservation is recorded as: <c>logo</c>.
    ///
    /// <para>
    /// Not a word of its own, and this is the one compromise in the feature.
    /// <c>media_storage_reservations_kind_check</c> (S0045) allows exactly logo, photo, video and
    /// award, and widening it means <c>DROP CONSTRAINT</c> -- a destructive migration, which needs
    /// approval that has not been given. The ledger only has to be able to add up bytes, and the
    /// reservation says what it really is in the two columns that matter: <c>storage_key</c> begins
    /// <c>categories/</c>, and <c>listing_id</c> is NULL, which no listing upload can produce.
    /// </para>
    ///
    /// <para>
    /// If a dedicated <c>category_icon</c> value is wanted later it is one approved migration and
    /// this constant: nothing else reads it.
    /// </para>
    /// </summary>
    public const string CategoryIconLedgerKind = "logo";

    /// <summary>The ledger is one row, and this is its id. A CHECK constraint allows no other.</summary>
    private const byte LedgerId = 1;

    /// <summary>What a reservation attempt came back with.</summary>
    public enum Outcome
    {
        /// <summary>The budget was taken. <see cref="Reservation.Id"/> is the handle.</summary>
        Reserved,

        /// <summary>The bucket is full enough that this file would cross the cap.</summary>
        StorageFull,

        /// <summary>This caller has tried too many uploads too quickly.</summary>
        RateLimited,

        /// <summary>Uploads are switched off by configuration.</summary>
        Disabled,
    }

    /// <param name="Id">The reservation row, to commit or release.</param>
    /// <param name="UsedBytes">Committed plus in-flight bytes at the moment it was taken, this file included.</param>
    /// <param name="CapBytes">The cap it was measured against.</param>
    /// <param name="RetryAfterSeconds">For <see cref="Outcome.RateLimited"/>, how long to wait.</param>
    public sealed record Reservation(
        Outcome Outcome,
        long Id,
        long UsedBytes,
        long CapBytes,
        int RetryAfterSeconds = 0)
    {
        public bool Ok => Outcome == Outcome.Reserved;
    }

    /// <summary>What the owner is told when the bucket is full. Deliberately not "try again".</summary>
    public static string StorageFullMessage =>
        "Media storage is full, so no more files can be uploaded right now. "
        + "Nothing you have already uploaded is affected. Please tell us, so we can make room.";

    /// <summary>
    /// Takes the budget for one file, or says why it cannot.
    ///
    /// <para>
    /// Runs in its own short transaction. The ledger row is updated first -- which is what takes the
    /// exclusive lock -- so every concurrent reservation queues behind it and each one sees the
    /// others' pending rows. The transaction commits before the upload starts, so no lock is held
    /// across the network.
    /// </para>
    /// </summary>
    /// <param name="kind">
    /// The ledger's word for what is being stored, which `media_storage_reservations_kind_check`
    /// (S0045) restricts to logo, photo, video and award. Build it with <see cref="LedgerKind"/>
    /// from a <see cref="MediaKind"/>, or use <see cref="CategoryIconLedgerKind"/>.
    /// </param>
    /// <param name="listingId">
    /// The listing the file belongs to, or null when it belongs to something else -- a category
    /// icon has no listing. The column has always been nullable; nothing used to pass null.
    /// </param>
    public static async Task<Reservation> ReserveAsync(
        SqlDatabase db,
        MediaStorageSettings settings,
        string storageKey,
        long byteSize,
        string kind,
        long? listingId,
        long? userId,
        CancellationToken ct)
    {
        if (settings.UploadsDisabled)
        {
            return new Reservation(Outcome.Disabled, 0, 0, settings.CapBytes);
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        /* The lock. An UPDATE on the ledger row serialises every reservation: the next one cannot
           read the pending totals until this transaction ends. The row's own columns barely matter
           here -- taking the lock is the point -- but last_reserved_at is genuinely useful when
           reading the table by hand. */
        await using (var lockLedger = new SqlCommand(
            @"UPDATE dbo.media_storage_account
              SET last_reserved_at = SYSDATETIMEOFFSET()
              WHERE id = @id", conn, tx))
        {
            lockLedger.Parameters.AddWithValue("id", LedgerId);
            if (await lockLedger.ExecuteNonQueryAsync(ct) == 0)
            {
                // S0045 seeds the row, so this means the migration has not been applied.
                throw new InvalidOperationException(
                    "dbo.media_storage_account has no row 1. Apply S0045 before accepting uploads.");
            }
        }

        // Per-caller rate limit, read inside the same lock so a burst cannot slip through.
        if (userId is { } uploader)
        {
            var limited = await RateLimitAsync(conn, tx, settings, uploader, ct);
            if (limited is { } retryAfter)
            {
                await tx.RollbackAsync(ct);
                return new Reservation(Outcome.RateLimited, 0, 0, settings.CapBytes, retryAfter);
            }
        }

        long committed;
        long pending;
        await using (var totals = new SqlCommand(
            @"SELECT a.committed_bytes,
                     COALESCE((SELECT SUM(r.byte_size)
                               FROM dbo.media_storage_reservations r
                               WHERE r.state = 'pending'
                                 AND r.expires_at > SYSDATETIMEOFFSET()), 0)
              FROM dbo.media_storage_account a
              WHERE a.id = @id", conn, tx))
        {
            totals.Parameters.AddWithValue("id", LedgerId);
            await using var reader = await totals.ExecuteReaderAsync(ct);
            await reader.ReadAsync(ct);
            committed = reader.GetInt64(0);
            pending = reader.GetInt64(1);
        }

        var used = committed + pending + byteSize;
        if (used > settings.CapBytes)
        {
            await tx.RollbackAsync(ct);
            return new Reservation(Outcome.StorageFull, 0, used, settings.CapBytes);
        }

        long id;
        await using (var insert = new SqlCommand(
            @"INSERT INTO dbo.media_storage_reservations
                  (storage_key, byte_size, kind, listing_id, user_id, state, expires_at)
              OUTPUT inserted.id
              VALUES (@key, @size, @kind, @listing, @user, 'pending',
                      DATEADD(minute, @minutes, SYSDATETIMEOFFSET()))", conn, tx))
        {
            insert.Parameters.Add(new SqlParameter("key", SqlDbType.NVarChar, 400) { Value = storageKey });
            insert.Parameters.AddWithValue("size", byteSize);
            insert.Parameters.AddWithValue("kind", kind);
            insert.Parameters.AddWithValue("listing", (object?)listingId ?? DBNull.Value);
            insert.Parameters.AddWithValue("user", (object?)userId ?? DBNull.Value);
            insert.Parameters.AddWithValue("minutes", settings.ReservationMinutes);
            id = (long)(await insert.ExecuteScalarAsync(ct))!;
        }

        await tx.CommitAsync(ct);
        return new Reservation(Outcome.Reserved, id, used, settings.CapBytes);
    }

    /// <summary>
    /// How long the caller must wait, or null when they are within their limits.
    ///
    /// <para>
    /// Every attempt leaves a reservation row, settled or not, so this table is also the attempt
    /// log and no second table is needed to rate limit against. Two windows: a short one that stops
    /// a hammering script, and an hourly one that stops a slow grind. Both count attempts rather
    /// than successes, so a script failing validation over and over is still throttled.
    /// </para>
    /// </summary>
    private static async Task<int?> RateLimitAsync(
        SqlConnection conn, SqlTransaction tx, MediaStorageSettings settings, long userId, CancellationToken ct)
    {
        await using var command = new SqlCommand(
            @"SELECT
                  COUNT_BIG(CASE WHEN created_at > DATEADD(minute, -1, SYSDATETIMEOFFSET()) THEN 1 END),
                  COUNT_BIG(CASE WHEN created_at > DATEADD(hour, -1, SYSDATETIMEOFFSET()) THEN 1 END)
              FROM dbo.media_storage_reservations
              WHERE user_id = @user
                AND created_at > DATEADD(hour, -1, SYSDATETIMEOFFSET())", conn, tx);
        command.Parameters.AddWithValue("user", userId);

        await using var reader = await command.ExecuteReaderAsync(ct);
        await reader.ReadAsync(ct);
        var lastMinute = reader.GetInt64(0);
        var lastHour = reader.GetInt64(1);

        if (lastMinute >= settings.UploadsPerMinute)
        {
            return 60;
        }

        return lastHour >= settings.UploadsPerHour ? 600 : null;
    }

    /// <summary>
    /// Turns a pending reservation into committed bytes, inside the caller's transaction -- the same
    /// one that inserts the <c>listing_media</c> row, so the ledger and the gallery cannot disagree.
    ///
    /// <para>
    /// The UPDATE is guarded on <c>state = 'pending'</c>, so committing twice adds the bytes once.
    /// Returns false when the reservation had already expired and been swept, which the caller
    /// treats as a failed upload.
    /// </para>
    /// </summary>
    public static async Task<bool> CommitAsync(
        SqlConnection conn, SqlTransaction tx, long reservationId, CancellationToken ct)
    {
        await using var command = new SqlCommand(
            @"UPDATE dbo.media_storage_reservations
              SET state = 'committed', settled_at = SYSDATETIMEOFFSET()
              WHERE id = @id AND state = 'pending'", conn, tx);
        command.Parameters.AddWithValue("id", reservationId);

        if (await command.ExecuteNonQueryAsync(ct) == 0)
        {
            return false;
        }

        await using var ledger = new SqlCommand(
            @"UPDATE dbo.media_storage_account
              SET committed_bytes = committed_bytes + r.byte_size,
                  object_count = object_count + 1,
                  last_committed_at = SYSDATETIMEOFFSET()
              FROM dbo.media_storage_account a
              CROSS JOIN dbo.media_storage_reservations r
              WHERE a.id = @id AND r.id = @reservation", conn, tx);
        ledger.Parameters.AddWithValue("id", LedgerId);
        ledger.Parameters.AddWithValue("reservation", reservationId);
        await ledger.ExecuteNonQueryAsync(ct);

        return true;
    }

    /// <summary>
    /// Gives the budget back after a failed or abandoned upload.
    ///
    /// <para>
    /// Deliberately takes no <see cref="CancellationToken"/> and swallows nothing: it is called from
    /// the failure path, where the request may already be cancelled, and a reservation that is not
    /// released only expires a few minutes later. Guarded on <c>pending</c>, so releasing something
    /// already committed cannot subtract bytes that are really in the bucket.
    /// </para>
    /// </summary>
    public static async Task ReleaseAsync(SqlDatabase db, long reservationId, string reason)
    {
        await using var command = db.CreateCommand(
            @"UPDATE dbo.media_storage_reservations
              SET state = 'released', settled_at = SYSDATETIMEOFFSET(), release_reason = @reason
              WHERE id = @id AND state = 'pending'");
        command.Parameters.AddWithValue("id", reservationId);
        command.Parameters.Add(new SqlParameter("reason", SqlDbType.NVarChar, 200) { Value = reason });
        await command.ExecuteNonQueryAsync(CancellationToken.None);
    }

    /// <summary>
    /// Takes committed bytes back off the ledger when an object is deleted from the bucket.
    ///
    /// <para>
    /// <b>This is accounting, not a refund.</b> R2 charges for storage by the GB-hour, so bytes that
    /// sat in the bucket for a fortnight have already been charged for and deleting them does not
    /// undo that. What this keeps correct is the *headroom* -- how much more can be uploaded before
    /// the bucket itself passes the cap -- which is what the cap is for.
    /// </para>
    ///
    /// <para>
    /// Clamped at zero: a ledger that has drifted must not be able to go negative and silently hand
    /// out headroom that does not exist. <c>media-reconcile</c> is what repairs drift.
    /// </para>
    /// </summary>
    public static async Task RecordDeletionAsync(SqlDatabase db, long byteSize, CancellationToken ct)
    {
        await using var command = db.CreateCommand(
            @"UPDATE dbo.media_storage_account
              SET committed_bytes = CASE WHEN committed_bytes - @size < 0 THEN 0 ELSE committed_bytes - @size END,
                  object_count = CASE WHEN object_count - 1 < 0 THEN 0 ELSE object_count - 1 END,
                  last_deleted_at = SYSDATETIMEOFFSET()
              WHERE id = @id");
        command.Parameters.AddWithValue("size", byteSize);
        command.Parameters.AddWithValue("id", LedgerId);
        await command.ExecuteNonQueryAsync(ct);
    }

    /// <summary>What the ledger currently says. For the owner's screen and the reconcile report.</summary>
    /// <param name="CommittedBytes">Bytes the ledger believes are in the bucket.</param>
    /// <param name="PendingBytes">Bytes held by uploads in flight.</param>
    /// <param name="CapBytes">The application cap.</param>
    /// <param name="ObjectCount">Objects the ledger believes are in the bucket.</param>
    public sealed record Usage(long CommittedBytes, long PendingBytes, long CapBytes, long ObjectCount)
    {
        public long UsedBytes => CommittedBytes + PendingBytes;

        public long FreeBytes => Math.Max(0, CapBytes - UsedBytes);

        /// <summary>Whole percent of the cap in use, for a status line.</summary>
        public int PercentUsed => CapBytes <= 0 ? 100 : (int)Math.Min(100, UsedBytes * 100 / CapBytes);
    }

    public static async Task<Usage> ReadUsageAsync(SqlDatabase db, MediaStorageSettings settings, CancellationToken ct)
    {
        await using var command = db.CreateCommand(
            @"SELECT a.committed_bytes, a.object_count,
                     COALESCE((SELECT SUM(r.byte_size)
                               FROM dbo.media_storage_reservations r
                               WHERE r.state = 'pending'
                                 AND r.expires_at > SYSDATETIMEOFFSET()), 0)
              FROM dbo.media_storage_account a
              WHERE a.id = @id");
        command.Parameters.AddWithValue("id", LedgerId);

        await using var reader = await command.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct))
        {
            return new Usage(0, 0, settings.CapBytes, 0);
        }

        return new Usage(reader.GetInt64(0), reader.GetInt64(2), settings.CapBytes, reader.GetInt64(1));
    }

    /// <summary>
    /// Marks expired pending reservations as released, so a crashed upload stops holding budget.
    ///
    /// <para>
    /// Expired rows already stop counting towards the cap -- every total above filters on
    /// <c>expires_at</c> -- so this is tidying rather than a correctness fix, and it is what makes
    /// the table readable when something has gone wrong. Returns how many it swept.
    /// </para>
    /// </summary>
    public static async Task<int> SweepExpiredAsync(SqlDatabase db, CancellationToken ct)
    {
        await using var command = db.CreateCommand(
            @"UPDATE dbo.media_storage_reservations
              SET state = 'released', settled_at = SYSDATETIMEOFFSET(), release_reason = 'expired'
              WHERE state = 'pending' AND expires_at <= SYSDATETIMEOFFSET()");
        return await command.ExecuteNonQueryAsync(ct);
    }
}
