using BusinessDirectory.Api.Listings;

namespace BusinessDirectory.UnitTests;

/// <summary>
/// The whole resolution table: every depth, every legacy shape, every ambiguity.
///
/// <para>
/// Asserted here rather than against a database because CI runs with none, and because this is the
/// one piece of the city-first migration where being wrong is invisible: a resolver that answers
/// 404 for a page that exists, or 308 to the wrong place, produces no error anywhere. The slugs
/// used are the real ones in the QA directory -- `hyderabad`, `alwal`, `beeramguda`, `electricians`,
/// `restaurants` under `restaurants-and-food`, the segment `food` -- so a case here is a URL
/// somebody can actually type.
/// </para>
/// </summary>
public class UrlResolverTests
{
    // ---- the fixture ----------------------------------------------------------------------------
    private static UrlResolver.Snapshot Snapshot(
        IEnumerable<UrlResolver.HistoryRow>? history = null,
        IEnumerable<UrlResolver.CityRow>? cities = null,
        IEnumerable<UrlResolver.LocalityRow>? localities = null) => new(
        (cities ?? [new UrlResolver.CityRow(1, "hyderabad")]).ToList(),
        (localities ??
        [
            new UrlResolver.LocalityRow("hyderabad", "alwal"),
            new UrlResolver.LocalityRow("hyderabad", "beeramguda"),
            new UrlResolver.LocalityRow("hyderabad", "nacharam"),
        ]).ToList(),
        [
            new UrlResolver.CategoryRow("food", CategoryTree.SegmentLevel, null),
            new UrlResolver.CategoryRow("home-services", CategoryTree.CategoryLevel, "food"),
            new UrlResolver.CategoryRow("restaurants-and-food", CategoryTree.CategoryLevel, "food"),
            new UrlResolver.CategoryRow("restaurants", CategoryTree.SubcategoryLevel, "restaurants-and-food"),
            new UrlResolver.CategoryRow("electricians", CategoryTree.SubcategoryLevel, "home-services"),
        ],
        (history ?? []).ToList());

    /// <summary>
    /// The listings in QA, plus whatever history a case needs. Deliberately not a mock framework:
    /// the interface is two methods and the fake is what the test is about.
    /// </summary>
    private sealed class Listings : UrlResolver.IListingLookup
    {
        private readonly Dictionary<string, UrlResolver.ListingTarget> current = new(StringComparer.Ordinal)
        {
            ["hyd-links"] = new("hyderabad", "alwal", "electricians", "hyd-links"),
        };

        public Dictionary<string, UrlResolver.ListingTarget> Historical { get; } =
            new(StringComparer.Ordinal);

        public Task<UrlResolver.ListingTarget?> ByCurrentSlugAsync(string slug, CancellationToken ct) =>
            Task.FromResult(current.GetValueOrDefault(slug));

        public Task<UrlResolver.ListingTarget?> ByHistoricalSlugAsync(string slug, CancellationToken ct) =>
            Task.FromResult(Historical.GetValueOrDefault(slug));

        /// <summary>
        /// Where a deleted listing's address goes. Empty unless a case puts something here, which
        /// is also the state of every other caller's table until the first deletion.
        /// </summary>
        public Dictionary<string, string> Tombstones { get; } = new(StringComparer.Ordinal);

        public Task<string?> TombstoneTargetAsync(string path, CancellationToken ct) =>
            Task.FromResult(Tombstones.GetValueOrDefault(path));
    }

    private static Task<UrlResolver.Resolution> Resolve(
        string path, UrlResolver.Snapshot? snapshot = null, Listings? listings = null) =>
        UrlResolver.ResolveAsync(path, snapshot ?? Snapshot(), listings ?? new Listings(), default);

    private static async Task Redirects(string from, string to, UrlResolver.Snapshot? snapshot = null,
        Listings? listings = null)
    {
        var resolution = await Resolve(from, snapshot, listings);
        Assert.Equal(UrlResolver.Outcome.Redirect, resolution.Kind);
        Assert.Equal(to, resolution.Target);
    }

    private static async Task NotFound(string path, UrlResolver.Snapshot? snapshot = null,
        Listings? listings = null) =>
        Assert.Equal(UrlResolver.Outcome.NotFound, (await Resolve(path, snapshot, listings)).Kind);

    // ---- the canonical pages --------------------------------------------------------------------
    [Fact]
    public async Task The_city_page_renders()
    {
        var resolution = await Resolve("/hyderabad");
        Assert.Equal(UrlResolver.Outcome.City, resolution.Kind);
        Assert.Equal("hyderabad", resolution.CitySlug);
    }

