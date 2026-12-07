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
/// <b>Landing pages are city-first (D61); a business address is not (decision D82).</b>
/// </para>
/// <code>
///   /hyderabad                            the city
///   /hyderabad/food                       a segment
///   /hyderabad/restaurants-and-food       a category
///   /hyderabad/restaurants                a subcategory, city-wide
///   /hyderabad/beeramguda                 a locality
///   /hyderabad/beeramguda/restaurants     a subcategory in a locality
///   /restaurants/beeramguda/sri-krishna   one listing
/// </code>
///
/// <para>
/// <b>Why the business page carries no city segment.</b> It is the page that has to rank and the
/// only shape here that anybody types, prints or shares, and its three segments are exactly what
/// somebody searches: what the business does, where it is, which business. The city segment said
/// the same thing as the area in front of every listing URL in the directory, and it is the
/// segment that stopped the scheme reaching a second city without either rewriting every business
/// address or repeating a city word the locality already implies. Landing pages keep the city,
/// because on those pages the city is the subject.
/// </para>
///
/// <para>
/// A category and a locality are both one segment under the city, which is why the slug registry
/// (<c>dbo.url_slugs</c>, S0038) holds them in one scope: the database refuses the collision
/// rather than the site serving whichever query ran first.
/// </para>
///
/// <para>
/// <b>Why the parent category is not in a listing's path.</b> Category slugs are unique across
/// all three tiers (decision D4), so <c>restaurants</c> identifies the subcategory on its own and
/// <c>restaurants-and-food/restaurants</c> only made the URL longer. What is left is the pair a
/// visitor searching "electricians in alwal" actually asks for, in that order.
/// </para>
///
/// <para>
/// <see cref="Legacy"/> holds the previous shapes, both cutovers' worth. It is not dead code: the resolver needs to build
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
    /// A listing's page — <c>/{category}/{area}/{business}</c>, decision D82 — or null when the
    /// listing has no primary category yet: the path is built from one, so a listing without it
    /// has no public page, which is also why the review queue shows such a listing rather than
    /// hiding it.
    ///
    /// <para>
    /// <b>The city is still required and still absent from the path.</b> It is a precondition
    /// rather than a segment: a listing that cannot be placed in a city and an area is not placed
    /// at all, and a query that forgot one of those joins would otherwise mint an address from
    /// half a row. Every listing has a locality (<c>locality_id</c> is NOT NULL) and every
    /// locality has a city, so in practice only the category is ever missing; the other two are
    /// checked because that failure would be silent. Keeping the parameter is also what let the
    /// D82 cutover change the shape without touching the fifteen handlers that call this, which is
    /// the argument for the file.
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
            : $"/{categorySlug}/{localitySlug}/{listingSlug}";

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

        /// <summary>
        /// The city-first listing path, which this directory published between the D61 cutover and
        /// the D82 one: <c>/hyderabad/beeramguda/restaurants/sri-krishna</c>.
        ///
        /// <para>
        /// Every business address in the QA sitemap carried this shape before this release, so it
        /// is the one the redirect map has to cover. Built here rather than written out at the two
        /// places that need it: <c>url-map</c>, which proves the old address 308s to the new one,
        /// and <see cref="UrlTombstones"/>, which has to retire both of a deleted listing's
        /// addresses rather than only its newest.
        /// </para>
        /// </summary>
        public static string? ForCityListing(
            string? citySlug, string? localitySlug, string? categorySlug, string listingSlug) =>
            string.IsNullOrEmpty(citySlug) || string.IsNullOrEmpty(localitySlug)
            || string.IsNullOrEmpty(categorySlug) || string.IsNullOrEmpty(listingSlug)
                ? null
                : $"/{citySlug}/{localitySlug}/{categorySlug}/{listingSlug}";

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
