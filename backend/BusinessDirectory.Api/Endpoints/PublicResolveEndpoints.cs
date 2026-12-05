using BusinessDirectory.Api.Data;
using BusinessDirectory.Api.Listings;
using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Endpoints;

/// <summary>
/// What a public path means, for the website's catch-all route to act on.
///
/// <para>
/// The website has one dynamic route left — <c>app/[...path]/page.tsx</c> — and it asks this
/// endpoint what the path it was handed is. The answer is either a page to render with named
/// identifiers, a path to redirect to permanently, or nothing.
/// </para>
///
/// <para>
/// <b>Why the website does not work it out itself.</b> It could resolve the live slugs from the
/// taxonomy and locality lists it already caches, and only ask here on a miss. That would be
/// faster and it would also be a second implementation of resolution — the same arrangement that
/// let the sitemap and the robots directives disagree about indexability on 139 URLs. One
/// resolver. The cost is one cached fetch per distinct path.
/// </para>
///
/// <para>
/// The reference data is read on every call rather than held in memory: it is three small queries
/// against indexed tables, the website caches the answer per path, and a resolver with its own
/// cache would need its own invalidation — a second thing to get wrong when an area is renamed.
/// </para>
/// </summary>
public static class PublicResolveEndpoints
{
    /// <param name="Kind">
    /// <c>notFound</c>, <c>redirect</c>, <c>city</c>, <c>segment</c>, <c>category</c>,
    /// <c>subcategory</c>, <c>locality</c>, <c>localityCategory</c> or <c>listing</c>.
    /// </param>
    /// <param name="Target">Where to send the visitor, for <c>redirect</c> and nothing else.</param>
    public sealed record ResolveDto(
        string Kind,
        string? Target,
        string? CitySlug,
        string? LocalitySlug,
        string? CategorySlug,
        string? ListingSlug);

    public static RouteGroupBuilder MapPublicResolveEndpoints(this RouteGroupBuilder group)
    {
        group.MapGet("/resolve", Resolve);
        return group;
    }

    private static async Task<IResult> Resolve(
        string? path, SqlDatabase db, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(path))
        {
            return Results.Ok(Dto(UrlResolver.Resolution.NotFound));
        }