    [Theory]
    [InlineData("/hyderabad/food", UrlResolver.Outcome.Segment, "food")]
    [InlineData("/hyderabad/restaurants-and-food", UrlResolver.Outcome.Category, "restaurants-and-food")]
    [InlineData("/hyderabad/restaurants", UrlResolver.Outcome.Subcategory, "restaurants")]
    public async Task Each_taxonomy_tier_renders_one_segment_under_the_city(
        string path, UrlResolver.Outcome kind, string slug)
    {
        var resolution = await Resolve(path);
        Assert.Equal(kind, resolution.Kind);
        Assert.Equal("hyderabad", resolution.CitySlug);
        Assert.Equal(slug, resolution.CategorySlug);
    }

    [Fact]
    public async Task A_locality_renders_at_the_same_depth_as_a_category()
    {
        var resolution = await Resolve("/hyderabad/beeramguda");
        Assert.Equal(UrlResolver.Outcome.Locality, resolution.Kind);
        Assert.Equal("beeramguda", resolution.LocalitySlug);
    }

    [Fact]
    public async Task A_locality_narrowed_by_a_subcategory_renders()
    {
        var resolution = await Resolve("/hyderabad/beeramguda/restaurants");
        Assert.Equal(UrlResolver.Outcome.LocalityCategory, resolution.Kind);
        Assert.Equal("beeramguda", resolution.LocalitySlug);
        Assert.Equal("restaurants", resolution.CategorySlug);
    }

    [Fact]
    public async Task A_listing_renders_on_its_own_path()
    {
        /* /{category}/{area}/{business} (D82): three segments, no city. */
        var resolution = await Resolve("/electricians/alwal/hyd-links");
        Assert.Equal(UrlResolver.Outcome.Listing, resolution.Kind);
        Assert.Equal("hyd-links", resolution.ListingSlug);
        Assert.Equal("electricians", resolution.CategorySlug);
        Assert.Equal("alwal", resolution.LocalitySlug);

        /* The city comes off the row even though the path does not carry it, because the page's
           breadcrumb and its city link need it. */
        Assert.Equal("hyderabad", resolution.CitySlug);
    }

    [Fact]
    public async Task A_business_page_is_told_apart_from_a_category_in_area_page_by_its_first_segment()
    {
        /* Both are three segments. `/hyderabad/alwal/electricians` is "electricians in Alwal" and
           `/electricians/alwal/hyd-links` is one business, and the only thing that distinguishes
           them is whether the first segment is a city. The city is tried first, at this depth as
           at depth 1. */
        Assert.Equal(
            UrlResolver.Outcome.LocalityCategory,
            (await Resolve("/hyderabad/alwal/electricians")).Kind);
        Assert.Equal(
            UrlResolver.Outcome.Listing,
            (await Resolve("/electricians/alwal/hyd-links")).Kind);
    }

    // ---- the legacy shapes ----------------------------------------------------------------------
    [Theory]
    // a segment, a category and a subcategory at the root
    [InlineData("/food", "/hyderabad/food")]
    [InlineData("/restaurants-and-food", "/hyderabad/restaurants-and-food")]
    [InlineData("/restaurants", "/hyderabad/restaurants")]
    // the old two-segment subcategory page: the parent is dropped, because D4 makes it redundant
    [InlineData("/restaurants-and-food/restaurants", "/hyderabad/restaurants")]
    [InlineData("/home-services/electricians", "/hyderabad/electricians")]
    // the old area pages
    [InlineData("/areas/beeramguda", "/hyderabad/beeramguda")]
    [InlineData("/areas/beeramguda/restaurants", "/hyderabad/beeramguda/restaurants")]
    // the courtesy forms, typed without any prefix
    [InlineData("/beeramguda", "/hyderabad/beeramguda")]
    [InlineData("/beeramguda/restaurants", "/hyderabad/beeramguda/restaurants")]
    /* A business address with its last segment taken off -- what a crawler asks for next, and
       what somebody editing the address bar arrives at. It is not a page of its own; it goes to
       the page that already means "restaurants in Beeramguda". */
    [InlineData("/restaurants/beeramguda", "/hyderabad/beeramguda/restaurants")]
    // and the broader tiers in that position still go up rather than sideways (D70)
    [InlineData("/food/beeramguda", "/hyderabad/food")]
    public async Task Every_legacy_shape_redirects_to_its_canonical_url(string from, string to) =>
        await Redirects(from, to);

