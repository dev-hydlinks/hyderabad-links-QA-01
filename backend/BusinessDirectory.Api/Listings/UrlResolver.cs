namespace BusinessDirectory.Api.Listings;

/// <summary>
/// What a public path means: which page to render, where to send the visitor instead, or nothing.
///
/// <para>
/// <b>Why the API decides and not the website.</b> Resolution needs the live slugs <i>and</i>
/// <c>slug_history</c>, and a second implementation is exactly the defect this release is fixing
/// elsewhere: the sitemap and the robots directives each decided indexability for themselves and
/// disagreed on 139 URLs. One resolver, one answer.
/// </para>
///
/// <para>
/// <b>Why the logic is pure and the data is passed in.</b> The whole resolution table — every
/// depth, every legacy shape, every ambiguity — is asserted in unit tests, and CI runs those with
/// no database at all. A resolver that opened its own connection could not be tested there, so the
/// reference data arrives as a <see cref="Snapshot"/> (three small tables: 1 city, 103 localities,
/// 158 taxonomy slugs) and the one unbounded set, listings, arrives through
/// <see cref="IListingLookup"/>.
/// </para>
///
/// <para>
/// <b>No redirect chains.</b> A stale segment is mapped to an <i>entity</i> and the path is then
/// rebuilt from that entity's current slugs. Three renames in any order still produce one hop,
/// because nothing here follows "what did this become next".
/// </para>
///
/// <para>
/// <b>Current slugs always win.</b> Every depth tries the live tables before history, so a word
/// that is in use now can never be captured by a word that used to be in use.
/// </para>
///
/// <para>
/// <b>A city slug wins its depth (decision D82).</b> Since a business lives at
/// <c>/{category}/{area}/{business}</c> and a category-in-area page at
/// <c>/{city}/{area}/{category}</c>, depth 3 has two shapes whose first segment decides which it
/// is. The city is tried first, at depth 3 as at depth 1, so the shapes cannot be confused; the
/// registry's two scopes (<c>root</c> for cities, <c>city:&lt;id&gt;</c> for localities and
/// taxonomy, D65) do not by themselves refuse a category slugged like a city, and this ordering
/// is what decides that case rather than leaving it to whichever lookup ran first.
/// </para>
/// </summary>
public static class UrlResolver
{
    /// <summary>A slug: lower case, digits and single hyphens, not starting or ending with one.</summary>
    private static bool IsWellFormedSlug(string segment)
    {
        if (segment.Length is 0 or > 120 || segment[0] == '-' || segment[^1] == '-')
        {
            return false;
        }
        var previousWasHyphen = false;
        foreach (var ch in segment)
        {
            if (ch == '-')
            {
                if (previousWasHyphen) return false;
                previousWasHyphen = true;
                continue;
            }
            if (ch is not (>= 'a' and <= 'z') and not (>= '0' and <= '9')) return false;
            previousWasHyphen = false;
        }
        return true;
    }

    public sealed record CityRow(int Id, string Slug);

    public sealed record LocalityRow(string CitySlug, string Slug);

    /// <param name="ParentSlug">Null for a segment, which has nothing above it.</param>
    public sealed record CategoryRow(string Slug, short Level, string? ParentSlug);

    /// <param name="CurrentSlug">
    /// The slug the entity carries <i>now</i>, resolved by the query rather than by walking a
    /// chain. This is what makes one hop enough however many renames there have been.
    /// </param>
    /// <param name="CurrentCitySlug">The entity's city now, for a locality. Null otherwise.</param>
    public sealed record HistoryRow(
        string EntityType,
        string OldSlug,
        string CurrentSlug,
        string? CurrentCitySlug);

    /// <summary>
    /// The reference data resolution needs, all of it small and all of it cacheable. Only
    /// <b>active</b> rows: a retired locality or category is not a page, and a redirect to a page
    /// that then 404s is worse than the 404.
    /// </summary>
    public sealed record Snapshot(
        IReadOnlyList<CityRow> Cities,
        IReadOnlyList<LocalityRow> Localities,
        IReadOnlyList<CategoryRow> Categories,
        IReadOnlyList<HistoryRow> History);

