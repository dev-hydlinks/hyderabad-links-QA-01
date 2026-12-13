using BusinessDirectory.Api.Data;
using BusinessDirectory.Api.Media;
using BusinessDirectory.Api.Listings;

namespace BusinessDirectory.Api.Endpoints;

/// <summary>
/// The two homepage shelves, under /api/v1/public/listings/highlights.
///
/// Both are built from rows the database already holds. Nothing here scores a listing on a number
/// the application invented:
///
///   Featured — listings a super admin has chosen by hand, most recently chosen first. The one
///              curated thing on the page, and deliberately a decision with a name against it
///              (S0017). It used to mean "is paying right now", which made it a list of whoever had
///              bought the Verified plan — useful, but not a recommendation anyone had made.
///   Trending — listings with the most real activity in the last 30 days: enquiries sent to them,
///              favourites saved against them, and approved reviews written about them. A listing
///              with no activity in the window never appears, so an empty shelf is an honest empty
///              shelf rather than a filler list.
///
/// The counts are deliberately NOT returned to the browser. How many enquiries a business receives
/// is its own commercial information, and a public endpoint that reported it would hand every
/// competitor a lead-volume report. The ordering carries the signal; the numbers stay server-side.
/// </summary>
public static class PublicHighlightsEndpoints
{
    /// <summary>How far back "trending" looks. Thirty days is long enough that a quiet week does not empty the shelf.</summary>
    private const int TrendingWindowDays = 30;

    /// <summary>Shelf size. Eight fills a four-up grid on two rows and keeps the homepage query small.</summary>
    private const int ShelfSize = 8;

    public sealed record HighlightDto(
        string Slug,
        string Name,
        string CitySlug,
        string LocalitySlug,
        string LocalityName,
        string CategorySlug,
        string CategoryName,
        string? AddressLine,
        string PhonePrimary,
        string? PhoneWhatsapp,
        string Url,
        string? LogoUrl,
        string? PhotoUrl,
        /// <summary>True while a paid period is running. The card draws the badge from this.</summary>
        bool Verified);

    /// <summary>A named shelf a super admin created, with the listings on it.</summary>
    public sealed record FeaturedGroupDto(
        string Slug, string Title, string? Subtitle, IReadOnlyList<HighlightDto> Listings);

    public sealed record HighlightsDto(
        IReadOnlyList<HighlightDto> Featured,
        IReadOnlyList<HighlightDto> Trending,
        /// <summary>So the site can say "most active in the last 30 days" without hard-coding the number twice.</summary>
        int TrendingWindowDays,

        /// <summary>
        /// Named shelves, in the order staff chose. Empty when nobody has made one, which is the
        /// normal state -- the default Featured shelf above is unaffected either way.
        /// </summary>
        IReadOnlyList<FeaturedGroupDto> FeaturedGroups);

    public static RouteGroupBuilder MapPublicHighlightsEndpoints(this RouteGroupBuilder group)
    {
        group.MapGet("/listings/highlights", GetHighlights);
        return group;
    }

    // The card columns, shared by both shelves so the two lists cannot drift apart in shape.
    // Hidden media is skipped the same way the search does it: a listing that lapsed from Verified
    // keeps its files, but the ones over the free allowance stop being shown.
    private const string CardColumns = @"
        li.slug, li.name, c.slug AS city_slug, lo.slug AS locality_slug, lo.name AS locality_name,
        cat.slug AS category_slug, cat.name AS category_name, li.address_line,
        li.phone_primary, li.phone_whatsapp,
        -- listing_visible_media (S0012), not listing_media: the view applies the plan's current
        -- allowance, so a lapsed listing loses its logo from these shelves at the same moment it
        -- loses it from its own page.
        (SELECT m.storage_key FROM dbo.listing_visible_media m
         WHERE m.listing_id = li.id AND m.kind = 'logo'
         ORDER BY m.sort_order, m.id OFFSET 0 ROWS FETCH NEXT 1 ROWS ONLY) AS logo_key,
        (SELECT m.storage_key FROM dbo.listing_visible_media m
         WHERE m.listing_id = li.id AND m.kind = 'photo'
         ORDER BY m.sort_order, m.id OFFSET 0 ROWS FETCH NEXT 1 ROWS ONLY) AS photo_key,
        e.is_verified";

