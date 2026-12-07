using BusinessDirectory.Api.Data;
using BusinessDirectory.Api.Listings;

namespace BusinessDirectory.UnitTests;

// Every public path in one place, so the seven handlers that each used to build their own cannot
// disagree. The case that motivated these tests: the receipt email built its own copy of the path
// and would have been the one place still emitting the old shape.
public class PublicUrlTests
{
    /// <summary>
    /// No handler builds a public path by hand any more.
    ///
    /// <para>
    /// PublicUrl's own comment warned about this: "a path built in seven places is changed in six,
    /// and the seventh sends somebody to a 404 that nothing fails on." Two handlers were still
    /// building their own when this test was written -- the customer's saved listings and the
    /// customer's own reviews -- and both emitted the pre-S0015 four-segment
    /// <c>/city/locality/category/slug</c> shape. Every link from <c>/my/saved</c> and
    /// <c>/my/profile</c> to a listing was a 404 in production, and nothing failed on it, exactly as
    /// predicted. The shape changed; six places were updated; these two were the seventh.
    /// </para>
    /// <para>
    /// Asserted by reading the source, because the defect is the *absence* of a call: a test that
    /// exercised PublicUrl could never see a handler that declined to use it.
    /// </para>
    /// </summary>
    [Fact]
    public void No_handler_builds_a_public_path_by_hand()
    {
        var root = MigrationRunner.FindDirectory(AppContext.BaseDirectory, "backend", "BusinessDirectory.Api");
        Assert.True(root is not null, "Could not locate the API project from the test assembly.");

        var offenders = new List<string>();
        foreach (var folder in new[] { "Endpoints", "Listings", "Notifications", "Payments" })
        {
            var dir = Path.Combine(root!, folder);
            if (!Directory.Exists(dir)) continue;

            foreach (var file in Directory.GetFiles(dir, "*.cs"))
            {
                if (Path.GetFileName(file) == "PublicUrl.cs") continue;   // the one place allowed to
                var source = File.ReadAllText(file);
                // An interpolated string starting with a slash is a path being assembled.
                if (source.Contains("$\"/{", StringComparison.Ordinal))
                {
                    offenders.Add(Path.GetFileName(file));
                }
            }
        }

        Assert.Empty(offenders);
    }

    [Fact]
    public void A_listing_sits_under_its_category_and_its_area_with_no_city_segment()
    {
        /* Decision D82. The business page is the one that has to rank and the only address anybody
           types or shares, and these three segments are what somebody searches: what the business
           does, where it is, which business. The city said what the area already said, in front of
           every listing URL in the directory. */
        Assert.Equal(
            "/electricians/alwal/hyd-links",
            PublicUrl.ForListing("hyderabad", "alwal", "electricians", "hyd-links"));

        Assert.DoesNotContain(
            "hyderabad",
            PublicUrl.ForListing("hyderabad", "alwal", "electricians", "hyd-links")!);
    }

    [Theory]
    [InlineData(null, "alwal", "electricians")]
    [InlineData("hyderabad", null, "electricians")]
    [InlineData("hyderabad", "alwal", null)]
    [InlineData("", "alwal", "electricians")]
    [InlineData("hyderabad", "", "electricians")]
    [InlineData("hyderabad", "alwal", "")]
    public void A_listing_missing_any_segment_has_no_page(string? city, string? locality, string? category)
    {
        /* The path is built from all three, so a listing missing any of them genuinely has nowhere
           to be. Null rather than a half-built path like "//alwal/electricians/hyd-links", which
           would 404 confusingly and, worse, would not fail anywhere near the query that forgot a
           join. In practice only the category can be missing -- locality_id is NOT NULL and every
           locality has a city -- and the other two are checked for exactly that reason. */
        Assert.Null(PublicUrl.ForListing(city, locality, category, "hyd-links"));
    }

    [Fact]
    public void Every_taxonomy_tier_sits_one_segment_under_the_city()
    {
        /* One method for all three tiers, because they are one namespace (D4) and one URL depth.
           A segment, a category and a subcategory are told apart by what their page lists, not by
           where it lives. */
        Assert.Equal("/hyderabad/food", PublicUrl.ForCityCategory("hyderabad", "food"));
        Assert.Equal(
            "/hyderabad/restaurants-and-food",
            PublicUrl.ForCityCategory("hyderabad", "restaurants-and-food"));
        Assert.Equal("/hyderabad/restaurants", PublicUrl.ForCityCategory("hyderabad", "restaurants"));
    }

    [Fact]
    public void A_locality_and_a_category_share_one_depth_under_the_city()
    {
        /* This is the collision dbo.url_slugs (S0038) exists to prevent. Both shapes are two
           segments, and nothing in the path says which is which -- so a locality slugged
           "restaurants" and the subcategory of that name cannot both exist, and the registry's
           primary key is what refuses the second one at write time rather than letting the site
           serve whichever query happened to run first. */
        Assert.Equal(
            PublicUrl.ForCityCategory("hyderabad", "beeramguda"),
            PublicUrl.ForLocality("hyderabad", "beeramguda"));
    }