    [Fact]
    public async Task The_old_listing_path_redirects_through_the_listing_itself()
    {
        /* Rebuilt from the row, not from the segments: the canonical path needs a locality that
           the pre-city path never carried. */
        await Redirects("/home-services/electricians/hyd-links", "/electricians/alwal/hyd-links");
    }

    /// <summary>
    /// The city-first business address — every listing URL this directory published and had
    /// indexed before D82 — permanently redirects to the new one.
    ///
    /// <para>
    /// The migration that matters. There is no page at that depth any more, so the three leading
    /// segments are not even read: the slug identifies the listing and the target is rebuilt from
    /// the row, which is also why a business refiled or moved since the URL was indexed still
    /// lands in the right place in one hop.
    /// </para>
    /// </summary>
    [Fact]
    public async Task The_city_first_business_address_redirects_to_the_new_one()
    {
        await Redirects("/hyderabad/alwal/electricians/hyd-links", "/electricians/alwal/hyd-links");

        // One hop: the target is a page, not another redirect.
        var second = await Resolve("/electricians/alwal/hyd-links");
        Assert.Equal(UrlResolver.Outcome.Listing, second.Kind);
    }

    [Fact]
    public async Task A_city_first_business_address_whose_listing_has_moved_still_takes_one_hop()
    {
        /* The old URL describes where the business *was*. The slug is what identifies it, so the
           answer is where it is now -- not a 308 to an address that would 308 again. */
        await Redirects(
            "/hyderabad/nacharam/restaurants/hyd-links", "/electricians/alwal/hyd-links");
    }

    [Fact]
    public async Task A_listing_asked_for_on_a_stale_path_is_sent_to_the_one_it_has_now()
    {
        // Refiled or moved: the slug alone identifies it (S0015), so the other segments are
        // verified rather than searched on, and a wrong set is a redirect rather than a 404.
        await Redirects("/restaurants/nacharam/hyd-links", "/electricians/alwal/hyd-links");
        await Redirects("/restaurants/alwal/hyd-links", "/electricians/alwal/hyd-links");
        await Redirects("/electricians/nacharam/hyd-links", "/electricians/alwal/hyd-links");
    }

    // ---- the broader tiers never redirect sideways ----------------------------------------------
    [Theory]
    [InlineData("/hyderabad/beeramguda/food", "/hyderabad/food")]
    [InlineData("/hyderabad/beeramguda/restaurants-and-food", "/hyderabad/restaurants-and-food")]
    [InlineData("/areas/beeramguda/food", "/hyderabad/food")]
    [InlineData("/beeramguda/food", "/hyderabad/food")]
    public async Task A_locality_narrowed_by_a_broader_tier_goes_up_not_sideways(string from, string to)
    {
        /* Depth 3 accepts subcategories only (D70), so there is no page here to render. The one
           unambiguous page is the city-wide page for that tier -- never some other locality's,
           which would be a destination picked out of several. */
        await Redirects(from, to);
    }

    // ---- renames ---------------------------------------------------------------------------------
    [Fact]
    public async Task A_renamed_category_keeps_its_old_url_working()
    {
        var snapshot = Snapshot(history:
            [new UrlResolver.HistoryRow(SlugHistory.Category, "cafes", "restaurants", null)]);
        await Redirects("/hyderabad/cafes", "/hyderabad/restaurants", snapshot);
        await Redirects("/cafes", "/hyderabad/restaurants", snapshot);
    }

    [Fact]
    public async Task A_renamed_locality_keeps_its_old_url_working()
    {
        var snapshot = Snapshot(history:
            [new UrlResolver.HistoryRow(SlugHistory.Locality, "beeramguda-old", "beeramguda", "hyderabad")]);
        await Redirects("/hyderabad/beeramguda-old", "/hyderabad/beeramguda", snapshot);
        await Redirects("/areas/beeramguda-old", "/hyderabad/beeramguda", snapshot);
        await Redirects("/beeramguda-old", "/hyderabad/beeramguda", snapshot);
    }

    [Fact]
    public async Task A_renamed_business_keeps_its_old_url_working()
    {
        var listings = new Listings();
        listings.Historical["sri-krishna"] = new("hyderabad", "alwal", "electricians", "hyd-links");
        await Redirects(
            "/electricians/alwal/sri-krishna",
            "/electricians/alwal/hyd-links",
            listings: listings);

        // And on the address it had before the D82 cutover, which is the one still linked to.
        await Redirects(
            "/hyderabad/alwal/electricians/sri-krishna",
            "/electricians/alwal/hyd-links",
            listings: listings);
    }