        var snapshot = await ReadSnapshotAsync(db, ct);
        var resolution = await UrlResolver.ResolveAsync(path, snapshot, new ListingLookup(db), ct);
        return Results.Ok(Dto(resolution));
    }

    private static ResolveDto Dto(UrlResolver.Resolution resolution) => new(
        resolution.Kind switch
        {
            UrlResolver.Outcome.Redirect => "redirect",
            UrlResolver.Outcome.City => "city",
            UrlResolver.Outcome.Segment => "segment",
            UrlResolver.Outcome.Category => "category",
            UrlResolver.Outcome.Subcategory => "subcategory",
            UrlResolver.Outcome.Locality => "locality",
            UrlResolver.Outcome.LocalityCategory => "localityCategory",
            UrlResolver.Outcome.Listing => "listing",
            _ => "notFound",
        },
        resolution.Target,
        resolution.CitySlug,
        resolution.LocalitySlug,
        resolution.CategorySlug,
        resolution.ListingSlug);

    /// <summary>
    /// The cities, localities, taxonomy and retired slugs resolution needs.
    ///
    /// <para>
    /// Only active rows. A retired locality or category is not a page, so it must not be resolved
    /// to and must not be redirected to either — a 308 to a page that then answers 404 is worse
    /// than the 404 the visitor would have had. While it is retired its URL answers 404, and
    /// retiring is reversible, which is why that is not a 410 (decision D77).
    /// </para>
    /// </summary>
    private static async Task<UrlResolver.Snapshot> ReadSnapshotAsync(
        SqlDatabase db, CancellationToken ct)
    {
        var cities = new List<UrlResolver.CityRow>();
        await using (var command = db.CreateCommand(
            "SELECT id, slug FROM dbo.cities WHERE is_active = 1 ORDER BY id"))
        {
            await using var reader = await command.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
            {
                cities.Add(new UrlResolver.CityRow(reader.GetInt32(0), reader.GetString(1)));
            }
        }

        var localities = new List<UrlResolver.LocalityRow>();
        await using (var command = db.CreateCommand(
            @"SELECT ci.slug, lo.slug
              FROM dbo.localities lo
              JOIN dbo.cities ci ON ci.id = lo.city_id AND ci.is_active = 1
              WHERE lo.is_active = 1
              ORDER BY ci.slug, lo.slug"))
        {
            await using var reader = await command.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
            {
                localities.Add(new UrlResolver.LocalityRow(reader.GetString(0), reader.GetString(1)));
            }
        }

        var categories = new List<UrlResolver.CategoryRow>();
        await using (var command = db.CreateCommand(
            /* A parent that is retired makes its child unreachable from every list that walks down
               from the top, so the child is excluded here too -- the same rule the sitemap applies.
               A segment has no parent, so the OR keeps it in. */
            @"SELECT c.slug, c.level, p.slug
              FROM dbo.categories c
              LEFT JOIN dbo.categories p ON p.id = c.parent_id
              WHERE c.is_active = 1 AND (c.parent_id IS NULL OR p.is_active = 1)
              ORDER BY c.level, c.slug"))
        {
            await using var reader = await command.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
            {
                categories.Add(new UrlResolver.CategoryRow(
                    reader.GetString(0),
                    reader.GetInt16(1),
                    reader.IsDBNull(2) ? null : reader.GetString(2)));
            }
        }

        /* Retired slugs, joined to the slug each entity carries *now*. Resolved by the query, not
           by walking a chain in code: that is what makes one redirect hop enough however many
           times a thing has been renamed.

           Listings are not here. They are the one unbounded set, and a snapshot of every listing
           slug ever used would grow without limit; they are looked up one at a time below. */
        var history = new List<UrlResolver.HistoryRow>();
        await using (var command = db.CreateCommand(
            @"SELECT h.entity_type, h.old_slug, ci.slug, NULL
              FROM dbo.slug_history h
              JOIN dbo.cities ci ON ci.id = h.entity_id AND ci.is_active = 1
              WHERE h.entity_type = 'city'
              UNION ALL
              SELECT h.entity_type, h.old_slug, lo.slug, ci.slug
              FROM dbo.slug_history h
              JOIN dbo.localities lo ON lo.id = h.entity_id AND lo.is_active = 1
              JOIN dbo.cities ci ON ci.id = lo.city_id AND ci.is_active = 1
              WHERE h.entity_type = 'locality'
              UNION ALL
              SELECT h.entity_type, h.old_slug, c.slug, NULL
              FROM dbo.slug_history h
              JOIN dbo.categories c ON c.id = h.entity_id AND c.is_active = 1
              WHERE h.entity_type = 'category'"))
        {
            await using var reader = await command.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
            {
                history.Add(new UrlResolver.HistoryRow(
                    reader.GetString(0),
                    reader.GetString(1),
                    reader.GetString(2),
                    reader.IsDBNull(3) ? null : reader.GetString(3)));
            }
        }

        return new UrlResolver.Snapshot(cities, localities, categories, history);
    }

    /// <summary>Listings, one slug at a time, because they are the set too large to snapshot.</summary>
    private sealed class ListingLookup(SqlDatabase db) : UrlResolver.IListingLookup
    {
        private const string Columns =
            @"SELECT ci.slug, lo.slug, pc.slug, li.slug
              FROM dbo.listings li
              JOIN dbo.localities lo ON lo.id = li.locality_id
              JOIN dbo.cities ci ON ci.id = lo.city_id
              JOIN dbo.listing_categories lc ON lc.listing_id = li.id AND lc.is_primary = 1
              JOIN dbo.categories pc ON pc.id = lc.category_id
              WHERE li.status = 'active'";

        public async Task<UrlResolver.ListingTarget?> ByCurrentSlugAsync(
            string slug, CancellationToken ct)
        {
            await using var command = db.CreateCommand(Columns + " AND li.slug = @slug");
            command.Parameters.AddWithValue("slug", slug);
            return await ReadOne(command, ct);
        }

        public async Task<UrlResolver.ListingTarget?> ByHistoricalSlugAsync(
            string slug, CancellationToken ct)
        {
            /* Identity is listings.id, carried by the slug_history row. Nothing else counts: a
               similar name or the same category is not evidence that two rows are one business,
               and a redirect built on resemblance would walk somebody to a different company
               (decision D76).

               TOP (2), so two claimants can be told from one. Two means no verified identity,
               which means 404 rather than a choice between them. */
            await using var command = db.CreateCommand(
                Columns + @" AND li.id IN (
                    SELECT TOP (2) h.entity_id FROM dbo.slug_history h
                    WHERE h.entity_type = 'listing' AND h.old_slug = @slug)");
            command.Parameters.AddWithValue("slug", slug);

            await using var reader = await command.ExecuteReaderAsync(ct);
            if (!await reader.ReadAsync(ct))
            {
                return null;
            }
            var first = Target(reader);
            return await reader.ReadAsync(ct) ? null : first;
        }

        private static async Task<UrlResolver.ListingTarget?> ReadOne(
            SqlCommand command, CancellationToken ct)
        {
            await using var reader = await command.ExecuteReaderAsync(ct);
            return await reader.ReadAsync(ct) ? Target(reader) : null;
        }

        private static UrlResolver.ListingTarget Target(SqlDataReader reader) => new(
            reader.GetString(0), reader.GetString(1), reader.GetString(2), reader.GetString(3));
    }
}
