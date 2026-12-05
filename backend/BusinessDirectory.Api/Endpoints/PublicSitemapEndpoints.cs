using BusinessDirectory.Api.Data;
using BusinessDirectory.Api.Listings;

namespace BusinessDirectory.Api.Endpoints;

/// <summary>
/// What belongs in the public sitemap: every page a search engine should know about, and when it
/// last changed.
///
/// It is its own endpoint rather than a page of search results because a sitemap wants everything at
/// once with no ranking, and because only this view needs to carry a last-modified date.
///
/// <para>
/// Only <c>active</c> listings are included. A draft, a listing waiting for review, a rejected one
/// and a suspended one are all absent, because none of them has a page a visitor could open.
/// </para>
///
/// <para>
/// <b>Every other page comes from <see cref="PageEligibilityReader"/>, filtered through
/// <see cref="IndexEligibility"/> — the same decision the page's own <c>robots</c> directive is
/// read from.</b> This endpoint used to list every active category on its own authority, with no
/// condition on anything existing beneath it, while each page set <c>noindex</c> when its own
/// search came back empty. The two disagreed on 139 of 167 URLs: the sitemap said "worth your
/// time" and the page said "do not index me". There is now one decision and the contradiction is
/// not expressible.
/// </para>
/// </summary>
public static class PublicSitemapEndpoints
{
    /// <summary>
    /// The sitemap protocol's own ceiling is 50,000 URLs per file. Hyderabad Links is far below it;
    /// when it is not, this is the number that says the sitemap has to be split into an index.
    /// </summary>
    public const int MaxUrls = 50_000;

    public sealed record SitemapEntryDto(string Url, DateTimeOffset? LastModified);

    /// <param name="Pages">
    /// Every indexable page that is not a listing: the city, its segments, categories and
    /// subcategories, its localities, and the locality-plus-subcategory pairs that have something
    /// on them. Already filtered — whatever is in this list is a page whose own
    /// <c>robots</c> directive allows indexing.
    /// </param>
    /// <param name="Truncated">
    /// True when the listing cap was reached, so whoever renders the sitemap knows it is now
    /// incomplete and needs splitting rather than silently losing pages.
    /// </param>
    public sealed record SitemapDto(
        IReadOnlyList<SitemapEntryDto> Listings,
        IReadOnlyList<SitemapEntryDto> Pages,
        bool Truncated);

    public static RouteGroupBuilder MapPublicSitemapEndpoints(this RouteGroupBuilder group)
    {
        group.MapGet("/sitemap", GetSitemap);
        return group;
    }

    private static async Task<IResult> GetSitemap(
        SqlDatabase db, IConfiguration configuration, CancellationToken ct)
    {
        var listings = new List<SitemapEntryDto>();
        await using (var command = db.CreateCommand(
            /* TOP (@limit) rather than LIMIT, and a CASE rather than GREATEST, which SQL Server
               does not have. published_at is null until a listing first goes live, and the CASE
               keeps the "whichever is later" meaning including that case. */
            @"SELECT TOP (@limit) ci.slug, lo.slug, pc.slug, li.slug,
                     CASE WHEN li.published_at IS NULL OR li.updated_at > li.published_at
                          THEN li.updated_at ELSE li.published_at END
              FROM dbo.listings li
              JOIN dbo.localities lo ON lo.id = li.locality_id
              JOIN dbo.cities ci ON ci.id = lo.city_id
              JOIN dbo.listing_categories lc ON lc.listing_id = li.id AND lc.is_primary = 1
              JOIN dbo.categories pc ON pc.id = lc.category_id
              WHERE li.status = 'active'
                /* A listing whose page_meta says noindex is left out. A sitemap entry says the page
                   is worth a crawler's time and a noindex tag says the opposite, so including it
                   would make the two contradict each other. */
                AND NOT EXISTS (
                    SELECT 1 FROM dbo.page_meta m
                    WHERE m.entity_type = 'listing' AND m.entity_id = li.id AND m.noindex = 1)
              ORDER BY li.updated_at DESC"))
        {
            // One over the cap, so a full page tells us there is more rather than guessing.
            command.Parameters.AddWithValue("limit", MaxUrls + 1);
            await using var reader = await command.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
            {
                listings.Add(new SitemapEntryDto(
                    PublicUrl.ForListing(
                        reader.GetString(0), reader.GetString(1), reader.GetString(2), reader.GetString(3))!,
                    reader.IsDBNull(4) ? null : reader.GetFieldValue<DateTimeOffset>(4)));
            }
        }

        var truncated = listings.Count > MaxUrls;
        if (truncated)
        {
            listings.RemoveAt(listings.Count - 1);
        }

        /* Every other page, decided once. A page that does not pass is simply absent: this list is
           the sitemap, so "absent" and "not advertised" are the same thing, which is the property
           that makes the sitemap and the robots directives agree by construction rather than by
           both being maintained correctly. */
        var thresholds = IndexEligibility.Thresholds.From(configuration);
        var pages = new List<SitemapEntryDto>();
        foreach (var page in await PageEligibilityReader.ReadAsync(db, ct))
        {
            if (IndexEligibility.Decide(page.Kind, page.Facts, thresholds).Indexable)
            {
                pages.Add(new SitemapEntryDto(page.Path, null));
            }
        }

        return Results.Ok(new SitemapDto(listings, pages, truncated));
    }
}