    [Fact]
    public async Task Three_renames_still_produce_one_hop()
    {
        /* The property that makes this safe at all. A stale segment is mapped to an *entity* and the
           path is rebuilt from that entity's current slugs, so there is no chain to follow however
           many times things have been renamed. */
        var snapshot = Snapshot(history:
        [
            new UrlResolver.HistoryRow(SlugHistory.Locality, "beeramguda-old", "beeramguda", "hyderabad"),
            new UrlResolver.HistoryRow(SlugHistory.Category, "cafes", "restaurants", null),
        ]);

        var resolution = await Resolve("/hyderabad/beeramguda-old/cafes", snapshot);
        Assert.Equal(UrlResolver.Outcome.Redirect, resolution.Kind);

        // One hop: the target resolves to a page, not to another redirect.
        var second = await Resolve(resolution.Target!, snapshot);
        Assert.Equal(UrlResolver.Outcome.LocalityCategory, second.Kind);
    }

    [Fact]
    public async Task A_current_slug_is_never_hijacked_by_a_historical_one()
    {
        /* `restaurants` is in use now and was also something else's old name. The live tables are
           tried first at every depth, so the page that exists wins and the history row is never
           reached. */
        var snapshot = Snapshot(history:
            [new UrlResolver.HistoryRow(SlugHistory.Category, "restaurants", "electricians", null)]);

        var resolution = await Resolve("/hyderabad/restaurants", snapshot);
        Assert.Equal(UrlResolver.Outcome.Subcategory, resolution.Kind);
        Assert.Equal("restaurants", resolution.CategorySlug);
    }

    // ---- ambiguity and identity ------------------------------------------------------------------
    [Fact]
    public async Task An_ambiguous_bare_locality_slug_is_not_resolved_to_either_city()
    {
        /* Two cities, each with an area called `kompally`. There is no correct city to pick, so
           none is picked (decision D72): guessing would send half the visitors to the wrong city
           and tell a search engine the two places were one. */
        var snapshot = Snapshot(
            cities: [new UrlResolver.CityRow(1, "hyderabad"), new UrlResolver.CityRow(2, "secunderabad")],
            localities:
            [
                new UrlResolver.LocalityRow("hyderabad", "kompally"),
                new UrlResolver.LocalityRow("secunderabad", "kompally"),
            ]);

        await NotFound("/kompally", snapshot);
        await NotFound("/kompally/restaurants", snapshot);

        // Each is still reachable on its own city's path, which is the canonical one anyway.
        Assert.Equal(
            UrlResolver.Outcome.Locality, (await Resolve("/hyderabad/kompally", snapshot)).Kind);
        Assert.Equal(
            UrlResolver.Outcome.Locality, (await Resolve("/secunderabad/kompally", snapshot)).Kind);
    }

    [Fact]
    public async Task A_business_url_with_no_verified_identity_is_a_404_not_a_guess()
    {
        /* This is the Rithik Automotives case. The QA sitemap advertised
           /automotive/car-dealers/rithik-automotives after the listing behind it had gone, and no
           slug_history row says what became of it -- because nothing wrote that table. There is
           therefore no verified identity, and D76 says the answer is 404.

           A redirect to the one listing that happens to be in the same category would walk a
           visitor to a different company and tell Google the two URLs were one page. */
        await NotFound("/electricians/alwal/rithik-automotives");
        await NotFound("/hyderabad/alwal/electricians/rithik-automotives");
        await NotFound("/home-services/electricians/rithik-automotives");
    }

    [Fact]
    public async Task A_retired_slug_claimed_by_two_entities_resolves_to_neither()
    {
        var snapshot = Snapshot(history:
        [
            new UrlResolver.HistoryRow(SlugHistory.Category, "cafes", "restaurants", null),
            new UrlResolver.HistoryRow(SlugHistory.Category, "cafes", "electricians", null),
        ]);
        // Two claimants means no verified identity, which means 404 rather than a choice.
        await NotFound("/hyderabad/cafes", snapshot);
    }

    // ---- refusals ---------------------------------------------------------------------------------
    [Theory]
    [InlineData("/no-such-thing")]
    [InlineData("/hyderabad/no-such-thing")]
    [InlineData("/hyderabad/beeramguda/no-such-thing")]
    // a real subcategory under the wrong parent
    [InlineData("/food/restaurants")]
    // a real locality where a city belongs
    [InlineData("/beeramguda/alwal/restaurants")]
    public async Task An_unknown_path_is_not_found(string path) => await NotFound(path);