    /// <param name="CategorySlug">The subcategory the listing is filed under, primary filing only.</param>
    public sealed record ListingTarget(
        string CitySlug, string LocalitySlug, string CategorySlug, string Slug);

    /// <summary>
    /// Listings, which are the one set too large to snapshot. Two lookups, and the second is the
    /// only acceptable proof that a retired URL belonged to this business: a <c>slug_history</c>
    /// row carrying its <c>listings.id</c>.
    /// </summary>
    public interface IListingLookup
    {
        /// <summary>An active listing with this slug now, or null.</summary>
        Task<ListingTarget?> ByCurrentSlugAsync(string slug, CancellationToken ct);

        /// <summary>
        /// The active listing that <i>used</i> to have this slug, by recorded identity, or null
        /// when no single one can be established.
        /// </summary>
        /// <remarks>Kept above <see cref="TombstoneTargetAsync"/>, which is the next thing tried.</remarks>
        Task<ListingTarget?> ByHistoricalSlugAsync(string slug, CancellationToken ct);

        /// <summary>
        /// Where a retired address should send a visitor, when nothing live claims it and no
        /// <c>slug_history</c> row names a listing that still exists. Null when there is no record
        /// of the path at all, which stays a 404.
        ///
        /// <para>
        /// <b>What this is for.</b> A listing that is <i>renamed</i> leaves a history row and its
        /// old URL redirects. A listing that is <i>deleted</i> leaves nothing: the row is gone, so
        /// there is no identity for a history row to point at, and the address a business printed
        /// on a board became a bare 404 with its accumulated ranking thrown away. A tombstone is
        /// the one thing still true about that URL — which locality and category the business was
        /// in — written at the moment of deletion, when it is still known.
        /// </para>
        ///
        /// <para>
        /// Tried <b>last</b>, and only on a path that would otherwise be 404. A live page always
        /// wins, so a tombstone can never shadow a business that exists now.
        /// </para>
        ///
        /// <para>
        /// A default implementation of null, rather than a required member, so a caller that has
        /// no tombstone table to read — the resolver's unit tests, which run without a database —
        /// is unaffected by its existence.
        /// </para>
        /// </summary>
        Task<string?> TombstoneTargetAsync(string path, CancellationToken ct) =>
            Task.FromResult<string?>(null);
    }

    public enum Outcome
    {
        /// <summary>Nothing here. The website calls notFound().</summary>
        NotFound,
        /// <summary>Somewhere else, permanently. The website calls permanentRedirect(), which is 308.</summary>
        Redirect,
        City,
        Segment,
        Category,
        Subcategory,
        Locality,
        LocalityCategory,
        Listing,
    }

    /// <param name="Target">Where to send the visitor. Set only when <c>Kind</c> is Redirect.</param>
    public sealed record Resolution(
        Outcome Kind,
        string? Target = null,
        string? CitySlug = null,
        string? LocalitySlug = null,
        string? CategorySlug = null,
        string? ListingSlug = null)
    {
        public static readonly Resolution NotFound = new(Outcome.NotFound);
        public static Resolution To(string target) => new(Outcome.Redirect, Target: target);
    }

    /// <summary>
    /// The most segments any path the resolver answers for has.
    ///
    /// <para>
    /// Still four, and no canonical page is that deep any more: a business address is three
    /// segments (D82) and the deepest landing page is <c>/{city}/{area}/{category}</c>. The fourth
    /// is kept for <c>/{city}/{area}/{category}/{business}</c>, which is the shape every business
    /// URL this directory has published and indexed still has, and which must keep redirecting
    /// rather than start 404ing.
    /// </para>
    /// </summary>
    public const int MaxDepth = 4;