    [Fact]
    public void Pages_exist_at_every_depth_the_resolver_handles()
    {
        Assert.Equal("/hyderabad", PublicUrl.ForCity("hyderabad"));
        Assert.Equal("/hyderabad/beeramguda", PublicUrl.ForLocality("hyderabad", "beeramguda"));
        Assert.Equal(
            "/hyderabad/beeramguda/restaurants",
            PublicUrl.ForLocalityCategory("hyderabad", "beeramguda", "restaurants"));
        Assert.Equal(
            "/restaurants/beeramguda/sri-krishna",
            PublicUrl.ForListing("hyderabad", "beeramguda", "restaurants", "sri-krishna"));
    }

    [Fact]
    public void A_business_address_and_a_category_in_area_page_are_the_same_depth()
    {
        /* Both are three segments, and what tells them apart is the *first* one: a city for the
           landing page, a category for the business. That is why UrlResolver tries the city before
           anything else at depth 3, as it already did at depth 1 -- the registry's two scopes (D65)
           keep a locality apart from a category, not a city apart from a category. */
        var landing = PublicUrl.ForLocalityCategory("hyderabad", "beeramguda", "restaurants");
        var business = PublicUrl.ForListing("hyderabad", "beeramguda", "restaurants", "sri-krishna")!;

        Assert.Equal(3, landing.Split('/', StringSplitOptions.RemoveEmptyEntries).Length);
        Assert.Equal(3, business.Split('/', StringSplitOptions.RemoveEmptyEntries).Length);
        Assert.StartsWith("/hyderabad/", landing);
        Assert.StartsWith("/restaurants/", business);
    }

    [Fact]
    public void The_legacy_shapes_are_still_buildable_so_the_redirect_map_can_be_proved()
    {
        /* Not dead code. The cutover redirect is deterministic -- the old path and the new one are
           both functions of the same row -- so `url-map` builds both for every active listing,
           locality and category and checks that the first 308s to the second. Deleting these would
           leave the migration asserted rather than proved. */
        Assert.Equal(
            "/food/cafes/garden-cafe",
            PublicUrl.Legacy.ForListing("food", "cafes", "garden-cafe"));
        Assert.Equal("/food/cafes", PublicUrl.Legacy.ForCategory("food", "cafes"));
        Assert.Equal("/food", PublicUrl.Legacy.ForTopCategory("food"));
        Assert.Equal("/areas/madhapur", PublicUrl.Legacy.ForArea("madhapur"));
        Assert.Equal("/areas/madhapur/cafes", PublicUrl.Legacy.ForAreaCategory("madhapur", "cafes"));

        /* The city-first business address, published between the D61 and D82 cutovers. This is the
           shape that is in the index and on printed cards, so it is the one the redirect map most
           has to cover -- and the one `UrlTombstones` has to retire alongside the new address when
           a listing is deleted. */
        Assert.Equal(
            "/hyderabad/beeramguda/restaurants/sri-krishna",
            PublicUrl.Legacy.ForCityListing("hyderabad", "beeramguda", "restaurants", "sri-krishna"));
    }

    [Fact]
    public void A_new_path_never_starts_with_the_reserved_area_segment()
    {
        /* "areas" stays reserved after the cutover for two reasons. /areas is the A-Z index of
           every locality -- a real page, not a prefix, so it must not redirect -- and
           /areas/{locality} lives on as a permanent redirect to the new shape. Either way a city
           or locality slugged "areas" would shadow one of them. */
        Assert.StartsWith($"/{PublicUrl.ReservedFirstSegment}/", PublicUrl.Legacy.ForArea("madhapur"));
        Assert.DoesNotContain(
            $"/{PublicUrl.ReservedFirstSegment}/",
            PublicUrl.ForLocality("hyderabad", "beeramguda"));
    }

    [Fact]
    public void Every_path_is_rooted()
    {
        // Relative paths would resolve against whatever page emitted them; these are site paths.
        string[] paths =
        [
            PublicUrl.ForCity("hyderabad"),
            PublicUrl.ForCityCategory("hyderabad", "restaurants"),
            PublicUrl.ForLocality("hyderabad", "beeramguda"),
            PublicUrl.ForLocalityCategory("hyderabad", "beeramguda", "restaurants"),
            PublicUrl.ForListing("hyderabad", "beeramguda", "restaurants", "sri-krishna")!,
            PublicUrl.Legacy.ForCityListing("hyderabad", "beeramguda", "restaurants", "sri-krishna")!,
            PublicUrl.Legacy.ForListing("food", "cafes", "garden-cafe")!,
            PublicUrl.Legacy.ForCategory("food", "cafes"),
            PublicUrl.Legacy.ForTopCategory("food"),
            PublicUrl.Legacy.ForArea("madhapur"),
            PublicUrl.Legacy.ForAreaCategory("madhapur", "cafes"),
        ];

        Assert.All(paths, path => Assert.StartsWith("/", path));
        Assert.All(paths, path => Assert.DoesNotContain("//", path));
    }
}
