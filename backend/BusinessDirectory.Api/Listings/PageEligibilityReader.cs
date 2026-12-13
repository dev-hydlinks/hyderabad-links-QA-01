using BusinessDirectory.Api.Data;

namespace BusinessDirectory.Api.Listings;

/// <summary>
/// The facts <see cref="IndexEligibility"/> decides on, for every addressable page, in one read.
///
/// <para>
/// One read rather than one per page on purpose. There are 158 taxonomy slugs, 103 localities and a
/// pair for every locality that has listings; asking per page would be hundreds of round trips for
/// one sitemap render, and the website builds metadata a page at a time, so it would be hundreds
/// again per crawl. The whole map is small enough to send and cache — the same shape that already
/// works for <c>page-meta</c>.
/// </para>
///
/// <para>
/// <b>Counting rule: primary filing only (decision D69).</b> A listing counts towards the one
/// category it is filed under, not towards every category it also appears in. That is the same rule
/// the canonical URL follows, so a page's listing count and the set of listings whose canonical URL
/// sits beneath it are the same set.
/// </para>
///
/// <para>
/// <b>Localities are counted by membership, not by distance.</b> A listing counts towards its own
/// locality and towards every locality it has declared it serves
/// (<c>listing_service_areas</c>) — exactly the rule <c>PublicSearchEndpoints</c> applies for its
/// <c>locality</c> filter. The locality <i>page</i> also shows businesses within 8 km, which is
/// right for a visitor and wrong for this: a page whose only content is its neighbours' has nothing
/// of its own to index, and advertising it would be the thin-page problem under another name.
/// </para>
/// </summary>
public static class PageEligibilityReader
{
    /// <param name="EntityType">
    /// <c>city</c>, <c>segment</c>, <c>category</c>, <c>subcategory</c>, <c>locality</c> or
    /// <c>locality_category</c>. A string rather than the enum so the JSON stays readable and an
    /// older website build does not break on a kind it has not heard of.
    /// </param>
    /// <param name="Key">
    /// The page's own slug, or <c>locality/category</c> for a pair. Keyed by slug, not by id: the
    /// website only ever knows a page by its slug, which is the same reasoning as
    /// <c>page-meta</c>.
    /// </param>
    public sealed record PageFacts(
        string EntityType,
        string Key,
        string Path,
        IndexEligibility.PageKind Kind,
        IndexEligibility.Facts Facts);