    /// <summary>
    /// Resolves one path.
    ///
    /// <para>
    /// The cheap refusals come first and on purpose. A catch-all at the root turns every unmatched
    /// URL on the site into a server render, so a crawler probing for <c>/wp-login.php</c> or a
    /// scanner walking six-segment paths must cost nothing: anything too deep, or not shaped like a
    /// slug, is refused before a single lookup.
    /// </para>
    /// </summary>
    public static async Task<Resolution> ResolveAsync(
        string path, Snapshot snapshot, IListingLookup listings, CancellationToken ct)
    {
        var segments = (path ?? string.Empty).Split('/', StringSplitOptions.RemoveEmptyEntries);
        if (segments.Length is 0 or > MaxDepth)
        {
            return Resolution.NotFound;
        }

        /* <b>A capitalised address is a real address.</b> Slugs are lower case, so
           IsWellFormedSlug below refuses any upper-case letter and /Hyderabad/Alwal was a 404 --
           which is what a link from a printed board, a messaging app that title-cases, an email
           client or a partner's CMS looks like. Lower-casing it and resolving again turns that
           into the 308 it should always have been.

           Still one hop. If the lower-cased path is itself a redirect, that answer is returned
           as-is, because the resolver has already rebuilt it from current slugs; otherwise the
           target is the lower-cased path, which is a page. And it cannot recurse: the second call
           is made with a string that is already lower case. */
        var lowered = path!.ToLowerInvariant();
        if (!string.Equals(path, lowered, StringComparison.Ordinal))
        {
            var again = await ResolveAsync(lowered, snapshot, listings, ct);
            return again.Kind switch
            {
                Outcome.NotFound => Resolution.NotFound,
                Outcome.Redirect => again,
                _ => Resolution.To("/" + string.Join('/', segments).ToLowerInvariant()),
            };
        }

        foreach (var segment in segments)
        {
            // Also refuses the probes: ".env", "wp-login.php", "index.asp" all carry a dot.
            if (!IsWellFormedSlug(segment)) return Resolution.NotFound;
        }

        var resolution = segments.Length switch
        {
            1 => Depth1(segments[0], snapshot),
            2 => Depth2(segments[0], segments[1], snapshot),
            3 => await Depth3(segments[0], segments[1], segments[2], snapshot, listings, ct),
            _ => await Depth4(segments[0], segments[1], segments[2], segments[3], snapshot, listings, ct),
        };
        if (resolution.Kind != Outcome.NotFound)
        {
            return resolution;
        }

        /* Nothing live claims this path and no history row names a listing that still exists. The
           last question is whether we recorded, at the time, where a deleted listing's address
           should go. Asked here and nowhere else, so a 404 costs one indexed lookup and a page
           that exists costs none. */
        var tombstone = await listings.TombstoneTargetAsync(
            "/" + string.Join('/', segments), ct);
        return tombstone is null ? Resolution.NotFound : Resolution.To(tombstone);
    }

    // ---- depth 1: /hyderabad, /food, /beeramguda, /areas ----------------------------------------
    private static Resolution Depth1(string a, Snapshot snapshot)
    {
        if (snapshot.Cities.Any(c => c.Slug == a))
        {
            return new Resolution(Outcome.City, CitySlug: a);
        }

        /* A reserved word is unreachable in practice -- Next.js prefers a static route over a
           dynamic one at every depth, so /blog never gets here -- but answering NotFound rather
           than falling through keeps the registry's claim and the resolver's behaviour in step. */
        if (UrlSlugs.IsReserved(a))
        {
            return Resolution.NotFound;
        }

        // The legacy taxonomy page: /food, /restaurants-and-food, /restaurants -- live or retired.
        if (FindCategory(snapshot, a) is { } category && DefaultCity(snapshot) is { } taxonomyCity)
        {
            return Resolution.To(PublicUrl.ForCityCategory(taxonomyCity, category.Slug));
        }

        /* The bare locality, which is what somebody types who has dropped the prefix. A courtesy
           redirect, never a canonical URL: absent from the sitemap, and /{city}/{locality} is
           self-canonical.

           Exactly one match, or 404. Two cities may each have an area of this name, and there is
           then no correct city to pick -- so nothing is picked (decision D72). Guessing would send
           half the visitors to the wrong city's page and tell a search engine the two were the
           same place. */
        if (FindLocality(snapshot, null, a) is { } locality)
        {
            return Resolution.To(PublicUrl.ForLocality(locality.CitySlug, locality.Slug));
        }

        // A city that was renamed. Checked last, because a live locality is the commoner case and
        // a city rename will have happened once in the directory's life.
        if (History(snapshot, SlugHistory.City, a) is { } renamedCity)
        {
            return Resolution.To(PublicUrl.ForCity(renamedCity.CurrentSlug));
        }

        return Resolution.NotFound;
    }

