using BusinessDirectory.Api.Data;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Logging.Abstractions;

namespace BusinessDirectory.Api.Media;

/// <summary>
/// Checks the storage ledger against the bucket itself, and repairs it.
///
/// <para>
/// <c>dotnet run --project backend/BusinessDirectory.Api -- media-reconcile</c> reports and changes
/// nothing. <c>--apply</c> writes the corrected ledger. <c>--delete-orphans</c> also removes objects
/// no database row references, and is the only destructive option here.
/// </para>
///
/// <para>
/// <b>Why this has to exist.</b> <see cref="MediaBudget"/> keeps a running total, and a running
/// total drifts. Every one of these is a real way for it to happen, and none of them is a bug that
/// can simply be fixed:
/// </para>
///
/// <list type="bullet">
///   <item>An upload stored its bytes and then failed to record the row, and the compensating delete
///   also failed. The object is in the bucket, charged for, referenced by nothing.</item>
///   <item>A delete removed the row and the object delete failed. Same outcome.</item>
///   <item>Somebody put an object in the bucket by hand, or with rclone, or from another
///   environment pointed at the same bucket by mistake.</item>
///   <item>The ledger was adopted on a bucket that already had objects in it, so it started from a
///   zero that was never true.</item>
/// </list>
///
/// <para>
/// The bucket is treated as authoritative, because it is: R2 charges for what is in it, not for what
/// this database thinks is in it.
/// </para>
/// </summary>
public static class MediaReconcile
{
    /// <summary>
    /// An orphan younger than this is left alone. An upload in flight has its object stored before
    /// its row exists, so a reconcile running at that moment would otherwise delete a file a live
    /// request is about to reference.
    /// </summary>
    private static readonly TimeSpan OrphanGrace = TimeSpan.FromHours(2);

    /// <summary>Settled reservation rows older than this are pruned by <c>--apply</c>.</summary>
    private static readonly TimeSpan ReservationRetention = TimeSpan.FromDays(30);

    public static int Run(IConfiguration configuration, string[] args) =>
        RunAsync(configuration, args).GetAwaiter().GetResult();

