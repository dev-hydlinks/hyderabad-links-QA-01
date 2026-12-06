using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Listings;

/// <summary>
/// A deleted listing's SEO overrides go with it.
///
/// <c>dbo.page_meta</c> (S0021) addresses a page by <c>entity_type</c> + <c>entity_id</c>, which is
/// what lets one table serve listings, categories, localities and static pages without a migration
/// per page kind — and it is also why it carries no foreign key to <c>dbo.listings</c>:
/// <c>entity_id</c> means a different table depending on the row, so there is nothing for a
/// constraint to point at and nothing for the database to cascade. The relationship is therefore
/// maintained here, in the two places that delete a listing, exactly as <c>staged_for_listing_id</c>
/// already is.
///
/// Without this, deleting a listing leaves its overrides behind, addressing an id that no longer
/// resolves. S0036 gave every one of those rows an <c>is_active</c> flag that backfills to 1, so the
/// admin SEO screen goes on listing them as live configurations for a listing nobody can open, and
/// the <c>page_meta_not_empty</c> CHECK guarantees each one was meant to do something — a stale
/// <c>noindex</c> or a stale title, waiting for an id to be handed out again.
/// </summary>
public static class ListingSeoOverrides
{
    /// <summary>
    /// Removes every SEO override for <paramref name="listingId"/> and for any staged copy of it,
    /// in the caller's transaction, and answers how many rows went.
    ///
    /// Call it <b>before</b> the staged copies are deleted: it finds them through
    /// <c>staged_for_listing_id</c>, which is gone once they are.
    /// </summary>
    public static async Task<int> DeleteForListingAsync(
        SqlConnection conn,
        SqlTransaction tx,
        long listingId,
        CancellationToken ct)
    {
        await using var command = new SqlCommand(
            @"DELETE FROM dbo.page_meta
              WHERE entity_type = 'listing'
                AND (entity_id = @id
                     OR entity_id IN (SELECT id FROM dbo.listings
                                      WHERE staged_for_listing_id = @id))",
            conn, tx);
        command.Parameters.AddWithValue("id", listingId);
        return await command.ExecuteNonQueryAsync(ct);
    }
}