    [Theory]
    [InlineData("/a/b/c/d/e")]
    [InlineData("/hyderabad/alwal/electricians/hyd-links/extra")]
    public async Task Anything_deeper_than_four_segments_is_refused_before_any_lookup(string path)
    {
        /* A catch-all at the root turns every unmatched URL into a server render, so a scanner
           walking six-segment paths must cost nothing. Refused on the shape alone. */
        await NotFound(path);
    }

    [Theory]
    [InlineData("/wp-login.php")]
    [InlineData("/.env")]
    [InlineData("/hyderabad/--double")]
    [InlineData("/hyderabad/trailing-")]
    [InlineData("/hyderabad/under_score")]
    public async Task A_segment_that_is_not_shaped_like_a_slug_is_refused(string path)
    {
        // The same rule the *_slug_format CHECK constraints enforce, so nothing that could not be
        // stored can reach a lookup. It also disposes of the probes for free.
        //
        // `/Hyderabad` used to be a case here, and it was the one case in this list that was wrong:
        // the other shapes cannot name anything, while a capital letter is just how a URL arrives
        // from print or from a messaging app. It is now a 308 --
        // A_capitalised_path_redirects_to_the_lower_case_one.
        await NotFound(path);
    }

    [Fact]
    public async Task A_reserved_word_is_refused_rather_than_falling_through()
    {
        /* Unreachable in practice -- Next.js prefers a static route over a dynamic one, so /blog
           never gets here -- but answering NotFound keeps the registry's claim and the resolver's
           behaviour in step, rather than depending on the router to be the only thing stopping it. */
        foreach (var reserved in UrlSlugs.ReservedFirstSegments)
        {
            if (reserved.Contains('.')) continue;   // not slug-shaped; refused one step earlier
            await NotFound($"/{reserved}");
        }
    }

    [Fact]
    public async Task An_empty_path_is_not_found_rather_than_the_home_page()
    {
        /* The home page is app/page.tsx and a required catch-all does not match "/". If one ever
           reached here it would be a routing mistake, and answering the city page would hide it. */
        await NotFound("/");
        await NotFound("");
    }

    // ---- the legacy city ---------------------------------------------------------------------------
    [Fact]
    public async Task A_legacy_path_with_no_city_in_it_belongs_to_the_first_city()
    {
        /* Not a guess. Every legacy URL was minted while this directory covered one city, so a path
           with no city segment predates every city but the first -- which is the lowest id. */
        var snapshot = Snapshot(
            cities: [new UrlResolver.CityRow(1, "hyderabad"), new UrlResolver.CityRow(2, "warangal")]);
        await Redirects("/restaurants", "/hyderabad/restaurants", snapshot);
        await Redirects("/restaurants-and-food/restaurants", "/hyderabad/restaurants", snapshot);
    }

    // ---- a capitalised address ------------------------------------------------------------------

    /// <summary>
    /// A path with capitals is lower-cased and redirected, rather than refused.
    ///
    /// <para>
    /// Slugs are lower case, so <c>IsWellFormedSlug</c> refuses an upper-case letter before any
    /// lookup happens and <c>/Hyderabad/Alwal</c> was a 404. That is what a link from a printed
    /// board, a messaging app that title-cases a URL, or a partner's CMS looks like — a real
    /// address, thrown away.
    /// </para>
    /// </summary>
    [Theory]
    [InlineData("/Hyderabad", "/hyderabad")]
    [InlineData("/HYDERABAD/ALWAL", "/hyderabad/alwal")]
    [InlineData("/Hyderabad/Alwal/Electricians", "/hyderabad/alwal/electricians")]
    [InlineData("/Electricians/Alwal/Hyd-Links", "/electricians/alwal/hyd-links")]
    // A capitalised *old* business address is still one hop, straight to the new shape.
    [InlineData("/Hyderabad/Alwal/Electricians/Hyd-Links", "/electricians/alwal/hyd-links")]
    public Task A_capitalised_path_redirects_to_the_lower_case_one(string from, string to) =>
        Redirects(from, to);

