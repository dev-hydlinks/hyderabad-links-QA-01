using BusinessDirectory.Api.Data;
using System.Data;
using BusinessDirectory.Api.Listings;
using BusinessDirectory.Api.Media;
using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Endpoints;

/// <summary>Read-only public directory endpoints under /api/v1/public. Raw parameterised SQL, no ORM.</summary>
public static class PublicDirectoryEndpoints
{
    public sealed record CityDto(string Slug, string Name, string State);

    public sealed record LocalityDto(string Slug, string Name, double Latitude, double Longitude);

    /// <summary>
    /// One locality suggestion. The city name and state come along so similarly named places can be
    /// told apart once there is a second city.
    /// </summary>
    public sealed record LocalitySuggestionDto(string Slug, string Name, string CityName, string State);

    /// <summary>
    /// The known locality closest to a point, with how far away it is, so the caller can say when
    /// the nearest area we know about is not really where the visitor is standing.
    /// </summary>
    public sealed record NearestLocalityDto(string Slug, string Name, string CityName, string State, int DistanceMetres);

    public sealed record SubCategoryDto(string Slug, string Name, string[] SearchTerms);

    /// <param name="SegmentSlug">
    /// The segment this category sits under, or null while it has none. Added by S0030 and
    /// appended rather than inserted, so a website built before segments existed keeps reading the
    /// same first three members and simply ignores these.
    /// </param>
    public sealed record CategoryDto(
        string Slug,
        string Name,
        List<SubCategoryDto> Children,
        string? SegmentSlug = null,
        string? SegmentName = null);

    /// <summary>One segment, with the categories under it. The top tier of the taxonomy (S0030).</summary>
    public sealed record SegmentDto(string Slug, string Name, List<SegmentCategoryDto> Categories);

    /// <param name="SubcategoryCount">So a segment page can say how deep each category goes.</param>
    public sealed record SegmentCategoryDto(string Slug, string Name, int SubcategoryCount);

    public sealed record NearbyListingDto(
        string Slug,
        string Name,
        string CitySlug,
        string LocalitySlug,
        string LocalityName,
        string CategorySlug,
        string CategoryName,
        int DistanceMetres,
        string? AddressLine,
        string PhonePrimary,
        string? PhoneWhatsapp,
        string Url);

    /// <summary>
    /// One file on a public listing page. Hidden media (over the plan's allowance after a downgrade,
    /// decision D10) is left out entirely, so the public response cannot leak what is not on display.
    /// </summary>
    /// <param name="Label">An award's own heading (S0041). Null for a logo, a photo and a video.</param>
    public sealed record PublicMediaDto(string Kind, string Url, int? Width, int? Height, string? Label = null);

    public sealed record ListingDetailDto(
        string Slug,
        string Name,
        string? Description,
        string? AddressLine,
        string? Pincode,
        string PhonePrimary,
        string? PhoneWhatsapp,
        string? WebsiteUrl,
        double Latitude,
        double Longitude,
        string CitySlug,
        string CityName,
        string LocalitySlug,
        string LocalityName,
        string CategorySlug,
        string CategoryName,
        string Url,
        List<PublicMediaDto> Media,
        /// <summary>
        /// True only while a paid period is actually running. Read from listing_entitlements, which
        /// compares expires_at against the clock, so a lapsed listing stops showing the badge on the
        /// next request rather than waiting for a job to notice.
        /// </summary>
        bool IsVerified,
        /// <summary>
        /// The business's own website and social links. Empty on a free listing, because the
        /// allowance is part of the paid plan -- and empty again once that plan lapses, since the
        /// query below is gated on the same entitlement that drives the badge.
        /// </summary>
        List<PublicLinkDto> Links,

        /// <summary>
        /// The week's opening hours, in day order, and whether the business is open at this moment.
        /// Free as well as paid: this is for the visitor, who is not the one paying.
        /// </summary>
        List<OpeningHoursDto> OpeningHours,
        OpenStatusDto? OpenStatus,

        /// <summary>
        /// FAQs and content sections the plan allows right now. Read through
        /// listing_visible_faqs and listing_visible_content, so anything over a lapsed plan's
        /// allowance disappears here while staying in the database (D10).
        /// </summary>
        List<PublicFaqDto> Faqs,
        List<PublicContentDto> ContentSections,

        /// <summary>
        /// What the business offers, the languages it speaks and what it has on site (S0024).
        /// Offerings and amenities are free on every plan; the languages list is part of the
        /// Verified plan since S0041 and is read through <c>listing_visible_attributes</c>, so it
        /// disappears here while staying in the database when a plan lapses (D10).
        /// </summary>
        List<PublicAttributeDto> Attributes,

        /// <summary>
        /// Who a visitor should ask for (S0041). A Verified field: null on a free listing and null
        /// again once a paid period lapses, because the SELECT gates it on the same entitlement
        /// that drives the badge. The name the owner saved is not deleted by a lapse.
        /// </summary>
        string? ManagedBy,

        /// <summary>
        /// The contact person the owner typed in (S0049): who to ask for, the number to reach
        /// them on and what they do there. <b>Not gated on the plan</b>, unlike
        /// <see cref="ManagedBy"/> -- it is asked of every listing on every plan, so publishing it
        /// only for the paid ones would be asking a free owner for something nobody ever sees.
        /// Any of the three may be null; the page draws the block when there is a name.
        /// </summary>
        string? ContactName,
        string? ContactPhone,
        string? ContactRole);