    private static async Task<int> RunAsync(IConfiguration configuration, string[] args)
    {
        var apply = args.Contains("--apply");
        var deleteOrphans = args.Contains("--delete-orphans");

        var connectionString = configuration.GetConnectionString("Default");
        if (string.IsNullOrWhiteSpace(connectionString))
        {
            Console.Error.WriteLine("media-reconcile: ConnectionStrings:Default is not set.");
            return 2;
        }

        var mediaSettings = MediaSettings.Load(configuration);
        if (!mediaSettings.IsUsable)
        {
            Console.Error.WriteLine(
                "media-reconcile: media storage is not configured, so there is no bucket to compare against.");
            Console.Error.WriteLine($"  {mediaSettings.ConfigurationError ?? "No Media:Provider is set."}");
            return 2;
        }

        var budget = MediaStorageSettings.Load(configuration);
        var db = new SqlDatabase(connectionString);

        // The bucket is named, never the credentials. A reconcile is run by hand and the operator
        // needs to know which bucket they are about to be told about.
        Console.WriteLine($"media-reconcile | provider: {mediaSettings.Provider} | bucket: {mediaSettings.BucketName}");
        Console.WriteLine($"mode: {(deleteOrphans ? "apply + delete orphans" : apply ? "apply" : "report only")}");
        Console.WriteLine();

        var storage = BuildStorage(mediaSettings);
        // Only the R2 client holds anything to dispose; the Azure one does not implement IDisposable,
        // so `using` would not compile against the interface.
        using var disposable = storage as IDisposable;

        // ---- what the database expects -------------------------------------------------------
        var referenced = await ReadReferencedKeysAsync(db);
        var reserved = await ReadPendingReservationKeysAsync(db);
        Console.WriteLine($"database rows: {referenced.Count} distinct storage key(s), {referenced.Values.Sum():N0} byte(s)");
        Console.WriteLine($"reservations:  {reserved.Count} pending key(s)");

        // ---- what the bucket actually holds ----------------------------------------------------
        var bucketBytes = 0L;
        var bucketCount = 0L;
        var orphans = new List<StoredObject>();
        var mismatched = new List<(string Key, long InDatabase, long InBucket)>();
        var seen = new HashSet<string>(StringComparer.Ordinal);

        try
        {
            await foreach (var item in storage.ListAsync(CancellationToken.None))
            {
                bucketCount++;
                bucketBytes += item.ByteSize;
                seen.Add(item.Key);

                if (referenced.TryGetValue(item.Key, out var recorded))
                {
                    if (recorded != item.ByteSize)
                    {
                        mismatched.Add((item.Key, recorded, item.ByteSize));
                    }
                }
                else if (!reserved.Contains(item.Key))
                {
                    orphans.Add(item);
                }
            }
        }
        catch (Exception ex)
        {
            // Without a complete listing nothing below is safe to conclude, let alone to write.
            Console.Error.WriteLine($"media-reconcile: the bucket could not be listed: {ex.Message}");
            return 2;
        }

        // A row pointing at an object that is not there: the gallery shows a broken image.
        var missing = referenced.Keys.Where(key => !seen.Contains(key)).ToList();

        Console.WriteLine($"bucket:        {bucketCount} object(s), {bucketBytes:N0} byte(s)");
        Console.WriteLine();

        // ---- the ledger ------------------------------------------------------------------------
        var usage = await MediaBudget.ReadUsageAsync(db, budget, CancellationToken.None);
        var drift = bucketBytes - usage.CommittedBytes;

        Console.WriteLine($"ledger says:   {usage.CommittedBytes:N0} byte(s) in {usage.ObjectCount} object(s)");
        Console.WriteLine($"bucket says:   {bucketBytes:N0} byte(s) in {bucketCount} object(s)");
        Console.WriteLine($"drift:         {drift:+#,##0;-#,##0;0} byte(s)");
        Console.WriteLine($"cap:           {budget.CapBytes:N0} byte(s) | headroom after reconcile: {Math.Max(0, budget.CapBytes - bucketBytes):N0}");
        Console.WriteLine();

        // ---- the findings ----------------------------------------------------------------------
        var fresh = DateTimeOffset.UtcNow - OrphanGrace;
        var deletable = orphans.Where(o => o.LastModified < fresh).ToList();
        var tooRecent = orphans.Count - deletable.Count;

        if (orphans.Count > 0)
        {
            Console.WriteLine($"ORPHANS: {orphans.Count} object(s) in the bucket that no row references, "
                + $"{orphans.Sum(o => o.ByteSize):N0} byte(s).");
            Console.WriteLine("  These are charged for and serve nothing. Each one is an upload that stored its");
            Console.WriteLine("  bytes and then failed to record its row, or a file put here by something else.");
            if (tooRecent > 0)
            {
                Console.WriteLine($"  {tooRecent} of them are newer than {OrphanGrace.TotalHours:0} hour(s) and are left alone:");
                Console.WriteLine("  an upload in flight stores its object before its row exists.");
            }
            foreach (var orphan in orphans.Take(20))
            {
                Console.WriteLine($"    {orphan.Key}  {orphan.ByteSize:N0} byte(s)  {orphan.LastModified:u}");
            }
            if (orphans.Count > 20)
            {
                Console.WriteLine($"    ... and {orphans.Count - 20} more");
            }
            Console.WriteLine();
        }

        if (missing.Count > 0)
        {
            Console.WriteLine($"MISSING: {missing.Count} row(s) point at an object that is not in the bucket.");
            Console.WriteLine("  These render as broken images. Nothing here deletes the rows: which listing lost a");
            Console.WriteLine("  photo is a decision for a person, not for a reconcile job.");
            foreach (var key in missing.Take(20))
            {
                Console.WriteLine($"    {key}  (row says {referenced[key]:N0} byte(s))");
            }
            if (missing.Count > 20)
            {
                Console.WriteLine($"    ... and {missing.Count - 20} more");
            }
            Console.WriteLine();
        }

        if (mismatched.Count > 0)
        {
            Console.WriteLine($"SIZE MISMATCH: {mismatched.Count} object(s) are not the size their row records.");
            foreach (var (key, inDatabase, inBucket) in mismatched.Take(20))
            {
                Console.WriteLine($"    {key}  row {inDatabase:N0} vs bucket {inBucket:N0}");
            }
            Console.WriteLine();
        }

        if (orphans.Count == 0 && missing.Count == 0 && mismatched.Count == 0 && drift == 0)
        {
            Console.WriteLine("The ledger, the rows and the bucket all agree. Nothing to do.");
        }

        // ---- writing ---------------------------------------------------------------------------
        if (!apply && !deleteOrphans)
        {
            Console.WriteLine();
            Console.WriteLine("Report only. Re-run with --apply to correct the ledger,");
            Console.WriteLine("or --apply --delete-orphans to also remove the unreferenced objects.");
            return orphans.Count > 0 || missing.Count > 0 || drift != 0 ? 1 : 0;
        }

        if (deleteOrphans && deletable.Count > 0)
        {
            Console.WriteLine($"Deleting {deletable.Count} orphaned object(s)...");
            var deleted = 0;
            var failed = 0;
            foreach (var orphan in deletable)
            {
                try
                {
                    await storage.DeleteAsync(orphan.Key, CancellationToken.None);
                    deleted++;
                    bucketBytes -= orphan.ByteSize;
                    bucketCount--;
                }
                catch (Exception ex)
                {
                    failed++;
                    Console.Error.WriteLine($"  could not delete {orphan.Key}: {ex.Message}");
                }
            }
            Console.WriteLine($"  deleted {deleted}, failed {failed}.");
            if (failed > 0)
            {
                // Honest accounting: a failed delete means those bytes are still there and still
                // counted, so the ledger below is written from the adjusted figure, not from zero.
                Console.WriteLine("  The failures are still in the bucket and still counted below.");
            }
            Console.WriteLine();
        }

        var swept = await MediaBudget.SweepExpiredAsync(db, CancellationToken.None);
        if (swept > 0)
        {
            Console.WriteLine($"Released {swept} expired reservation(s).");
        }

        var pruned = await PruneSettledReservationsAsync(db);
        if (pruned > 0)
        {
            Console.WriteLine($"Pruned {pruned} settled reservation(s) older than {ReservationRetention.TotalDays:0} days.");
        }

        await WriteLedgerAsync(db, bucketBytes, bucketCount);
        Console.WriteLine($"Ledger set to the bucket's own figures: {bucketBytes:N0} byte(s) in {bucketCount} object(s).");

        if (missing.Count > 0)
        {
            Console.WriteLine();
            Console.WriteLine($"{missing.Count} row(s) still point at nothing. That needs a person: see MISSING above.");
            return 1;
        }

        return 0;
    }