    /// <summary>
    /// Every page the public site can address, with the facts it is judged on.
    ///
    /// <para>
    /// Listed in URL order — city, then its taxonomy and localities, then the pairs — because that
    /// is the order the sitemap wants and sorting it twice would be wasted work.
    /// </para>
    ///
    /// <para>
    /// <b>One command, four result sets.</b> These four reads were four commands, which meant four
    /// round trips on four pooled connections, and that is the whole cost of this endpoint: the QA
    /// database is in Sydney and the API is in Central India, so a round trip is about 140 ms of
    /// ocean whatever it asks for. Measured on 2026-12-13, before and after:
    /// <c>/api/v1/public/page-eligibility</c> answered in 697 ms and now answers in about 260 ms,
    /// which is what a single-query endpoint on the same pair of regions costs. The queries were
    /// always independent — nothing between them fed the next — so batching them changes the
    /// number of trips and nothing else.
    /// </para>
    ///
    /// <para>
    /// <b>The hazard that buys.</b> Result sets are read positionally, and an unread set is not an
    /// error: SqlClient drops it silently. A fifth statement added here without its
    /// <c>NextResultAsync</c> would lose a whole category of page from the map, the endpoint would
    /// answer 200, and every page of that kind would quietly go <c>noindex</c>.
    /// <c>scripts/check-batched-result-sets.test.mjs</c> counts the statements against the advances
    /// and fails the build when they disagree.
    /// </para>
    /// </summary>
    public static async Task<List<PageFacts>> ReadAsync(SqlDatabase db, CancellationToken ct)
    {
        var taxonomy = new List<PageFacts>();
        var cities = new List<string>();
        var localities = new List<PageFacts>();
        var pairs = new List<PageFacts>();

        await using var command = db.CreateCommand(
            /* 1. The taxonomy, with transitive listing counts.

                  `listing_count` is transitive: a listing filed under `restaurants` counts towards
                  `restaurants`, towards its parent `restaurants-and-food` and towards that
                  category's segment `food`. Written as two LEFT JOINs down the tree rather than a
                  recursive CTE because the tree is exactly three tiers deep and says so in a CHECK
                  constraint (`categories_three_levels`, S0030) -- a recursive query here would be
                  more general than the data can be, and slower on every call.

                  COUNT(DISTINCT li.id), not COUNT(*): the join down the tree produces one row per
                  (category, child, grandchild) combination, so a listing under a grandchild would
                  otherwise be counted once per sibling branch. */
            @"WITH filed AS (
                  -- Active listings and the single category each is filed under.
                  SELECT li.id, lc.category_id
                  FROM dbo.listings li
                  JOIN dbo.listing_categories lc ON lc.listing_id = li.id AND lc.is_primary = 1
                  WHERE li.status = 'active'
              ),
              complete AS (
                  /* The sufficiency bar, in SQL. A subset of what the owner's own editor calls a
                     complete listing (apps/main-website/src/lib/listing-completion.ts): the four
                     fields of it that this database can test without reading another table per
                     listing. It is a proxy and gate 2 is off by default; when it is turned on,
                     this is the definition it uses, written where it can be read. */
                  SELECT f.id
                  FROM filed f
                  JOIN dbo.listings li ON li.id = f.id
                  WHERE li.address_line IS NOT NULL AND LEN(li.address_line) > 0
                    AND li.description IS NOT NULL AND LEN(li.description) >= 20
                    AND EXISTS (SELECT 1 FROM dbo.listing_media m
                                WHERE m.listing_id = li.id AND m.kind = 'photo' AND m.is_hidden = 0)
                    AND EXISTS (SELECT 1 FROM dbo.listing_opening_hours h WHERE h.listing_id = li.id)
              )
              SELECT c.level, c.slug,
                     (SELECT COUNT_BIG(*) FROM dbo.categories ch
                      WHERE ch.parent_id = c.id AND ch.is_active = 1) AS child_count,
                     COUNT(DISTINCT f.id) AS listing_count,
                     COUNT(DISTINCT cm.id) AS complete_count
              FROM dbo.categories c
              LEFT JOIN dbo.categories ch ON ch.parent_id = c.id AND ch.is_active = 1
              LEFT JOIN dbo.categories gc ON gc.parent_id = ch.id AND gc.is_active = 1
              LEFT JOIN filed f ON f.category_id IN (c.id, ch.id, gc.id)
              LEFT JOIN complete cm ON cm.id = f.id
              WHERE c.is_active = 1
              GROUP BY c.id, c.level, c.slug
              ORDER BY c.level, c.slug;

              -- 2. The cities. A city's own page is always indexable, so it carries no counts --
              --    but it is in the list, because the sitemap is built from this list and leaving
              --    it out would drop the one page the whole directory hangs off.
              SELECT slug FROM dbo.cities WHERE is_active = 1 ORDER BY slug;

              /* 3. The localities. A listing belongs to its own locality and to every locality it
                    has said it serves. UNION, not UNION ALL, so a listing that declares its own
                    area as a service area is not counted twice. */
              WITH membership AS (
                  SELECT li.id AS listing_id, li.locality_id
                  FROM dbo.listings li
                  WHERE li.status = 'active'
                  UNION
                  SELECT li.id, sa.locality_id
                  FROM dbo.listings li
                  JOIN dbo.listing_service_areas sa ON sa.listing_id = li.id
                  WHERE li.status = 'active'
              )
              SELECT ci.slug, lo.slug, COUNT(m.listing_id) AS listing_count
              FROM dbo.localities lo
              JOIN dbo.cities ci ON ci.id = lo.city_id AND ci.is_active = 1
              LEFT JOIN membership m ON m.locality_id = lo.id
              WHERE lo.is_active = 1
              GROUP BY ci.slug, lo.slug
              ORDER BY ci.slug, lo.slug;

              /* 4. The locality + subcategory pairs.

                    Only pairs that have at least one listing are produced: the alternative is
                    every locality crossed with every subcategory, which on today's data is
                    103 x 134 = 13,802 pages, all but a handful of them empty. A pair with no
                    listings is absent from this list, which the caller reads as not a page worth
                    offering -- the same answer gate 1 would give it, one round trip cheaper.

                    `city_wide` is the same subcategory counted across the whole city, which is
                    what gate 3 compares against. */
              WITH membership AS (
                  SELECT li.id AS listing_id, li.locality_id, lc.category_id
                  FROM dbo.listings li
                  JOIN dbo.listing_categories lc ON lc.listing_id = li.id AND lc.is_primary = 1
                  WHERE li.status = 'active'
                  UNION
                  SELECT li.id, sa.locality_id, lc.category_id
                  FROM dbo.listings li
                  JOIN dbo.listing_categories lc ON lc.listing_id = li.id AND lc.is_primary = 1
                  JOIN dbo.listing_service_areas sa ON sa.listing_id = li.id
                  WHERE li.status = 'active'
              )
              SELECT ci.slug, lo.slug, c.slug,
                     COUNT(DISTINCT m.listing_id) AS listing_count,
                     (SELECT COUNT(DISTINCT m2.listing_id) FROM membership m2
                      JOIN dbo.localities lo2 ON lo2.id = m2.locality_id
                      WHERE m2.category_id = c.id AND lo2.city_id = ci.id) AS city_wide
              FROM membership m
              JOIN dbo.localities lo ON lo.id = m.locality_id AND lo.is_active = 1
              JOIN dbo.cities ci ON ci.id = lo.city_id AND ci.is_active = 1
              JOIN dbo.categories c ON c.id = m.category_id AND c.is_active = 1
              GROUP BY ci.id, ci.slug, lo.slug, c.id, c.slug
              ORDER BY ci.slug, lo.slug, c.slug;");

        await using var reader = await command.ExecuteReaderAsync(ct);

        // ---- set 1: the taxonomy ----------------------------------------------------------------
        while (await reader.ReadAsync(ct))
        {
            var level = reader.GetInt16(0);
            var slug = reader.GetString(1);
            var kind = level switch
            {
                CategoryTree.SegmentLevel => IndexEligibility.PageKind.Segment,
                CategoryTree.CategoryLevel => IndexEligibility.PageKind.Category,
                _ => IndexEligibility.PageKind.Subcategory,
            };
            taxonomy.Add(new PageFacts(
                kind switch
                {
                    IndexEligibility.PageKind.Segment => "segment",
                    IndexEligibility.PageKind.Category => "category",
                    _ => "subcategory",
                },
                slug,
                // Filled in below, once the city slug is known. The placeholder keeps the record
                // non-null rather than carrying a path that is wrong.
                slug,
                kind,
                /* `COUNT` and `COUNT_BIG` are read differently, and mixing them up is how this
                   whole read used to end in a 500.

                   SQL Server's `COUNT` returns `int` -- with or without `DISTINCT` -- while
                   `COUNT_BIG` returns `bigint`. SqlClient does not widen on request (Npgsql
                   did), so `GetInt64` on an `int` column throws
                   `InvalidCastException: Unable to cast object of type 'System.Int32' to type
                   'System.Int64'` on the first row. `child_count` is `COUNT_BIG(*)` and so is
                   `GetInt64`; `listing_count` and `complete_count` are `COUNT(DISTINCT ...)`
                   and so are `GetInt32`. The two sibling queries further down read their
                   `COUNT(DISTINCT ...)` columns with `GetInt32` already -- these two were the
                   odd ones out.

                   What it cost, because it is worth knowing why the ordinals matter: both
                   callers of this method are the whole of the site's indexing decision, so
                   every request to `/api/v1/public/sitemap` and
                   `/api/v1/public/page-eligibility` answered 500. The website degrades rather
                   than erroring on both -- the sitemap falls back to its fixed pages and
                   `robotsFor` treats a missing verdict as "do not index" -- so the deployed QA
                   site served an 11-URL sitemap with no listing, locality or category page in
                   it, and `noindex` on every city-first page, with no error anywhere a visitor
                   could see. Pinned by `scripts/check-sql-count-types.test.mjs`,
                   which reads every counted column in the API back against how it is read, and
                   was mutation-checked against this exact defect. */
                new IndexEligibility.Facts(
                    Listings: reader.GetInt32(3),
                    CompleteListings: reader.GetInt32(4),
                    Children: (int)reader.GetInt64(2))));
        }

        // ---- set 2: the cities ------------------------------------------------------------------
        await reader.NextResultAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            cities.Add(reader.GetString(0));
        }