    /// <param name="Kind">offering, language or amenity.</param>
    public sealed record PublicAttributeDto(string Kind, string Label);

    /// <param name="DayOfWeek">0 = Monday … 6 = Sunday.</param>
    public sealed record OpeningHoursDto(int DayOfWeek, string DayName, string Opens, string Closes);

    /// <param name="OpensAt">When it next opens, if closed now. Null when it is open.</param>
    public sealed record OpenStatusDto(bool IsOpenNow, string? ClosesAt, string? OpensAt, string? OpensDay);

    public sealed record PublicFaqDto(string Question, string Answer);

    public sealed record PublicContentDto(string Heading, string Body);

    /// <param name="Url">Always http or https: enforced on the way in by the API and again by
    /// listing_links_url_shape, so this can be put in an href without further checking.</param>
    public sealed record PublicLinkDto(string LinkType, string Label, string Url);

    public static RouteGroupBuilder MapPublicDirectoryEndpoints(this RouteGroupBuilder group)
    {
        group.MapGet("/cities", GetCities);
        group.MapGet("/cities/{citySlug}/localities", GetLocalities);
        group.MapGet("/localities/search", SearchLocalities);
        group.MapGet("/localities/nearest", GetNearestLocality);
        group.MapGet("/categories", GetCategories);
        /* The tier above. A separate endpoint rather than a changed shape for /categories: that
           response is read by a deployed website, and turning its top level into segments would
           have shown seven rows where it expects seventeen until the new build went out. */
        group.MapGet("/segments", GetSegments);
        group.MapGet("/listings/nearby", GetNearby);
        group.MapGet("/listings/{citySlug}/{localitySlug}/{categorySlug}/{slug}", GetListing);
        return group;
    }

    private static async Task<IResult> GetCities(SqlDatabase db, CancellationToken ct)
    {
        await using var command = db.CreateCommand("SELECT slug, name, state FROM dbo.cities WHERE is_active = 1 ORDER BY name");
        await using var reader = await command.ExecuteReaderAsync(ct);
        var cities = new List<CityDto>();
        while (await reader.ReadAsync(ct))
        {
            cities.Add(new CityDto(reader.GetString(0), reader.GetString(1), reader.GetString(2)));
        }
        return Results.Ok(cities);
    }

