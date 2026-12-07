using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Listings;

/// <summary>
/// Where a public address goes once the thing it named has been deleted.
///
/// <para>
/// <b>The gap this fills.</b> A listing that is <i>renamed</i> leaves a <c>slug_history</c> row,
/// and <c>UrlResolver</c> resolves the old slug through that row to the listing's current URL. A
/// listing that is <i>deleted</i> leaves nothing: the row is gone, so there is no identity for
/// history to point at. <c>/hyderabad/nacharam/car-repair-and-service/rithik-automotives</c> is a
/// real example — an address this directory published in its own sitemap, which answered 404 the
/// moment the listing behind it went, with every link and every bit of ranking it had earned
/// thrown away silently.
/// </para>
///
/// <para>
/// <b>Why a path and not a reference.</b> The row a reference would point at is the row being
/// deleted. What survives deletion is the knowledge, held only at that moment, of which locality
/// and category the business was filed under — and that is a page that still exists and is still
/// the most useful place to land. So the tombstone is written in the deleting transaction, from
/// the listing's own joins, before those joins stop resolving.
/// </para>
///
/// <para>
/// <b>Why it is not a 410.</b> A 410 is honest about the business being gone and useless to
/// everybody: the visitor gets nothing, and the links pointing at that address stop counting for
/// anything. A 308 to the category-in-area page sends somebody looking for a carpenter in Alwal to
/// the carpenters in Alwal, which is what they wanted.
/// </para>
///
/// <para>
/// Read <b>last</b> by the resolver, only on a path that is otherwise a 404
/// (<see cref="UrlResolver.ResolveAsync"/>), so a live page always wins and a tombstone can never
/// shadow a business that exists now.
/// </para>
/// </summary>
public static class UrlTombstones
{
    /// <summary>The only reason there is so far. The column takes more; see S0040.</summary>
    public const string ListingDeleted = "listing_deleted";

