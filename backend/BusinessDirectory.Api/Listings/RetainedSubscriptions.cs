using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Listings;

/// <summary>
/// Where a paid listing's financial record goes when a super admin deletes the listing (S0046).
///
/// <para>
/// <b>What it is protecting against.</b> Two cascades meet on the money:
/// <c>listings.id -&gt; subscriptions.listing_id</c> and
/// <c>subscriptions.id -&gt; subscription_payments.subscription_id</c>, both
/// <c>ON DELETE CASCADE</c>. SQL Server walks that chain, so deleting a listing takes its
/// subscription periods and, through them, every payment row linked to one — the amount, the
/// provider's payment id, <c>paid_at</c>, all of it. That is why the delete endpoint refused a
/// listing with any financial history and told staff to archive it instead.
/// </para>
///
/// <para>
/// <b>What this does instead.</b> Called inside the deleting transaction, before the listing goes:
/// it copies each subscription period into <c>dbo.retained_subscriptions</c>, then re-points every
/// payment that belonged to one at the copy and sets <c>subscription_id</c> to NULL in the same
/// statement. That second part is the whole trick — once no payment row links to the row being
/// deleted, the cascade cannot reach it, and the payment is left exactly as it is, every column
/// intact, in the table a revenue report already reads.
/// </para>
///
/// <para>
/// <b>Payments that were never linked to a subscription</b> — an attempt that failed before a period
/// was opened — already survive a listing delete, because <c>subscription_payments.listing_id</c>
/// carries no foreign key (S0009: a second cascade path to the same table is refused outright).
/// They are counted here so the audit entry says how many rows the deletion left behind, but there
/// is nothing to re-point.
/// </para>
///
/// <para>
/// Nothing in the application ever deletes from <c>dbo.retained_subscriptions</c>, and the foreign
/// key from <c>subscription_payments</c> is NO ACTION in both directions, so nothing can.
/// </para>
/// </summary>
public static class RetainedSubscriptions
{
    /// <param name="Subscriptions">Periods copied into <c>dbo.retained_subscriptions</c>.</param>
    /// <param name="PaymentsRepointed">Payment rows taken out of the cascade's reach.</param>
    /// <param name="PaymentsAlreadyDetached">
    /// Payment rows for this listing that were never linked to a subscription, so they were never at
    /// risk. Reported for the audit entry, not acted on.
    /// </param>
    public sealed record Retention(int Subscriptions, int PaymentsRepointed, int PaymentsAlreadyDetached);

    /// <summary>
    /// Copies this listing's subscription periods out, and detaches its payments from them.
    /// </summary>
    /// <remarks>
    /// Must run inside the transaction that deletes the listing, and before the delete: it reads
    /// <c>dbo.listings</c> for the slug and name the retention row records, and those joins stop
    /// resolving the moment the row is gone. Safe on a listing with no financial history at all —
    /// it copies nothing and reports zeroes.
    /// </remarks>
    public static async Task<Retention> RetainForListingAsync(
        SqlConnection conn,
        SqlTransaction tx,
        long listingId,
        long deletedByAdminId,
        CancellationToken ct)
    {
        await using var command = new SqlCommand(
            /* One batch, so the copy and the detach cannot be separated by anything. @map carries
               the old subscription id beside its new retention id, which is what lets the UPDATE
               find the payments that belonged to each period.

               `OUTPUT ... INTO` rather than a bare OUTPUT: dbo.retained_subscriptions carries no
               trigger today, so a bare one would be legal, but the mapping has to land somewhere to
               be joined against and this is the form the rest of the codebase uses on tables that do
               carry triggers (see scripts/check-output-into.test.mjs). */
            @"DECLARE @map TABLE (retained_id bigint NOT NULL, original_id bigint NOT NULL);

              INSERT INTO dbo.retained_subscriptions
                  (original_id, listing_id, listing_slug, listing_name, plan_slug, status,
                   starts_at, expires_at, subscription_created_at,
                   source, granted_by_admin_id, grant_reason, deleted_by_admin_id)
              OUTPUT INSERTED.id, INSERTED.original_id INTO @map (retained_id, original_id)
              SELECT s.id, s.listing_id, li.slug, li.name, s.plan_slug, s.status,
                     s.starts_at, s.expires_at, s.created_at,
                     -- Paid or given, and the grant's own attribution (S0033). A complimentary
                     -- period has no payment row, so this is the whole record of it.
                     s.source, s.granted_by_admin_id, s.grant_reason, @admin
              FROM dbo.subscriptions s
              JOIN dbo.listings li ON li.id = s.listing_id
              WHERE s.listing_id = @listing;

              DECLARE @retained int = @@ROWCOUNT;

              /* The payment keeps every column it has. `subscription_id` becomes NULL so the
                 cascade from dbo.listings cannot follow it, and `retained_subscription_id` records
                 where the period it paid for now lives. */
              UPDATE p
              SET p.retained_subscription_id = m.retained_id,
                  p.subscription_id = NULL,
                  p.updated_at = SYSDATETIMEOFFSET()
              FROM dbo.subscription_payments p
              JOIN @map m ON m.original_id = p.subscription_id;

              DECLARE @repointed int = @@ROWCOUNT;

              SELECT @retained, @repointed,
                     (SELECT COUNT_BIG(*) FROM dbo.subscription_payments p
                      WHERE p.listing_id = @listing AND p.subscription_id IS NULL
                        AND p.retained_subscription_id IS NULL);",
            conn,
            tx);

        command.Parameters.AddWithValue("listing", listingId);
        command.Parameters.AddWithValue("admin", deletedByAdminId);

        await using var reader = await command.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct))
        {
            return new Retention(0, 0, 0);
        }

        return new Retention(reader.GetInt32(0), reader.GetInt32(1), (int)reader.GetInt64(2));
    }
}
