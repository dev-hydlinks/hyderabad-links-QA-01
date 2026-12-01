using System.Globalization;
using BusinessDirectory.Api.Data;
using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Auth;

/// <summary>
/// Carries out the deletions whose grace period has run out.
/// </summary>
/// <remarks>
/// <para>
/// <b>Why a command and not a background service.</b> This API runs as a web application and has
/// no hosted services; what it does have is a row of commands on <c>Program.cs</c> -- migrate,
/// db-check, db-verify, sms-test -- each a one-shot entry point that exits. A timer inside the web
/// process would also run once per instance, so two instances would race on the same accounts, and
/// it would stop running whenever the app was idle. One command, run on a schedule, has neither
/// problem and adds no dependency. See the workflow that calls it.
/// </para>
/// <para>
/// <b>Idempotent and retry-safe, deliberately.</b> Each account is finalised in its own
/// transaction, so one failure neither rolls back the accounts already done nor leaves a half-done
/// one: that account stays pending and the next run picks it up. Running twice in a row finds
/// nothing the second time, because a finalised account no longer has the pending status the search
/// looks for.
/// </para>
/// <para>
/// <b>Nothing is deleted early.</b> The deadline is compared inside the transaction, against the
/// database's own clock, after the row is locked. A row that a revocation won a moment earlier no
/// longer matches and is skipped.
/// </para>
/// </remarks>
public static class AccountDeletionFinaliser
{
    /// <summary>
    /// The phone number a finalised account keeps.
    /// </summary>
    /// <remarks>
    /// The real number has to be released, not kept: <c>users_phone_key</c> is unique, so leaving it
    /// in place would mean the same person signing up again either collided with their deleted
    /// identity or silently resurrected it. Both are wrong -- the second especially, because it
    /// would hand a new account somebody else's old businesses if the number were ever reassigned.
    /// <para>
    /// The row itself stays. It is referenced by audit entries, by payment records and by the
    /// <c>created_by_user_id</c> on listings that may outlive it, and deleting it would either break
    /// those or cascade into them. So the person is removed from the row and the row remains:
    /// <c>+99</c> is not a dialling code any phone can reach, and the id keeps it unique.
    /// </para>
    /// </remarks>
    public static string RetiredPhoneFor(long userId) =>
        "+99" + userId.ToString(CultureInfo.InvariantCulture).PadLeft(10, '0');

    /// <summary>What one run did, for the command to print and for tests to assert on.</summary>
    public sealed record Outcome(int Finalised, int Skipped, int Failed);

    /// <summary>
    /// Finalises every account whose deadline has passed.
    /// </summary>
    /// <param name="now">
    /// Only for tests, which cannot wait seven days. Null -- always, in production -- means the
    /// database decides, which is the only clock that matters here.
    /// </param>
    public static async Task<Outcome> RunAsync(
        SqlDatabase db, CancellationToken ct, DateTimeOffset? now = null)
    {
        var due = await FindDueAsync(db, now, ct);
        int finalised = 0, skipped = 0, failed = 0;

        foreach (var userId in due)
        {
            try
            {
                if (await FinaliseOneAsync(db, userId, now, ct)) finalised++;
                else skipped++;
            }
            catch (SqlException)
            {
                /* Swallowed per account, not per run: one account that cannot be finalised -- a
                   deadlock, a transient failure -- must not stop the others, and it stays pending
                   so the next run tries again. Counted so the command's exit code can say so. */
                failed++;
            }
        }

        return new Outcome(finalised, skipped, failed);
    }