    /// <summary>
    /// A capitalised <i>legacy</i> address is still one hop, not two.
    ///
    /// <para>
    /// The lower-cased path is resolved rather than merely assumed to be a page, so when it is
    /// itself a redirect that answer is passed through — <c>/Home-Services/Carpenters</c> goes
    /// straight to the city-first address instead of to its own lower-cased form and then on
    /// again. A chain would halve the value of the redirect and is the thing
    /// <c>Three_renames_still_produce_one_hop</c> protects everywhere else.
    /// </para>
    /// </summary>
    [Fact]
    public Task A_capitalised_legacy_path_still_produces_one_hop() =>
        Redirects("/Restaurants-And-Food/Restaurants", "/hyderabad/restaurants");

    /// <summary>Capitals do not make a path that means nothing mean something.</summary>
    [Theory]
    [InlineData("/NoSuchPlace")]
    [InlineData("/Hyderabad/NoSuchArea")]
    [InlineData("/WP-Login.php")]
    public Task A_capitalised_path_that_resolves_to_nothing_is_still_not_found(string path) =>
        NotFound(path);

    // ---- a deleted listing's address ------------------------------------------------------------

    /// <summary>
    /// A deleted listing's URL redirects to the area-and-category page it belonged to.
    ///
    /// <para>
    /// A <i>renamed</i> listing leaves a <c>slug_history</c> row and redirects through it. A
    /// <i>deleted</i> one left nothing — there is no row for history to point at — so
    /// <c>/hyderabad/nacharam/car-repair-and-service/rithik-automotives</c>, an address this
    /// directory had published in its own sitemap, became a bare 404 the moment the listing went.
    /// The tombstone is written in the deleting transaction, from joins that are about to stop
    /// resolving.
    /// </para>
    /// </summary>
    [Fact]
    public async Task A_deleted_listings_address_redirects_to_its_category_in_its_area()
    {
        var listings = new Listings();
        listings.Tombstones["/electricians/alwal/gone-away"] = "/hyderabad/alwal/electricians";

        await Redirects(
            "/electricians/alwal/gone-away",
            "/hyderabad/alwal/electricians",
            listings: listings);
    }

    /// <summary>
    /// A deleted listing's <i>city-first</i> address redirects too, which is the one that is in
    /// the index and on printed cards.
    ///
    /// <para>
    /// <c>UrlTombstones.RecordListingDeletionAsync</c> writes a row for both of a listing's
    /// addresses for this reason. Retiring only the canonical one would have meant that every
    /// listing deleted after the D82 cutover 404ed at its indexed address — the exact gap
    /// tombstones exist to close, reintroduced by a URL change.
    /// </para>
    /// </summary>
    [Fact]
    public async Task A_deleted_listings_city_first_address_redirects_as_well()
    {
        var listings = new Listings();
        listings.Tombstones["/hyderabad/alwal/electricians/gone-away"] =
            "/hyderabad/alwal/electricians";

        await Redirects(
            "/hyderabad/alwal/electricians/gone-away",
            "/hyderabad/alwal/electricians",
            listings: listings);
    }

    /// <summary>
    /// A live page always wins. A tombstone is read only after every other lookup has failed, so it
    /// can never shadow a business that exists now — which matters because a slug freed by a
    /// deletion must not start redirecting away from whoever holds it next.
    /// </summary>
    [Fact]
    public async Task A_tombstone_never_shadows_a_listing_that_exists()
    {
        var listings = new Listings();
        listings.Tombstones["/electricians/alwal/hyd-links"] = "/hyderabad/alwal";

        var resolution = await Resolve("/electricians/alwal/hyd-links", listings: listings);

        Assert.Equal(UrlResolver.Outcome.Listing, resolution.Kind);
    }

    /// <summary>And history still wins over a tombstone: a rename is better news than a deletion.</summary>
    [Fact]
    public async Task A_recorded_rename_wins_over_a_tombstone()
    {
        var listings = new Listings();
        listings.Historical["old-name"] = new("hyderabad", "alwal", "electricians", "hyd-links");
        listings.Tombstones["/electricians/alwal/old-name"] = "/hyderabad/alwal";

        await Redirects(
            "/electricians/alwal/old-name",
            "/electricians/alwal/hyd-links",
            listings: listings);
    }

    /// <summary>A capitalised deleted address reaches its tombstone too, still in one hop.</summary>
    [Fact]
    public async Task A_capitalised_deleted_address_reaches_its_tombstone_in_one_hop()
    {
        var listings = new Listings();
        listings.Tombstones["/electricians/alwal/gone-away"] = "/hyderabad/alwal/electricians";

        await Redirects(
            "/Electricians/Alwal/Gone-Away",
            "/hyderabad/alwal/electricians",
            listings: listings);
    }
}
