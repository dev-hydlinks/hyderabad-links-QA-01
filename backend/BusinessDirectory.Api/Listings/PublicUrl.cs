namespace BusinessDirectory.Api.Listings;

/// <summary>
/// Every public path the site has, built in one place.
///
/// It was previously built by string interpolation in seven handlers, each repeating the same
/// expression. That was fine until the shape changed: a path built in seven places is changed in
/// six, and the seventh sends somebody to a 404 that nothing fails on. Receipt emails were that
/// seventh. The shape has now changed twice, which is the argument for this file rather than
/// against it — the second change was an edit to one method each.
///
/// <para>
/// <b>The shape is city-first (decision D61).</b>
/// </para>
/// <code>
///   /hyderabad                                      the city
///   /hyderabad/food                                 a segment
///   /hyderabad/restaurants-and-food                 a category
///   /hyderabad/restaurants                          a subcategory, city-wide
///   /hyderabad/beeramguda                           a locality
///   /hyderabad/beeramguda/restaurants               a subcategory in a locality
///   /hyderabad/beeramguda/restaurants/sri-krishna   one listing
/// </code>
///
/// <para>
/// A category and a locality are both one segment under the city, which is why the slug registry
/// (<c>dbo.url_slugs</c>, S0038) holds them in one scope: the database refuses the collision
/// rather than the site serving whichever query ran first.
/// </para>
///
/// <para>
/// <b>Why the parent category is not in a listing's path any more.</b> Category slugs are unique
/// across all three tiers (decision D4), so <c>restaurants</c> identifies the subcategory on its
/// own and <c>restaurants-and-food/restaurants</c> only made the URL longer. The locality took the
/// segment it freed, which is what a visitor searching "electricians in alwal" is actually asking
/// for.
/// </para>
///
/// <para>
/// <see cref="Legacy"/> holds the previous shape. It is not dead code: the resolver needs to build
/// the old path for a given row to prove the redirect map covers it (see the <c>url-map</c>
/// command), and the migration matrix in <c>docs/seo-architecture.md</c> is checked against it.
/// </para>
/// </summary>
public static class PublicUrl
{
    /// <summary>
    /// The first segment the old area pages used. Still reserved, and still refused as a category
    /// or locality slug: <c>/areas</c> is the A–Z index of every locality — a real page, not a
    /// prefix — and <c>/areas/{locality}</c> remains as a permanent redirect to the new shape.
    /// </summary>
    public const string ReservedFirstSegment = "areas";

    /// <summary>The city's own page.</summary>
    public static string ForCity(string citySlug) => $"/{citySlug}";

    /// <summary>
    /// A taxonomy page under a city: a segment, a category or a subcategory, all one segment deep.
    ///
    /// One method for all three tiers on purpose. They are one namespace (D4) and one URL depth, so
    /// a caller that had to pick between three methods could pick wrong; the tier changes what the
    /// page lists, not where it lives.
    /// </summary>
    public static string ForCityCategory(string citySlug, string categorySlug) =>
        $"/{citySlug}/{categorySlug}";

    /// <summary>A locality's page: every business in it, whatever the category.</summary>
    public static string ForLocality(string citySlug, string localitySlug) =>
        $"/{citySlug}/{localitySlug}";

    /// <summary>A locality narrowed to one subcategory — "electricians in Alwal".</summary>
    public static string ForLocalityCategory(string citySlug, string localitySlug, string categorySlug) =>
        $"/{citySlug}/{localitySlug}/{categorySlug}";

    /// <summary>
    /// A listing's page, or null when it has no primary category yet: the path is built from one,
    /// so a listing without it has no public page — which is also why the review queue shows such
    /// a listing rather than hiding it.
    ///
    /// <para>
    /// Null for a missing city or locality too. Every listing has a locality (<c>locality_id</c> is
    /// NOT NULL) and every locality has a city, so in practice only the category can be missing;
    /// the other two are checked because a query that forgot to join them would otherwise build
    /// <c>//alwal/...</c> and nothing would fail.
    /// </para>
    /// </summary>
    public static string? ForListing(
        string? citySlug,
        string? localitySlug,
        string? categorySlug,
        string listingSlug) =>
        string.IsNullOrEmpty(citySlug) || string.IsNullOrEmpty(localitySlug)
        || string.IsNullOrEmpty(categorySlug) || string.IsNullOrEmpty(listingSlug)
            ? null
            : $"/{citySlug}/{localitySlug}/{categorySlug}/{listingSlug}";

    /// <summary>
    /// The paths this site served before the city-first cutover, built from the same rows.
    ///
    /// Kept so the migration can be proved rather than asserted: for every active listing,
    /// locality and category, <c>url-map</c> builds the old path here and the new path above and
    /// checks that the first permanently redirects to the second.
    /// </summary>
    public static class Legacy
    {
        /// <summary>The old category-first listing path: <c>/food/cafes/garden-cafe</c>.</summary>
        public static string? ForListing(string? parentCategorySlug, string? categorySlug, string listingSlug) =>
            string.IsNullOrEmpty(parentCategorySlug) || string.IsNullOrEmpty(categorySlug)
                ? null
                : $"/{parentCategorySlug}/{categorySlug}/{listingSlug}";

        /// <summary>The old subcategory path: <c>/food/cafes</c>.</summary>
        public static string ForCategory(string parentCategorySlug, string categorySlug) =>
            $"/{parentCategorySlug}/{categorySlug}";

        /// <summary>The old segment or top-category path: <c>/food</c>.</summary>
        public static string ForTopCategory(string categorySlug) => $"/{categorySlug}";

        /// <summary>The old area path: <c>/areas/madhapur</c>.</summary>
        public static string ForArea(string localitySlug) => $"/{ReservedFirstSegment}/{localitySlug}";

        /// <summary>The old area-plus-category path: <c>/areas/madhapur/cafes</c>.</summary>
        public static string ForAreaCategory(string localitySlug, string categorySlug) =>
            $"/{ReservedFirstSegment}/{localitySlug}/{categorySlug}";
    }
}