    /// <summary>
    /// The storage client, built directly rather than resolved from the host.
    /// </summary>
    /// <remarks>
    /// The CLI verbs run before <c>builder.Build()</c>, so there is no service provider yet. One
    /// constructor call is a smaller price than starting a web host to reconcile a bucket.
    /// </remarks>
    private static IMediaStorage BuildStorage(MediaSettings settings) =>
        settings.Provider == MediaProvider.R2
            ? new R2MediaStorage(settings, NullLogger<R2MediaStorage>.Instance)
            : new BlobMediaStorage(settings);

    /// <summary>
    /// Every storage key a row in this database points at, and the size that row records.
    /// </summary>
    /// <remarks>
    /// <para>
    /// Grouped by key, not one row per key. A staged copy of a published listing shares its photo's
    /// storage key with the published row (S0034), so two rows can name one object; counting rows
    /// would double the bytes and make the bucket look twice as full as it is.
    /// </para>
    /// <para>
    /// Two tables, not one: a category's uploaded icon (S0047) is an object in the same bucket and
    /// is referenced by <c>categories.icon_storage_key</c>. Leaving it out of this query is not a
    /// cosmetic omission -- every icon would be reported as an orphan, and
    /// <c>--delete-orphans</c> would delete the homepage's icons and then recompute the ledger
    /// without them. The UNION ALL is safe against double counting because the two key spaces
    /// cannot overlap: a listing key begins <c>listings/</c> and an icon key begins
    /// <c>categories/</c>, which <c>categories_icon_storage_prefix_check</c> enforces.
    /// </para>
    /// </remarks>
    private static async Task<Dictionary<string, long>> ReadReferencedKeysAsync(SqlDatabase db)
    {
        await using var command = db.CreateCommand(
            @"SELECT k.storage_key, MAX(k.byte_size)
              FROM (SELECT storage_key, byte_size FROM dbo.listing_media
                    UNION ALL
                    SELECT icon_storage_key, icon_byte_size FROM dbo.categories
                    WHERE icon_storage_key IS NOT NULL) AS k
              GROUP BY k.storage_key");

        var keys = new Dictionary<string, long>(StringComparer.Ordinal);
        await using var reader = await command.ExecuteReaderAsync(CancellationToken.None);
        while (await reader.ReadAsync(CancellationToken.None))
        {
            keys[reader.GetString(0)] = reader.GetInt64(1);
        }
        return keys;
    }

    /// <summary>
    /// Keys an upload is currently holding a reservation for. An object under one of these is not an
    /// orphan: its row is seconds away from existing.
    /// </summary>
    private static async Task<HashSet<string>> ReadPendingReservationKeysAsync(SqlDatabase db)
    {
        await using var command = db.CreateCommand(
            @"SELECT storage_key
              FROM dbo.media_storage_reservations
              WHERE state = 'pending' AND expires_at > SYSDATETIMEOFFSET()");

        var keys = new HashSet<string>(StringComparer.Ordinal);
        await using var reader = await command.ExecuteReaderAsync(CancellationToken.None);
        while (await reader.ReadAsync(CancellationToken.None))
        {
            keys.Add(reader.GetString(0));
        }
        return keys;
    }

    private static async Task WriteLedgerAsync(SqlDatabase db, long bytes, long objects)
    {
        await using var command = db.CreateCommand(
            @"UPDATE dbo.media_storage_account
              SET committed_bytes = @bytes,
                  object_count = @objects,
                  last_reconciled_at = SYSDATETIMEOFFSET(),
                  reconciled_bytes = @bytes,
                  reconciled_object_count = @objects
              WHERE id = 1");
        command.Parameters.AddWithValue("bytes", Math.Max(0, bytes));
        command.Parameters.AddWithValue("objects", Math.Max(0, objects));
        await command.ExecuteNonQueryAsync(CancellationToken.None);
    }

    /// <summary>
    /// Removes settled reservation rows past the retention window.
    /// </summary>
    /// <remarks>
    /// Only <c>committed</c> and <c>released</c> rows, and only old ones: a <c>pending</c> row may
    /// still be holding budget however old it looks, and the recent ones are what the per-owner
    /// rate limit counts.
    /// </remarks>
    private static async Task<int> PruneSettledReservationsAsync(SqlDatabase db)
    {
        await using var command = db.CreateCommand(
            @"DELETE FROM dbo.media_storage_reservations
              WHERE state IN ('committed', 'released')
                AND settled_at < DATEADD(day, -@days, SYSDATETIMEOFFSET())");
        command.Parameters.AddWithValue("days", (int)ReservationRetention.TotalDays);
        return await command.ExecuteNonQueryAsync(CancellationToken.None);
    }
}