    /// <summary>The accounts whose grace period has run out. Read outside any transaction.</summary>
    private static async Task<List<long>> FindDueAsync(
        SqlDatabase db, DateTimeOffset? now, CancellationToken ct)
    {
        await using var conn = await db.OpenConnectionAsync(ct);
        await using var find = new SqlCommand(
            /* The filtered index users_deletion_due_idx covers exactly this. */
            @"SELECT id FROM dbo.users
              WHERE status = @pending
                AND deletion_scheduled_for IS NOT NULL
                AND deletion_scheduled_for <= COALESCE(@now, SYSUTCDATETIME())
              ORDER BY deletion_scheduled_for", conn);
        find.Parameters.AddWithValue("pending", AccountDeletion.PendingStatus);
        find.Parameters.Add(new SqlParameter("now", System.Data.SqlDbType.DateTimeOffset)
        {
            Value = (object?)now ?? DBNull.Value,
        });

        var ids = new List<long>();
        await using var reader = await find.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct)) ids.Add(reader.GetInt64(0));
        return ids;
    }

    /// <summary>
    /// Finalises one account, in one transaction. False when it was no longer eligible.
    /// </summary>
    private static async Task<bool> FinaliseOneAsync(
        SqlDatabase db, long userId, DateTimeOffset? now, CancellationToken ct)
    {
        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        /* Locked and re-checked inside the transaction. Between the search above and this moment
           the owner may have revoked, so the deadline is asked again rather than trusted. */
        await using (var recheck = new SqlCommand(
            @"SELECT 1 FROM dbo.users WITH (UPDLOCK, HOLDLOCK, ROWLOCK)
              WHERE id = @id AND status = @pending
                AND deletion_scheduled_for <= COALESCE(@now, SYSUTCDATETIME())", conn, tx))
        {
            recheck.Parameters.AddWithValue("id", userId);
            recheck.Parameters.AddWithValue("pending", AccountDeletion.PendingStatus);
            recheck.Parameters.Add(new SqlParameter("now", System.Data.SqlDbType.DateTimeOffset)
            {
                Value = (object?)now ?? DBNull.Value,
            });

            await using var reader = await recheck.ExecuteReaderAsync(ct);
            if (!await reader.ReadAsync(ct)) return false;
        }

        await RemoveSoleOwnedBusinessesAsync(conn, tx, userId, ct);

        /* Membership of anything still shared. The business survives for its other owners; this
           person simply stops being one of them. */
        await using (var leave = new SqlCommand(
            "DELETE FROM dbo.business_members WHERE user_id = @id", conn, tx))
        {
            leave.Parameters.AddWithValue("id", userId);
            await leave.ExecuteNonQueryAsync(ct);
        }

        await using (var sessions = new SqlCommand(
            "DELETE FROM dbo.user_sessions WHERE user_id = @id", conn, tx))
        {
            sessions.Parameters.AddWithValue("id", userId);
            await sessions.ExecuteNonQueryAsync(ct);
        }

        /* The person goes; the row stays. See RetiredPhoneFor for why the number must be released
           and why the row cannot simply be deleted. */
        await using (var anonymise = new SqlCommand(
            @"UPDATE dbo.users
              SET status = @deleted,
                  phone_e164 = @retired,
                  name = NULL,
                  email = NULL,
                  deletion_requested_at = NULL,
                  deletion_scheduled_for = NULL,
                  updated_at = SYSDATETIMEOFFSET()
              WHERE id = @id", conn, tx))
        {
            anonymise.Parameters.AddWithValue("deleted", AccountDeletion.DeletedStatus);
            anonymise.Parameters.Add(new SqlParameter("retired", System.Data.SqlDbType.VarChar)
            {
                Value = RetiredPhoneFor(userId),
            });
            anonymise.Parameters.AddWithValue("id", userId);
            await anonymise.ExecuteNonQueryAsync(ct);
        }

        /* Written directly rather than through AuditLog.WriteAsync, which takes an admin id and an
           HttpContext. This runs on a schedule: there is no admin and no request, and inventing
           either would put a fiction in the one table that exists to say what actually happened.
           `actor_type = 'system'` with a null actor is exactly the case the column allows for. */
        await using (var audit = new SqlCommand(
            @"INSERT INTO dbo.audit_logs (actor_type, actor_id, action, entity_type, entity_id, details)
              VALUES ('system', NULL, 'account.deletion_finalised', 'user', @entity, @details)",
            conn, tx))
        {
            audit.Parameters.Add(new SqlParameter("entity", System.Data.SqlDbType.NVarChar)
            {
                Value = userId.ToString(CultureInfo.InvariantCulture),
            });
            audit.Parameters.Add(new SqlParameter("details", System.Data.SqlDbType.NVarChar)
            {
                Value = $"{{\"graceDays\":{AccountDeletion.GraceDays}}}",
            });
            await audit.ExecuteNonQueryAsync(ct);
        }

        await tx.CommitAsync(ct);
        return true;
    }

    /// <summary>
    /// Deals with the businesses this account owns alone.
    /// </summary>
    /// <remarks>
    /// <para>
    /// <b>Sole ownership is the only case that is touched.</b> A business with another member
    /// belongs to them as much as to the person leaving, so it and everything under it is left
    /// exactly as it is. Only businesses where this account is the last member are cleared up,
    /// because otherwise they would become data nobody can reach and nobody can delete.
    /// </para>
    /// <para>
    /// <b>A listing that has taken money is archived, not deleted</b> -- the same rule the owner's
    /// own delete button follows. <c>status = 'archived'</c> is unreachable by every public query,
    /// so the listing leaves the site either way, while the subscription and payment rows stay
    /// where they are. Those are financial records, and a deletion request is not permission to
    /// erase them.
    /// </para>
    /// <para>
    /// The business row is removed only once nothing is left attached to it. A business still
    /// holding an archived listing stays, because the listing has to belong to something.
    /// </para>
    /// </remarks>
    private static async Task RemoveSoleOwnedBusinessesAsync(
        SqlConnection conn, SqlTransaction tx, long userId, CancellationToken ct)
    {
        var soleOwned = new List<long>();
        await using (var find = new SqlCommand(
            @"SELECT bm.business_id
              FROM dbo.business_members bm
              WHERE bm.user_id = @id
                AND NOT EXISTS (
                    SELECT 1 FROM dbo.business_members other
                    WHERE other.business_id = bm.business_id AND other.user_id <> @id)", conn, tx))
        {
            find.Parameters.AddWithValue("id", userId);
            await using var reader = await find.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct)) soleOwned.Add(reader.GetInt64(0));
        }

        foreach (var businessId in soleOwned)
        {
            /* Archive anything with a financial history, first, so the delete below cannot reach
               it: the WHERE clause that follows excludes archived rows. */
            await using (var archive = new SqlCommand(
                @"UPDATE dbo.listings
                  SET status = 'archived', updated_at = SYSDATETIMEOFFSET()
                  WHERE business_id = @business
                    AND status <> 'archived'
                    AND (EXISTS (SELECT 1 FROM dbo.subscriptions s WHERE s.listing_id = dbo.listings.id)
                         OR EXISTS (SELECT 1 FROM dbo.subscription_payments p WHERE p.listing_id = dbo.listings.id))",
                conn, tx))
            {
                archive.Parameters.AddWithValue("business", businessId);
                await archive.ExecuteNonQueryAsync(ct);
            }

            /* Staged copies first: staged_for_listing_id is a self-reference and SQL Server cannot
               cascade one, so a copy whose original went would survive as a draft nothing points
               at -- invisible to every screen, because every screen skips staged rows. */
            await using (var staged = new SqlCommand(
                @"DELETE FROM dbo.listings
                  WHERE staged_for_listing_id IN (
                      SELECT id FROM dbo.listings WHERE business_id = @business)", conn, tx))
            {
                staged.Parameters.AddWithValue("business", businessId);
                await staged.ExecuteNonQueryAsync(ct);
            }

            /* Everything else this business owns, whatever its status -- drafts, placeholders,
               rejected, suspended, waiting for a moderator. Children go with each listing through
               the cascades already on their foreign keys. */
            await using (var listings = new SqlCommand(
                "DELETE FROM dbo.listings WHERE business_id = @business AND status <> 'archived'",
                conn, tx))
            {
                listings.Parameters.AddWithValue("business", businessId);
                await listings.ExecuteNonQueryAsync(ct);
            }

            /* Only when nothing is left pointing at it. A business still holding an archived
               listing stays: the listing has to belong to something. */
            await using (var business = new SqlCommand(
                @"DELETE FROM dbo.businesses
                  WHERE id = @business
                    AND NOT EXISTS (SELECT 1 FROM dbo.listings li WHERE li.business_id = @business)",
                conn, tx))
            {
                business.Parameters.AddWithValue("business", businessId);
                await business.ExecuteNonQueryAsync(ct);
            }
        }
    }
}