    // ---- depth 2: /hyderabad/beeramguda, /hyderabad/food, /areas/x, /food/cafes,
    // ----          /restaurants/beeramguda ------------------------------------------------------
    private static Resolution Depth2(string a, string b, Snapshot snapshot)
    {
        // /areas/{locality} -- the old area page.
        if (a == PublicUrl.ReservedFirstSegment)
        {
            return FindLocality(snapshot, null, b) is { } oldArea
                ? Resolution.To(PublicUrl.ForLocality(oldArea.CitySlug, oldArea.Slug))
                : Resolution.NotFound;
        }

        if (snapshot.Cities.Any(c => c.Slug == a))
        {
            /* A locality and a category are both one segment under the city. Taxonomy is tried
               first, and dbo.url_slugs is what stops the two ever sharing a slug. */
            if (FindCategory(snapshot, b) is { } category)
            {
                return category.Stale
                    ? Resolution.To(PublicUrl.ForCityCategory(a, category.Slug))
                    : new Resolution(
                        category.Row.Level switch
                        {
                            CategoryTree.SegmentLevel => Outcome.Segment,
                            CategoryTree.CategoryLevel => Outcome.Category,
                            _ => Outcome.Subcategory,
                        },
                        CitySlug: a,
                        CategorySlug: category.Slug);
            }

            if (FindLocality(snapshot, a, b) is { } locality)
            {
                return locality.Stale
                    ? Resolution.To(PublicUrl.ForLocality(a, locality.Slug))
                    : new Resolution(Outcome.Locality, CitySlug: a, LocalitySlug: locality.Slug);
            }

            return Resolution.NotFound;
        }

        /* The old subcategory page: /restaurants-and-food/restaurants. The parent segment is
           dropped rather than carried over -- subcategory slugs are unique across the whole
           taxonomy (D4), so it never identified anything the child did not. */
        if (FindCategory(snapshot, a) is { } parent
            && FindCategory(snapshot, b) is { } child
            && child.Row.ParentSlug == parent.Slug
            && DefaultCity(snapshot) is { } legacyCity)
        {
            return Resolution.To(PublicUrl.ForCityCategory(legacyCity, child.Slug));
        }

        /* The courtesy pair: /beeramguda/restaurants, typed without the prefix. Only once the
           category pair above has failed, so a real category is never shadowed by an area of the
           same name. */
        if (FindLocality(snapshot, null, a) is { } area && FindCategory(snapshot, b) is { } sub)
        {
            return sub.Row.Level == CategoryTree.SubcategoryLevel
                ? Resolution.To(PublicUrl.ForLocalityCategory(area.CitySlug, area.Slug, sub.Slug))
                // A locality page is only ever narrowed by a subcategory (D70), so the broader
                // tiers go up to the city page for that tier -- never sideways.
                : Resolution.To(PublicUrl.ForCityCategory(area.CitySlug, sub.Slug));
        }

        /* The other order: /restaurants/beeramguda, which is the first two segments of a business
           address (D82). Nothing is published at that path, but it is what a crawler walking up
           from /restaurants/beeramguda/sri-krishna asks for next, and what a person editing a URL
           in the address bar arrives at. A 404 for the parent of a page that exists is the kind of
           gap that this release is otherwise closing, so it goes to the page that *is* "restaurants
           in Beeramguda" -- which is the city-first pair page, one hop, no new page and no second
           address for it. */
        if (FindCategory(snapshot, a) is { } ofCategory && FindLocality(snapshot, null, b) is { } inArea)
        {
            return ofCategory.Row.Level == CategoryTree.SubcategoryLevel
                ? Resolution.To(
                    PublicUrl.ForLocalityCategory(inArea.CitySlug, inArea.Slug, ofCategory.Slug))
                // Again D70: a broader tier has no page in an area, so it goes up, not sideways.
                : Resolution.To(PublicUrl.ForCityCategory(inArea.CitySlug, ofCategory.Slug));
        }

        return Resolution.NotFound;
    }