    private static async Task<IResult> GetLocalities(string citySlug, SqlDatabase db, CancellationToken ct)
    {
        await using var command = db.CreateCommand(
            @"SELECT l.slug, l.name, l.center.Lat, l.center.Long
              FROM dbo.localities l
              JOIN dbo.cities c ON c.id = l.city_id
              WHERE c.slug = @city AND c.is_active = 1 AND l.is_active = 1
              ORDER BY l.name");
        command.Parameters.AddWithValue("city", citySlug);
        await using var reader = await command.ExecuteReaderAsync(ct);
        var localities = new List<LocalityDto>();
        while (await reader.ReadAsync(ct))
        {
            localities.Add(new LocalityDto(reader.GetString(0), reader.GetString(1), reader.GetDouble(2), reader.GetDouble(3)));
        }
        return localities.Count == 0 ? Results.NotFound() : Results.Ok(localities);
    }

    /// <summary>
    /// Partial, case-insensitive locality lookup for the location autocomplete on the websites.
    ///
    /// The ranking is deliberate: names beginning with what was typed come first ("gachi" ->
    /// Gachibowli), then names containing it anywhere ("colony" -> KPHB Colony), then trigram
    /// similarity so a misspelling still lands ("patan" -> Patancheru).
    ///
    /// The similarity comes from stored trigrams (decision D42, migration S0008),
/// using the threshold of 0.3 retained from the previous PostgreSQL implementation.
/// This preserves the previously verified behaviour for locality suggestions.
    /// </summary>
    private static async Task<IResult> SearchLocalities(
        string? q,
        string? city,
        int? limit,
        SqlDatabase db,
        CancellationToken ct)
    {
        var query = LocalitySearchQuery.TryCreate(q, city, limit, out var error);
        if (query is null)
        {
            return Results.Problem(error, statusCode: StatusCodes.Status400BadRequest);
        }

        await using var command = db.CreateCommand(
            @"SELECT TOP (@max) l.slug, l.name, c.name, c.state
              FROM dbo.localities l
              JOIN dbo.cities c ON c.id = l.city_id
              CROSS APPLY dbo.hl_similarity('locality', l.id, @text) sim
              WHERE l.is_active = 1 AND c.is_active = 1
                AND (@city IS NULL OR c.slug = @city)
                AND (l.name LIKE @contains ESCAPE '\' OR sim.similarity >= 0.3)
ORDER BY CASE WHEN l.name LIKE @prefix ESCAPE '\' THEN 0
              WHEN l.name LIKE @contains ESCAPE '\' THEN 1
              ELSE 2 END,
                       sim.similarity DESC,
                       l.name");
        command.Parameters.Add(new SqlParameter("city", SqlDbType.NVarChar) { Value = (object?)query.CitySlug ?? DBNull.Value });
        command.Parameters.AddWithValue("text", query.Text);
        command.Parameters.AddWithValue("prefix", query.PrefixPattern);
        command.Parameters.AddWithValue("contains", query.ContainsPattern);
        command.Parameters.AddWithValue("max", query.Limit);

        await using var reader = await command.ExecuteReaderAsync(ct);
        var suggestions = new List<LocalitySuggestionDto>();
        while (await reader.ReadAsync(ct))
        {
            suggestions.Add(new LocalitySuggestionDto(
                reader.GetString(0),
                reader.GetString(1),
                reader.GetString(2),
                reader.GetString(3)));
        }

        // An empty list rather than 404: "nothing matched what you typed" is a normal answer here.
        return Results.Ok(suggestions);
    }

    /// <summary>
    /// Resolves coordinates to the closest locality we know about, using the existing
    /// localities_center_gix index (&lt;-&gt; is the indexed nearest-neighbour operator).
    ///
    /// This stands in for a paid reverse geocoder: decision D14's maps provider is still open, and
    /// for the localities we hold this needs no provider and no key. The distance comes back so the
    /// caller can warn the visitor when the nearest known area is far from where they are.
    /// </summary>
    private static async Task<IResult> GetNearestLocality(
        double? lat,
        double? lng,
        SqlDatabase db,
        CancellationToken ct)
    {
        var query = NearestLocalityQuery.TryCreate(lat, lng, out var error);
        if (query is null)
        {
            return Results.Problem(error, statusCode: StatusCodes.Status400BadRequest);
        }

        await using var command = db.CreateCommand(
            /* STDistance is SQL Server's ST_Distance and answers in metres on a geography, exactly
               as PostGIS did. The nearest row is TOP (1) by that distance: SQL Server has no <->
               operator, and with a spatial index an ORDER BY on STDistance is the same plan. */
            @"SELECT TOP (1) l.slug, l.name, c.name, c.state, l.center.STDistance(p.pt)
              FROM (SELECT geography::Point(@lat, @lng, 4326) AS pt) p
              JOIN dbo.localities l ON l.is_active = 1
              JOIN dbo.cities c ON c.id = l.city_id AND c.is_active = 1
              ORDER BY l.center.STDistance(p.pt)");
        command.Parameters.AddWithValue("lat", query.Latitude);
        command.Parameters.AddWithValue("lng", query.Longitude);

        await using var reader = await command.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct))
        {
            // Only reachable if there are no active localities at all.
            return Results.NotFound();
        }

        return Results.Ok(new NearestLocalityDto(
            reader.GetString(0),
            reader.GetString(1),
            reader.GetString(2),
            reader.GetString(3),
            (int)Math.Round(reader.GetDouble(4))));
    }

    private static async Task<IResult> GetCategories(SqlDatabase db, CancellationToken ct)
    {
        await using var command = db.CreateCommand(
            /* search_terms was a text[] column; it is the category_search_terms table now, so the
               words come back as one comma-separated string and are split here. A search term with a
               comma in it would be split wrongly, which is why the seed does not use any.

               dbo. is spelled out on this one table because an empty copy of it exists in the
               production login's own schema, left behind by a repair script that said CREATE TABLE
               without a schema. The login's default schema is not dbo, and SQL Server resolves an
               unqualified name against the login's schema before dbo -- so the stray empty table
               would win here and every category would come back with no search terms, silently,
               with no error anywhere. Qualifying it is proof against that. */
            @"SELECT c.id, c.parent_id, c.slug, c.name,
                     (SELECT STRING_AGG(t.term, ',') FROM dbo.category_search_terms t WHERE t.category_id = c.id),
                     c.level
              FROM dbo.categories c
              WHERE c.is_active = 1
                AND (c.parent_id IS NULL OR EXISTS (
                        SELECT 1 FROM dbo.categories p WHERE p.id = c.parent_id AND p.is_active = 1))
              ORDER BY c.level, c.sort_order, c.name");
        await using var reader = await command.ExecuteReaderAsync(ct);

        /* Which tier a row belongs to is read from `level`, not from whether it has a parent.
           Since S0030 a category has one -- its segment -- and this decided by `parent_id IS NULL`,
           so the seven segments would have come back as the whole tree with no children and every
           category and subcategory would have vanished from the menus, the owner's picker and the
           admin forms. The ORDER BY level means a segment is always read before the categories
           under it and a category before its subcategories. */
        var segmentNames = new Dictionary<int, (string Slug, string Name)>();
        var categories = new List<CategoryDto>();
        var childrenByCategory = new Dictionary<int, List<SubCategoryDto>>();
        while (await reader.ReadAsync(ct))
        {
            var id = reader.GetInt32(0);
            var slug = reader.GetString(2);
            var name = reader.GetString(3);
            var level = reader.GetInt16(5);

            if (level == CategoryTree.SegmentLevel)
            {
                segmentNames[id] = (slug, name);
            }
            else if (level == CategoryTree.CategoryLevel)
            {
                var segment = !reader.IsDBNull(1) && segmentNames.TryGetValue(reader.GetInt32(1), out var found)
                    ? found
                    : default;
                var dto = new CategoryDto(
                    slug, name, new List<SubCategoryDto>(), segment.Slug, segment.Name);
                categories.Add(dto);
                childrenByCategory[id] = dto.Children;
            }
            else if (!reader.IsDBNull(1) && childrenByCategory.TryGetValue(reader.GetInt32(1), out var siblings))
            {
                var terms = reader.IsDBNull(4)
                    ? []
                    : reader.GetString(4).Split(',', StringSplitOptions.RemoveEmptyEntries);
                siblings.Add(new SubCategoryDto(slug, name, terms));
            }
        }
        return Results.Ok(categories);
    }

    /// <summary>
    /// The segments, each with the categories under it — the public menu's top row.
    /// </summary>
    /// <remarks>
    /// Active rows only, and a category whose segment is inactive is left out with it: hiding a
    /// segment has to hide what is under it, or the menu would offer a page that is no longer in
    /// the menu it belongs to.
    ///
    /// A segment with no categories is returned anyway. It is a real page with a real heading, and
    /// an empty one tells staff that they have made a segment and not filled it, which an omission
    /// would not.
    /// </remarks>
    private static async Task<IResult> GetSegments(SqlDatabase db, CancellationToken ct)
    {
        await using var command = db.CreateCommand(
            @"SELECT s.id, s.slug, s.name,
                     c.slug AS category_slug, c.name AS category_name,
                     (SELECT COUNT_BIG(*) FROM dbo.categories k
                      WHERE k.parent_id = c.id AND k.level = 2 AND k.is_active = 1) AS subcategory_count
              FROM dbo.categories s
              LEFT JOIN dbo.categories c
                     ON c.parent_id = s.id AND c.level = 1 AND c.is_active = 1
              WHERE s.level = 0 AND s.is_active = 1
              ORDER BY s.sort_order, s.name, c.sort_order, c.name");

        var segments = new List<SegmentDto>();
        var byId = new Dictionary<int, SegmentDto>();
        await using var reader = await command.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            var id = reader.GetInt32(0);
            if (!byId.TryGetValue(id, out var segment))
            {
                segment = new SegmentDto(reader.GetString(1), reader.GetString(2), []);
                byId[id] = segment;
                segments.Add(segment);
            }

            // The LEFT JOIN: a segment with nothing under it arrives as one row with nulls.
            if (!reader.IsDBNull(3))
            {
                segment.Categories.Add(new SegmentCategoryDto(
                    reader.GetString(3), reader.GetString(4), (int)reader.GetInt64(5)));
            }
        }

        return Results.Ok(segments);
    }

    private static async Task<IResult> GetNearby(
        double lat,
        double lng,
        string? category,
        double? radiusKm,
        int? limit,
        SqlDatabase db,
        CancellationToken ct)
    {
        if (lat is < -90 or > 90 || lng is < -180 or > 180)
        {
            return Results.Problem("lat must be between -90 and 90, and lng between -180 and 180.", statusCode: StatusCodes.Status400BadRequest);
        }

        var radiusMetres = Math.Clamp(radiusKm ?? 10, 0.1, 50) * 1000;
        var max = Math.Clamp(limit ?? 20, 1, 50);

        await using var command = db.CreateCommand(
            @"SELECT TOP (@max) li.slug, li.name, ci.slug, lo.slug, lo.name, pc.slug, pc.name,
                     li.location.STDistance(p.pt), li.address_line, li.phone_primary, li.phone_whatsapp
              FROM (SELECT geography::Point(@lat, @lng, 4326) AS pt) p
              -- ST_DWithin(a, b, r) meant within r metres, which is a plain distance comparison
              -- here. The spatial index is still used: SQL Server recognises STDistance() <= value.
              JOIN dbo.listings li ON li.status = 'active' AND li.location.STDistance(p.pt) <= @radius
              JOIN dbo.localities lo ON lo.id = li.locality_id
              JOIN dbo.cities ci ON ci.id = lo.city_id
              JOIN dbo.listing_categories lc ON lc.listing_id = li.id AND lc.is_primary = 1
              -- Inner, not left: a listing with no primary category has no page to point a
              -- card at, because its path is built from one.
              JOIN dbo.categories pc ON pc.id = lc.category_id
              WHERE (@cat IS NULL OR EXISTS (
                        SELECT 1
                        FROM dbo.listing_categories x
                        JOIN dbo.categories xc ON xc.id = x.category_id
                        LEFT JOIN dbo.categories xp ON xp.id = xc.parent_id
                        WHERE x.listing_id = li.id AND (xc.slug = @cat OR xp.slug = @cat)))
              ORDER BY li.location.STDistance(p.pt)");
        command.Parameters.AddWithValue("lat", lat);
        command.Parameters.AddWithValue("lng", lng);
        command.Parameters.AddWithValue("radius", radiusMetres);
        command.Parameters.Add(new SqlParameter("cat", SqlDbType.NVarChar) { Value = (object?)category ?? DBNull.Value });
        command.Parameters.AddWithValue("max", max);

        await using var reader = await command.ExecuteReaderAsync(ct);
        var results = new List<NearbyListingDto>();
        while (await reader.ReadAsync(ct))
        {
            var slug = reader.GetString(0);
            var citySlug = reader.GetString(2);
            var localitySlug = reader.GetString(3);
            var categorySlug = reader.GetString(5);
            results.Add(new NearbyListingDto(
                slug,
                reader.GetString(1),
                citySlug,
                localitySlug,
                reader.GetString(4),
                categorySlug,
                reader.GetString(6),
                (int)Math.Round(reader.GetDouble(7)),
                reader.IsDBNull(8) ? null : reader.GetString(8),
                reader.GetString(9),
                reader.IsDBNull(10) ? null : reader.GetString(10),
                PublicUrl.ForListing(
                    reader.GetString(2), reader.GetString(3), categorySlug, slug)!));
        }
        return Results.Ok(results);
    }

    /// <summary>
    /// One listing, addressed as /city/locality/category/slug (decision D61).
    ///
    /// The slug alone identifies it — S0015 made that unique across the whole directory — so the
    /// other three segments are verified rather than searched on. That is deliberate: a listing
    /// refiled under a different category, or moved to another area, is still found, and the
    /// caller is told the path it should be using instead of getting a 404 for a page that exists.
    /// </summary>
    private static async Task<IResult> GetListing(
        string citySlug,
        string localitySlug,
        string categorySlug,
        string slug,
        SqlDatabase db,
        IMediaStorage storage,
        CancellationToken ct)
    {
        await using var command = db.CreateCommand(
            @"SELECT li.slug, li.name, li.description, li.address_line, li.pincode, li.phone_primary, li.phone_whatsapp,
                     li.website_url, li.location.Lat, li.location.Long,
                     ci.slug, ci.name, lo.slug, lo.name, pc.slug, pc.name, li.id,
                     -- The badge comes from the entitlement view, never from li.plan_slug: that
                     -- column says what was bought, the view says what is still paid for.
                     e.is_verified,
                     /* Who to ask for (S0041), a Verified field. Gated here in the SELECT rather
                        than filtered out afterwards, so the name a lapsed listing saved is kept in
                        the row and simply stops being published -- the same bargain the link
                        labels strike (S0029) and over-allowance media strikes (D10). */
                     CASE WHEN e.is_verified = 1 THEN li.managed_by END AS managed_by,
                     -- The contact person (S0049), on every plan: no CASE, nothing to gate on.
                     li.contact_name, li.contact_phone, li.contact_role
              FROM dbo.listings li
              JOIN dbo.listing_entitlements e ON e.listing_id = li.id
              JOIN dbo.localities lo ON lo.id = li.locality_id
              JOIN dbo.cities ci ON ci.id = lo.city_id
              JOIN dbo.listing_categories lc ON lc.listing_id = li.id AND lc.is_primary = 1
              JOIN dbo.categories pc ON pc.id = lc.category_id
              WHERE li.slug = @slug AND li.status = 'active'");
        command.Parameters.AddWithValue("slug", slug);

        await using var reader = await command.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct))
        {
            return Results.NotFound();
        }

        var actualCategorySlug = reader.GetString(14);
        var listingId = reader.GetInt64(16);
        var isVerified = reader.GetBoolean(17);
        var actualCitySlug = reader.GetString(10);
        var actualLocalitySlug = reader.GetString(12);

        /* The slug found a listing; the path has to agree before it is served. Answering on the
           wrong path would give one listing several live URLs, which is the duplicate-content
           problem canonical tags exist to clean up after. 404 here, and the website turns it into
           a redirect to the right path using the Url on the DTO it gets from the correct one. */
        if (!string.Equals(actualCategorySlug, categorySlug, StringComparison.Ordinal) ||
            !string.Equals(actualCitySlug, citySlug, StringComparison.Ordinal) ||
            !string.Equals(actualLocalitySlug, localitySlug, StringComparison.Ordinal))
        {
            return Results.NotFound();
        }

        /* The six remaining reads, in one round trip, while this reader is still open: the batch
           runs on its own connection from the pool, so the two do not get in each other's way --
           the same arrangement the six separate reads used to have, minus five waits. See
           `ReadListingExtras` for what is in it and what each query's view is protecting. */
        var extras = await ReadListingExtras(db, listingId, isVerified, storage, ct);

        return Results.Ok(new ListingDetailDto(
            reader.GetString(0),
            reader.GetString(1),
            reader.IsDBNull(2) ? null : reader.GetString(2),
            reader.IsDBNull(3) ? null : reader.GetString(3),
            reader.IsDBNull(4) ? null : reader.GetString(4),
            reader.GetString(5),
            reader.IsDBNull(6) ? null : reader.GetString(6),
            reader.IsDBNull(7) ? null : reader.GetString(7),
            reader.GetDouble(8),
            reader.GetDouble(9),
            reader.GetString(10),
            reader.GetString(11),
            reader.GetString(12),
            reader.GetString(13),
            actualCategorySlug,
            reader.GetString(15),
            PublicUrl.ForListing(
                actualCitySlug, actualLocalitySlug, actualCategorySlug, reader.GetString(0))!,
            extras.Media,
            isVerified,
            extras.Links,
            extras.Week,
            extras.OpenStatus,
            extras.Faqs,
            extras.Content,
            extras.Attributes,
            reader.IsDBNull(18) ? null : reader.GetString(18),
            reader.IsDBNull(19) ? null : reader.GetString(19),
            reader.IsDBNull(20) ? null : reader.GetString(20),
            reader.IsDBNull(21) ? null : reader.GetString(21)));
    }

    /// <summary>Everything a listing page needs beyond its own row, read in one round trip.</summary>
    private sealed record ListingExtras(
        List<PublicMediaDto> Media,
        List<PublicLinkDto> Links,
        List<OpeningHoursDto> Week,
        OpenStatusDto? OpenStatus,
        List<PublicFaqDto> Faqs,
        List<PublicContentDto> Content,
        List<PublicAttributeDto> Attributes);

    /// <summary>
    /// The six per-listing reads a detail page needs, as one command with six result sets.
    ///
    /// <para>
    /// <b>Why they are together.</b> These were six separate methods, each calling
    /// <c>db.CreateCommand</c>, and each of those opens its own pooled connection and waits for its
    /// own answer — so the listing page cost seven sequential round trips: one for the listing row
    /// and six for these. Measured against the deployed QA API on 2026-12-06, warm, five samples:
    /// a request that touches no database answered in 0.095s, a single-query endpoint in 0.256s
    /// (so one round trip to the database ≈ 0.161s), and this endpoint in <b>1.199s</b> — which is
    /// 0.095 + 7 × 0.161 = 1.22s, the arithmetic of seven waits and nothing else.
    /// </para>
    /// <para>
    /// All six are keyed by the same <c>listing_id</c> and none depends on another's result, so
    /// there was never a reason to wait for one before asking the next. Batched, the page is two
    /// round trips: the listing row, then these.
    /// </para>
    /// <para>
    /// <b>What is deliberately unchanged.</b> Same six queries, same columns, same ORDER BY, same
    /// row mapping. The rules each one encodes are unchanged and are worth restating, because they
    /// are the reason these read from views rather than tables:
    /// </para>
    /// <list type="bullet">
    ///   <item><c>listing_visible_media</c> caps each kind at what the plan allows <i>now</i>
    ///   (S0012). Reading <c>listing_media</c> directly is the bug that view exists to prevent: a
    ///   lapsed listing kept showing all ten photos, because <c>is_hidden</c> was the only filter
    ///   and nothing has ever set it. Hidden, never deleted (D10).</item>
    ///   <item>Links are free and unlimited (S0029); what the paid plan buys is <i>naming</i> them.
    ///   So the gate is on the label, not the row, and the number comes from <c>ROW_NUMBER()</c>
    ///   over the display order rather than from <c>sort_order</c>, which has gaps once a link has
    ///   been deleted — a visitor must read `Link 1, Link 2, Link 3` with nothing missing.</item>
    ///   <item>FAQs and content sections come from <c>listing_visible_faqs</c> and
    ///   <c>listing_visible_content</c>, so a lapsed plan hides them without anything being deleted
    ///   and a renewal brings them straight back.</item>
    ///   <item>Offerings and amenities are <i>not</i> gated on the plan: they describe the premises
    ///   to somebody deciding whether to call. The languages list is, since S0041, so all three are
    ///   read through <c>listing_visible_attributes</c>, which applies the allowance to that one
    ///   kind and passes the other two through untouched.</item>
    /// </list>
    /// <para>
    /// The result sets are read in the order they are sent and <c>NextResultAsync</c> moves between
    /// them. Getting that order wrong would be quiet — several of these are two strings — so the
    /// count is pinned by <c>scripts/check-batched-result-sets.test.mjs</c>, which fails if a
    /// seventh SELECT is ever added without a reader for it.
    /// </para>
    /// </summary>
    private static async Task<ListingExtras> ReadListingExtras(
        SqlDatabase db, long listingId, bool isVerified, IMediaStorage storage, CancellationToken ct)
    {
        await using var command = db.CreateCommand(
            @"-- 1. media, logo first, then photos, then video, then awards, each in its display order
              SELECT kind, storage_key, width, height, label
              FROM dbo.listing_visible_media
              WHERE listing_id = @listing
              ORDER BY CASE kind WHEN 'logo' THEN 0 WHEN 'photo' THEN 1 WHEN 'video' THEN 2 ELSE 3 END, sort_order, id;

              -- 2. links, in the owner's chosen order; the label is what the plan gates
              SELECT link_type,
                     CASE WHEN @verified = 1 THEN label
                          ELSE 'Link ' + CAST(ROW_NUMBER() OVER (ORDER BY sort_order, id) AS varchar(11))
                     END AS label,
                     url
              FROM dbo.listing_links
              WHERE listing_id = @listing
              ORDER BY sort_order, id;

              -- 3. opening hours for the week
              SELECT day_of_week, opens_at, closes_at
              FROM dbo.listing_opening_hours
              WHERE listing_id = @listing
              ORDER BY day_of_week, opens_at;

              -- 4. FAQs within the plan's current allowance
              SELECT question, answer
              FROM dbo.listing_visible_faqs
              WHERE listing_id = @listing
              ORDER BY sort_order, id;

              -- 5. content sections, same rule as the FAQs
              SELECT heading, body
              FROM dbo.listing_visible_content
              WHERE listing_id = @listing
              ORDER BY sort_order, id;

              -- 6. offerings, languages and amenities, in display order. From
              --    listing_visible_attributes (S0041), not the table: offerings and amenities are
              --    free on every plan, but the languages list is part of the Verified plan now, so
              --    a lapse has to hide it the way it hides a photo -- kept, not deleted (D10).
              SELECT kind, label
              FROM dbo.listing_visible_attributes
              WHERE listing_id = @listing
              ORDER BY kind, sort_order, id;");
        command.Parameters.AddWithValue("listing", listingId);
        command.Parameters.AddWithValue("verified", isVerified);

        var media = new List<PublicMediaDto>();
        var links = new List<PublicLinkDto>();
        var week = new List<OpeningHoursDto>();
        var intervals = new List<Listings.OpeningHours.Interval>();
        var faqs = new List<PublicFaqDto>();
        var content = new List<PublicContentDto>();
        var attributes = new List<PublicAttributeDto>();

        await using var reader = await command.ExecuteReaderAsync(ct);

        // 1. media
        while (await reader.ReadAsync(ct))
        {
            media.Add(new PublicMediaDto(
                reader.GetString(0),
                storage.PublicUrl(reader.GetString(1)),
                reader.IsDBNull(2) ? null : reader.GetInt32(2),
                reader.IsDBNull(3) ? null : reader.GetInt32(3),
                reader.IsDBNull(4) ? null : reader.GetString(4)));
        }

        // 2. links
        if (!await reader.NextResultAsync(ct))
        {
            throw Missing("links");
        }
        while (await reader.ReadAsync(ct))
        {
            links.Add(new PublicLinkDto(reader.GetString(0), reader.GetString(1), reader.GetString(2)));
        }

        // 3. opening hours
        if (!await reader.NextResultAsync(ct))
        {
            throw Missing("opening hours");
        }
        while (await reader.ReadAsync(ct))
        {
            var day = reader.GetByte(0);
            var opens = TimeOnly.FromTimeSpan(reader.GetTimeSpan(1));
            var closes = TimeOnly.FromTimeSpan(reader.GetTimeSpan(2));

            week.Add(new OpeningHoursDto(
                day, Listings.OpeningHours.DayNames[day], opens.ToString("HH:mm"), closes.ToString("HH:mm")));
            intervals.Add(new Listings.OpeningHours.Interval(day, opens, closes));
        }

        // 4. FAQs
        if (!await reader.NextResultAsync(ct))
        {
            throw Missing("FAQs");
        }
        while (await reader.ReadAsync(ct))
        {
            faqs.Add(new PublicFaqDto(reader.GetString(0), reader.GetString(1)));
        }

        // 5. content sections
        if (!await reader.NextResultAsync(ct))
        {
            throw Missing("content sections");
        }
        while (await reader.ReadAsync(ct))
        {
            content.Add(new PublicContentDto(reader.GetString(0), reader.GetString(1)));
        }

        // 6. attributes
        if (!await reader.NextResultAsync(ct))
        {
            throw Missing("attributes");
        }
        while (await reader.ReadAsync(ct))
        {
            attributes.Add(new PublicAttributeDto(reader.GetString(0), reader.GetString(1)));
        }

        /* The status is worked out here rather than in the browser so every visitor gets
           Hyderabad's answer: these are wall-clock times, and a phone in another timezone would
           otherwise decide a shop was shut because of where its owner is standing.

           No hours set is not the same as closed, so no status is reported at all and the page
           simply says nothing rather than claiming the business is shut. */
        OpenStatusDto? openStatus = null;
        if (intervals.Count > 0)
        {
            var status = Listings.OpeningHours.StatusAt(intervals, DateTimeOffset.UtcNow);
            openStatus = new OpenStatusDto(
                status.IsOpenNow,
                status.ClosesAt?.ToString("HH:mm"),
                status.OpensAt?.ToString("HH:mm"),
                status.OpensDayName);
        }

        return new ListingExtras(media, links, week, openStatus, faqs, content, attributes);
    }

    /// <summary>
    /// The exception for a batch that came back short, naming the result set that was missing.
    ///
    /// A short batch is a programming error, not a data condition, and what makes it hard to find
    /// is that an absent result set raises nothing by itself. Naming the set turns "a reader
    /// returned no rows" into a sentence that points at the SQL.
    ///
    /// The <c>NextResultAsync</c> calls are written out at each step rather than wrapped in a
    /// helper that does both: `scripts/check-batched-result-sets.test.mjs` counts the advances in
    /// the method that runs the batch, and it cannot see through a helper — hiding them there made
    /// it report six result sets and no advances, which is exactly the defect it exists to catch.
    /// </summary>
    private static InvalidOperationException Missing(string what) =>
        new($"The listing detail batch returned no result set for {what}.");
}