        // ---- set 3: the localities --------------------------------------------------------------
        await reader.NextResultAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            var city = reader.GetString(0);
            var locality = reader.GetString(1);
            localities.Add(new PageFacts(
                "locality",
                locality,
                PublicUrl.ForLocality(city, locality),
                IndexEligibility.PageKind.Locality,
                new IndexEligibility.Facts(Listings: reader.GetInt32(2))));
        }

        // ---- set 4: the locality + subcategory pairs --------------------------------------------
        await reader.NextResultAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            var city = reader.GetString(0);
            var locality = reader.GetString(1);
            var category = reader.GetString(2);
            pairs.Add(new PageFacts(
                "locality_category",
                $"{locality}/{category}",
                PublicUrl.ForLocalityCategory(city, locality, category),
                IndexEligibility.PageKind.LocalityCategory,
                new IndexEligibility.Facts(
                    Listings: reader.GetInt32(3),
                    ParentListings: reader.GetInt32(4))));
        }

        /* Assembled in the order the sitemap reads: each city and the taxonomy beneath it, then
           every locality, then every pair. Unchanged from when this was four commands -- the order
           is part of the answer, and the four reads above fill four lists precisely so that
           batching them could not quietly reorder it. */
        var pages = new List<PageFacts>(cities.Count * (1 + taxonomy.Count) + localities.Count + pairs.Count);
        foreach (var city in cities)
        {
            pages.Add(new PageFacts(
                "city", city, PublicUrl.ForCity(city), IndexEligibility.PageKind.City,
                new IndexEligibility.Facts()));
            foreach (var page in taxonomy)
            {
                pages.Add(page with { Path = PublicUrl.ForCityCategory(city, page.Key) });
            }
        }
        pages.AddRange(localities);
        pages.AddRange(pairs);

        return pages;
    }
}