    // ---- depth 3: /hyderabad/beeramguda/restaurants (a page), /restaurants/beeramguda/sri-krishna
    // ----          (a page), /areas/x/y and /food/cafes/sri-krishna (redirects) -----------------
    private static async Task<Resolution> Depth3(
        string a, string b, string c, Snapshot snapshot, IListingLookup listings, CancellationToken ct)
    {
        /* /areas/{locality}/{category} -- the old area-plus-category page. Always a redirect, so
           the city is read off the locality rather than being in the path. */
        if (a == PublicUrl.ReservedFirstSegment)
        {
            if (FindLocality(snapshot, null, b) is not { } area)
            {
                return Resolution.NotFound;
            }
            if (FindCategory(snapshot, c) is not { } areaCategory)
            {
                return Resolution.NotFound;
            }
            return areaCategory.Row.Level == CategoryTree.SubcategoryLevel
                ? Resolution.To(PublicUrl.ForLocalityCategory(area.CitySlug, area.Slug, areaCategory.Slug))
                : Resolution.To(PublicUrl.ForCityCategory(area.CitySlug, areaCategory.Slug));
        }

        if (snapshot.Cities.Any(city => city.Slug == a))
        {
            if (FindLocality(snapshot, a, b) is not { } locality)
            {
                return Resolution.NotFound;
            }
            if (FindCategory(snapshot, c) is not { } category)
            {
                return Resolution.NotFound;
            }

            /* A segment or a category at depth 3 goes *up* to the city page for that tier, not
               sideways to some locality's. Depth 3 accepts subcategories only (D70), so there is no
               page here to render and only one unambiguous page above it. */
            if (category.Row.Level != CategoryTree.SubcategoryLevel)
            {
                return Resolution.To(PublicUrl.ForCityCategory(a, category.Slug));
            }

            /* Both segments are resolved to the slugs they carry *now* before the target is built,
               which is what keeps this to one hop. Resolving them one at a time and redirecting on
               the first stale one would send /hyderabad/beeramguda-old/cafes to
               /hyderabad/beeramguda/cafes -- itself a redirect, and a chain. */
            return locality.Stale || category.Stale
                ? Resolution.To(PublicUrl.ForLocalityCategory(a, locality.Slug, category.Slug))
                : new Resolution(
                    Outcome.LocalityCategory,
                    CitySlug: a,
                    LocalitySlug: locality.Slug,
                    CategorySlug: category.Slug);
        }

        if (FindCategory(snapshot, a) is not { } first)
        {
            return Resolution.NotFound;
        }

        /* The old listing path: /restaurants-and-food/restaurants/sri-krishna. Resolved through the
           listing itself rather than rebuilt from the segments, because the canonical path needs a
           locality the old one never carried.

           Tried before the canonical shape below, and it cannot be confused with it: the second
           segment is a *category* here and a locality there, and dbo.url_slugs refuses one word
           being both inside a city (D64). */
        if (FindCategory(snapshot, b) is { } child && child.Row.ParentSlug == first.Slug)
        {
            return await RedirectToListing(c, listings, ct);
        }

        /* The canonical business address: /restaurants/beeramguda/sri-krishna (D82).

           NamesLocality rather than FindLocality, because this is the one shape where an area
           shared by two cities is *not* ambiguous: the listing carries its own city, so the path
           does not have to pick one. D72 is about a path that would have to guess a city; this
           one never guesses. */
        if (NamesLocality(snapshot, b))
        {
            return await ResolveListing(a, b, c, listings, ct);
        }

        return Resolution.NotFound;
    }

    // ---- depth 4: the city-first listing path, which this directory used to publish -------------