    // The joins every card needs: its locality, its city, and its primary category.
    private const string CardJoins = @"
        FROM dbo.listings li
        JOIN dbo.localities lo ON lo.id = li.locality_id
        JOIN dbo.cities c ON c.id = lo.city_id
        JOIN dbo.listing_categories lc ON lc.listing_id = li.id AND lc.is_primary = 1
        -- Inner, not left: a listing with no primary category has no public page to link to,
        -- so it does not belong on a shelf.
        JOIN dbo.categories cat ON cat.id = lc.category_id
        JOIN dbo.listing_entitlements e ON e.listing_id = li.id";

    /// <summary>
    /// Everything the homepage's shelves need, in one round trip.
    ///
    /// <para>
    /// <b>What this used to cost.</b> Four reads on four pooled connections: the Featured shelf,
    /// the Trending shelf, the list of named shelves, and then <i>one more per named shelf</i>. The
    /// N+1 was deliberate and was written down as such -- at most four shelves, and the page is
    /// cached -- but the premise under it was that a round trip is cheap. It is not: the QA database
    /// is in Sydney and the API is in Central India, so every one of them is about 140 ms of ocean
    /// whatever it asks for. With no named shelves at all this endpoint answered in 539 ms; with
    /// the four it allows it would have been near 1.1 s, every time the 300-second cache lapsed.
    /// </para>
    ///
    /// <para>
    /// It is now one command with four result sets, and the fourth covers every named shelf at once
    /// through a <c>ROW_NUMBER</c> window rather than a query each. So the cost no longer depends on
    /// how many shelves staff have made, which is the part that matters: the previous shape got
    /// slower as the feature got used.
    /// </para>
    ///
    /// <para>
    /// Read positionally, and an unread result set is silently dropped rather than raised --
    /// <c>scripts/check-batched-result-sets.test.mjs</c> counts the statements against the
    /// <c>NextResultAsync</c> calls and fails the build if they disagree.
    /// </para>
    /// </summary>
    private static async Task<IResult> GetHighlights(
        string? city,
        SqlDatabase db,
        IMediaStorage storage,
        CancellationToken ct)
    {
        await using var command = db.CreateCommand($@"
            -- 1. Featured: the listings a super admin chose for the default shelf (S0017).
            --
            --    `status = 'active'` is checked here even though featuring refuses a listing that
            --    is not live: a featured listing can be suspended afterwards, and the homepage must
            --    drop it the moment it is, rather than keep a card that leads to a page the public
            --    cannot see.
            SELECT TOP (@take) {CardColumns}
            {CardJoins}
            WHERE li.status = 'active'
              AND li.featured_at IS NOT NULL
              AND li.homepage_group_id IS NULL
              AND (@city IS NULL OR c.slug = @city)
            ORDER BY li.featured_at DESC, li.name;

            /* 2. Trending: ranked by real events inside the window. The three counts are summed
                  with no weighting -- an enquiry, a favourite and a review each count once, because
                  any weighting between them would be a number this project made up. */
            WITH window_start AS (SELECT DATEADD(day, -@days, SYSDATETIMEOFFSET()) AS since),
            activity AS (
                SELECT li.id AS listing_id,
                       (SELECT COUNT_BIG(*) FROM dbo.enquiries q, window_start w
                        WHERE q.listing_id = li.id AND q.created_at >= w.since)
                     + (SELECT COUNT_BIG(*) FROM dbo.favourites f, window_start w
                        WHERE f.listing_id = li.id AND f.created_at >= w.since)
                     + (SELECT COUNT_BIG(*) FROM dbo.reviews r, window_start w
                        WHERE r.listing_id = li.id AND r.status = 'approved' AND r.created_at >= w.since)
                       AS events
                FROM dbo.listings li
                WHERE li.status = 'active'
            )
            SELECT TOP (@take) {CardColumns}
            {CardJoins}
            JOIN activity a ON a.listing_id = li.id
            WHERE li.status = 'active'
              AND a.events > 0
              AND (@city IS NULL OR c.slug = @city)
            ORDER BY a.events DESC, li.published_at DESC, li.name;

            -- 3. The named shelves staff have made, in the order they chose.
            SELECT id, slug, title, subtitle FROM dbo.homepage_groups
            WHERE is_active = 1 ORDER BY sort_order, id;

            /* 4. The cards for every named shelf, in one pass.
 
                  `ROW_NUMBER` partitioned by the shelf gives each one its own top @take without a
                  query each, and the ordering inside a partition is the one the per-shelf query
                  used. `homepage_group_id` and `rn` are selected last on purpose: the card columns
                  keep their ordinals, so `ReadCard` below is the same reader it was for the three
                  sets above and the four lists cannot drift apart in shape. `group_id` is read by
                  name rather than by position, so adding a card column cannot disturb it. */
            WITH shelved AS (
                SELECT {CardColumns},
                       li.homepage_group_id AS group_id,
                       ROW_NUMBER() OVER (PARTITION BY li.homepage_group_id
                                          ORDER BY li.featured_at DESC, li.name) AS rn
                {CardJoins}
                WHERE li.status = 'active'
                  AND li.featured_at IS NOT NULL
                  AND li.homepage_group_id IS NOT NULL
                  AND (@city IS NULL OR c.slug = @city)
            )
            SELECT * FROM shelved WHERE rn <= @take ORDER BY group_id, rn;");
        command.Parameters.AddWithValue("take", ShelfSize);
        command.Parameters.AddWithValue("days", TrendingWindowDays);
        command.Parameters.AddWithValue("city", (object?)city ?? DBNull.Value);

        await using var reader = await command.ExecuteReaderAsync(ct);

        // ---- set 1: Featured --------------------------------------------------------------------
        var featured = new List<HighlightDto>();
        while (await reader.ReadAsync(ct)) featured.Add(ReadCard(reader, storage));

        // ---- set 2: Trending --------------------------------------------------------------------
        await reader.NextResultAsync(ct);
        var trending = new List<HighlightDto>();
        while (await reader.ReadAsync(ct)) trending.Add(ReadCard(reader, storage));

        // ---- set 3: the shelves themselves ------------------------------------------------------
        await reader.NextResultAsync(ct);
        var shelves = new List<(int Id, string Slug, string Title, string? Subtitle)>();
        while (await reader.ReadAsync(ct))
        {
            shelves.Add((
                reader.GetInt32(0),
                reader.GetString(1),
                reader.GetString(2),
                reader.IsDBNull(3) ? null : reader.GetString(3)));
        }

        // ---- set 4: their cards, grouped by shelf -----------------------------------------------
        await reader.NextResultAsync(ct);
        var cardsByShelf = new Dictionary<int, List<HighlightDto>>();
        /* By name, not by ordinal, and this is the one column in the file read that way. The card
           columns are positional because they are shared by all four sets and cannot move
           independently; `group_id` sits after them, so its ordinal depends on how many card
           columns there happen to be. Adding one to `CardColumns` -- an ordinary thing to do --
           would silently shift it, and `GetInt32` on a string column throws while `GetInt32` on
           another integer column would not. */
        var groupIdColumn = reader.GetOrdinal("group_id");
        while (await reader.ReadAsync(ct))
        {
            var groupId = reader.GetInt32(groupIdColumn);
            if (!cardsByShelf.TryGetValue(groupId, out var cards))
            {
                cards = [];
                cardsByShelf[groupId] = cards;
            }
            cards.Add(ReadCard(reader, storage));
        }

        /* A shelf with no live listings is left out entirely rather than rendered as a heading over
           nothing, which is the same rule the Featured and Trending shelves follow. */
        var groups = shelves
            .Where(shelf => cardsByShelf.ContainsKey(shelf.Id))
            .Select(shelf => new FeaturedGroupDto(
                shelf.Slug, shelf.Title, shelf.Subtitle, cardsByShelf[shelf.Id]))
            .ToList();

        return Results.Ok(new HighlightsDto(featured, trending, TrendingWindowDays, groups));
    }

    /// <summary>
    /// One card from the row the reader is on.
    ///
    /// Takes the reader rather than a command, because all four result sets are now read from one.
    /// The thirteen card columns are `CardColumns` in order, so every set reads the same ordinals
    /// and set 4's two extra columns sit after them where they cannot disturb this.
    /// </summary>
    private static HighlightDto ReadCard(Microsoft.Data.SqlClient.SqlDataReader reader, IMediaStorage storage)
    {
        var slug = reader.GetString(0);
        var citySlug = reader.GetString(2);
        var localitySlug = reader.GetString(3);
        var categorySlug = reader.GetString(5);

        return new HighlightDto(
            slug,
            reader.GetString(1),
            citySlug,
            localitySlug,
            reader.GetString(4),
            categorySlug,
            reader.GetString(6),
            reader.IsDBNull(7) ? null : reader.GetString(7),
            reader.GetString(8),
            reader.IsDBNull(9) ? null : reader.GetString(9),
            PublicUrl.ForListing(citySlug, localitySlug, categorySlug, slug)!,
            reader.IsDBNull(10) ? null : storage.PublicUrl(reader.GetString(10)),
            reader.IsDBNull(11) ? null : storage.PublicUrl(reader.GetString(11)),
            Verified: reader.GetBoolean(12));
    }
}