    /// <summary>
    /// Records where a listing's public address should send people once the listing is gone, in
    /// the caller's transaction.
    ///
    /// <para>
    /// Call it <b>before</b> the <c>DELETE</c>, for the same reason
    /// <see cref="ListingSeoOverrides.DeleteForListingAsync"/> is called before the staged copies
    /// go: it reads the joins that the delete destroys.
    /// </para>
    ///
    /// <para>
    /// Writes nothing, and reports false, when the listing has no public address to retire — no
    /// primary category, so <see cref="PublicUrl.ForListing"/> would have answered null and the
    /// listing never had a page. Also writes nothing for a row whose target would be the path
    /// itself: a business path begins with its category and the page it is being sent to begins
    /// with the city, so the two cannot be equal, but <c>url_tombstones_not_self</c> refuses it
    /// rather than it being assumed away.
    /// </para>
    ///
    /// <para>
    /// <b>Both of the listing's addresses are retired, not only its current one (D82).</b> The
    /// canonical address is <c>/{category}/{area}/{business}</c>; the city-first
    /// <c>/{city}/{area}/{category}/{business}</c> is the one that is in the index, printed on
    /// cards and linked from other sites, because it is what this directory published for the
    /// whole of its life before that cutover. Writing only the new one would mean a listing
    /// deleted after this release had its <i>indexed</i> address 404 — reintroducing, for every
    /// future deletion, the exact gap this file was written to close.
    /// </para>
    ///
    /// <para>
    /// <c>MERGE</c> rather than <c>INSERT</c>: a slug can be retired, handed back by
    /// <see cref="SlugGenerator.NextFree"/> — it cannot, because
    /// <c>ListingWriter.TakenSlugsAsync</c> unions <c>slug_history</c> — and in any case the same
    /// path may be tombstoned twice if a listing is restored and deleted again. The later answer
    /// is the right one.
    /// </para>
    /// </summary>
    public static async Task<bool> RecordListingDeletionAsync(
        SqlConnection conn,
        SqlTransaction tx,
        long listingId,
        CancellationToken ct)
    {
        string citySlug, localitySlug, categorySlug, listingSlug;

        await using (var read = new SqlCommand(
            @"SELECT ci.slug, lo.slug, pc.slug, li.slug
              FROM dbo.listings li
              JOIN dbo.localities lo ON lo.id = li.locality_id
              JOIN dbo.cities ci ON ci.id = lo.city_id
              JOIN dbo.listing_categories lc ON lc.listing_id = li.id AND lc.is_primary = 1
              JOIN dbo.categories pc ON pc.id = lc.category_id
              WHERE li.id = @id", conn, tx))
        {
            read.Parameters.AddWithValue("id", listingId);
            await using var reader = await read.ExecuteReaderAsync(ct);
            if (!await reader.ReadAsync(ct))
            {
                // No primary category, or no locality: this listing never had a public page.
                return false;
            }
            citySlug = reader.GetString(0);
            localitySlug = reader.GetString(1);
            categorySlug = reader.GetString(2);
            listingSlug = reader.GetString(3);
        }

        /* The listing's own category-in-area page: "carpenters in Alwal" for a carpenter in Alwal.
           The nearest page that is still true, rather than the city page, which would be true of
           every deletion and useful for none. */
        var target = PublicUrl.ForLocalityCategory(citySlug, localitySlug, categorySlug);

        /* Both addresses, newest first: the canonical one, and the city-first one that is what is
           actually indexed and linked. One MERGE each, in the caller's transaction. */
        string?[] paths =
        [
            PublicUrl.ForListing(citySlug, localitySlug, categorySlug, listingSlug),
            PublicUrl.Legacy.ForCityListing(citySlug, localitySlug, categorySlug, listingSlug),
        ];

        var written = false;
        foreach (var path in paths)
        {
            if (path is null || string.Equals(path, target, StringComparison.Ordinal))
            {
                continue;
            }

            /* Guarded on the table existing, like the read is: the API is deployed before S0040 is
               applied (`SchemaContract.ToleratedAbove`), and in that window a delete must still
               succeed. A listing deleted then simply has no tombstone, which is the behaviour this
               whole file replaced -- not a failed delete, which would be worse than either. */
            await using var write = new SqlCommand(
                @"IF OBJECT_ID('dbo.url_tombstones', 'U') IS NOT NULL
                  BEGIN
                      MERGE dbo.url_tombstones AS t
                      USING (SELECT @path AS path) AS s ON t.path = s.path
                      WHEN MATCHED THEN
                          UPDATE SET target = @target, reason = @reason, created_at = SYSDATETIMEOFFSET()
                      WHEN NOT MATCHED THEN
                          INSERT (path, target, reason) VALUES (@path, @target, @reason);
                  END",
                conn, tx);
            write.Parameters.AddWithValue("path", path);
            write.Parameters.AddWithValue("target", target);
            write.Parameters.AddWithValue("reason", ListingDeleted);
            await write.ExecuteNonQueryAsync(ct);
            written = true;
        }

        return written;
    }

    /// <summary>
    /// Where <paramref name="path"/> should send a visitor, or null when nothing is recorded.
    ///
    /// <para>
    /// A single lookup on the clustered primary key. It is reached only after every live lookup
    /// and every history lookup has failed, so it costs nothing on a page that exists and one
    /// seek on a 404.
    /// </para>
    /// </summary>
    public static async Task<string?> TargetAsync(
        Data.SqlDatabase db, string path, CancellationToken ct)
    {
        /* <b>Guarded on the table existing.</b> `docs/deployment.md` deploys the API first and
           applies the migration afterwards, and S0040 is listed in
           `SchemaContract.ToleratedAbove` for exactly that reason. Without this guard, every 404
           on the site between the deploy and the migration would be an "invalid object name"
           exception instead -- so the one window the deploy order exists to make safe would be
           the one window the resolver broke in. */
        await using var command = db.CreateCommand(
            @"IF OBJECT_ID('dbo.url_tombstones', 'U') IS NULL
                  SELECT CAST(NULL AS nvarchar(400));
              ELSE
                  SELECT target FROM dbo.url_tombstones WHERE path = @path;");
        command.Parameters.AddWithValue("path", path);
        return await command.ExecuteScalarAsync(ct) as string;
    }
}