    /// <summary>
    /// <c>/hyderabad/beeramguda/restaurants/sri-krishna</c> — every business address this site
    /// advertised before D82, and now always a redirect.
    ///
    /// <para>
    /// No page is rendered at this depth any more, so there is nothing to compare the three
    /// leading segments against and they are not read: the slug alone identifies the listing
    /// (S0015 made it unique directory-wide), and the target is rebuilt from the row. A listing
    /// that has since been refiled or moved therefore still resolves, in one hop, to the address
    /// it has now — rather than to the address the old URL described.
    /// </para>
    ///
    /// <para>
    /// The city is still required to match a real city, so a four-segment path that starts with
    /// something else costs no lookup at all.
    /// </para>
    /// </summary>
    private static async Task<Resolution> Depth4(
        string a, string b, string c, string d,
        Snapshot snapshot, IListingLookup listings, CancellationToken ct)
    {
        if (!snapshot.Cities.Any(city => city.Slug == a))
        {
            return Resolution.NotFound;
        }

        return await RedirectToListing(d, listings, ct);
    }

    /// <summary>
    /// The canonical business address: render it when the path is the one the listing carries now,
    /// redirect to that one when it is not.
    ///
    /// <para>
    /// The slug alone identifies the listing, so the two segments in front of it are
    /// <i>verified</i> rather than searched on — which is what makes a refiled or relocated
    /// business a one-hop redirect instead of a 404 for a page that plainly exists. The comparison
    /// is against the segments as typed, not against the slugs
    /// <see cref="FindCategory"/> resolved, so a retired category or area word redirects too.
    /// </para>
    ///
    /// <para>
    /// <see cref="Outcome.Listing"/> carries the city the listing is in even though the path does
    /// not: the page's breadcrumb and its own city link need it, and it comes off the row rather
    /// than out of the URL.
    /// </para>
    /// </summary>
    private static async Task<Resolution> ResolveListing(
        string categorySlug, string localitySlug, string listingSlug,
        IListingLookup listings, CancellationToken ct)
    {
        if (await listings.ByCurrentSlugAsync(listingSlug, ct) is { } listing)
        {
            if (listing.CategorySlug == categorySlug && listing.LocalitySlug == localitySlug)
            {
                return new Resolution(
                    Outcome.Listing,
                    CitySlug: listing.CitySlug,
                    LocalitySlug: listing.LocalitySlug,
                    CategorySlug: listing.CategorySlug,
                    ListingSlug: listing.Slug);
            }
            return Resolution.To(PublicUrl.ForListing(
                listing.CitySlug, listing.LocalitySlug, listing.CategorySlug, listing.Slug)!);
        }

        return await RedirectToListing(listingSlug, listings, ct);
    }

    /// <summary>
    /// A business URL whose slug is not in use now. The only acceptable answer is the listing whose
    /// <c>listings.id</c> a <c>slug_history</c> row actually records; anything else is 404.
    ///
    /// <para>
    /// <b>Never a similarity match (decision D76).</b> A matching or similar name, category or
    /// locality is not proof that two rows are the same business. Redirecting on resemblance would
    /// walk a visitor to a different company's page and tell a search engine the two URLs were one
    /// page. This is the rule that makes
    /// <c>/automotive/car-dealers/rithik-automotives</c> — a URL the QA sitemap advertised after
    /// the listing behind it had gone, with no history row to say what became of it — a 404 rather
    /// than a guess.
    /// </para>
    /// </summary>
    private static async Task<Resolution> RedirectToListing(
        string slug, IListingLookup listings, CancellationToken ct)
    {
        if (await listings.ByCurrentSlugAsync(slug, ct) is { } current)
        {
            return Resolution.To(PublicUrl.ForListing(
                current.CitySlug, current.LocalitySlug, current.CategorySlug, current.Slug)!);
        }
        if (await listings.ByHistoricalSlugAsync(slug, ct) is { } moved)
        {
            return Resolution.To(PublicUrl.ForListing(
                moved.CitySlug, moved.LocalitySlug, moved.CategorySlug, moved.Slug)!);
        }
        return Resolution.NotFound;
    }

    /// <param name="Slug">The slug the entity carries now, which may differ from the one asked for.</param>
    /// <param name="Stale">True when the word asked for is retired, so the caller must redirect.</param>
    private sealed record FoundCategory(CategoryRow Row, string Slug, bool Stale);

    /// <param name="Slug">The slug the area carries now.</param>
    /// <param name="Stale">True when the word asked for is retired.</param>
    private sealed record FoundLocality(string CitySlug, string Slug, bool Stale);

    /// <summary>
    /// A category by the word asked for, live or retired.
    ///
    /// <para>
    /// Returning the <i>current</i> slug alongside the row is what keeps redirects to one hop: a
    /// caller builds the whole target out of current slugs and redirects once, rather than
    /// redirecting on the first stale segment to a path whose other segment is stale too.
    /// </para>
    /// </summary>
    private static FoundCategory? FindCategory(Snapshot snapshot, string slug)
    {
        // Live first, always: a word in use now can never be captured by a word that used to be.
        if (snapshot.Categories.FirstOrDefault(c => c.Slug == slug) is { } live)
        {
            return new FoundCategory(live, live.Slug, Stale: false);
        }
        if (History(snapshot, SlugHistory.Category, slug) is { } retired
            && snapshot.Categories.FirstOrDefault(c => c.Slug == retired.CurrentSlug) is { } now)
        {
            return new FoundCategory(now, now.Slug, Stale: true);
        }
        return null;
    }

    /// <summary>
    /// An area by the word asked for, live or retired, optionally confined to one city.
    ///
    /// <para>
    /// With no city given this is the courtesy lookup, and it answers only when <b>exactly one</b>
    /// active area matches. Two cities may each have an area of this name, and there is then no
    /// correct city to pick -- so none is picked (decision D72). Guessing would send half the
    /// visitors to the wrong city's page and tell a search engine the two places were one.
    /// </para>
    /// </summary>
    private static FoundLocality? FindLocality(Snapshot snapshot, string? citySlug, string slug)
    {
        var live = snapshot.Localities
            .Where(l => l.Slug == slug && (citySlug is null || l.CitySlug == citySlug))
            .ToList();
        if (live.Count == 1)
        {
            return new FoundLocality(live[0].CitySlug, slug, Stale: false);
        }
        if (live.Count > 1)
        {
            return null;
        }

        if (History(snapshot, SlugHistory.Locality, slug) is { } retired
            && retired.CurrentCitySlug is { } city
            && (citySlug is null || city == citySlug)
            && snapshot.Localities.Any(l => l.CitySlug == city && l.Slug == retired.CurrentSlug))
        {
            return new FoundLocality(city, retired.CurrentSlug, Stale: true);
        }
        return null;
    }

    /// <summary>
    /// Whether this word is an area's, in any city, now or formerly.
    ///
    /// <para>
    /// A membership test and not a lookup, because the only caller is the business address, where
    /// the listing supplies its own city and locality. It exists so that
    /// <c>/restaurants/no-such-place/anything</c> costs no listing query, not to decide which area
    /// is meant — <see cref="FindLocality"/> is for that, and it answers nothing when two cities
    /// share an area name (D72), which must not make a business page a 404.
    /// </para>
    /// </summary>
    private static bool NamesLocality(Snapshot snapshot, string slug) =>
        snapshot.Localities.Any(l => l.Slug == slug)
        || snapshot.History.Any(h => h.EntityType == SlugHistory.Locality && h.OldSlug == slug);

    /// <summary>
    /// A retired slug, only when exactly one entity claims it. Two claimants means no verified
    /// identity, and no verified identity means 404 rather than a guess.
    /// </summary>
    private static HistoryRow? History(Snapshot snapshot, string entityType, string slug)
    {
        HistoryRow? found = null;
        foreach (var row in snapshot.History)
        {
            if (row.EntityType != entityType || row.OldSlug != slug) continue;
            if (found is not null) return null;
            found = row;
        }
        return found;
    }

    /// <summary>
    /// The city a legacy path belongs to. The old shapes carried no city segment, so there is
    /// nothing in the URL to read it from.
    ///
    /// <para>
    /// The lowest city id, which is not a guess: every legacy URL was minted while this directory
    /// covered one city, so a path with no city in it predates every city but the first. Null only
    /// when there are no active cities at all, in which case the site has no pages to redirect to.
    /// </para>
    /// </summary>
    private static string? DefaultCity(Snapshot snapshot) =>
        snapshot.Cities.Count == 0
            ? null
            : snapshot.Cities.OrderBy(c => c.Id).First().Slug;
}
