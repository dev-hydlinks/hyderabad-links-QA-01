namespace BusinessDirectory.Api.Listings;

/// <summary>
/// The one answer to "should a search engine index this page?", used by both halves of the site's
/// SEO surface.
///
/// <para>
/// <b>Why it is here and not on the website.</b> The sitemap is generated in two places: the
/// website renders the XML (<c>app/sitemap.ts</c>) and this API supplies its contents
/// (<see cref="Endpoints.PublicSitemapEndpoints"/>). The website's own templates decide the
/// <c>robots</c> directive. Before this existed the two decided separately — the sitemap listed
/// every active category and the page set <c>noindex</c> when its search came back empty — so the
/// sitemap advertised 139 URLs whose own pages told crawlers to stay away. A sitemap entry says
/// "this is worth your time" and a noindex tag says the opposite; a page cannot be both.
/// </para>
///
/// <para>
/// The website now reads the verdict from <c>/api/v1/public/page-eligibility</c> rather than
/// working one out, so there is one implementation and the contradiction is not expressible.
/// </para>
///
/// <para>
/// <b>Three gates, and only the first is active by default.</b> Shipping the mechanism with gates 2
/// and 3 off is deliberate: the defaults reproduce today's behaviour exactly, so this change makes
/// the decision consistent without also changing which pages are indexed. Turning the other two on
/// needs threshold values, and a threshold wants a real distribution of listings to be derived
/// from — not two or three.
/// </para>
/// </summary>
public static class IndexEligibility
{
    /// <summary>
    /// The configurable part, read from <c>Seo:Indexing</c>. The defaults are the active state of
    /// the three gates: presence on, sufficiency off, distinctness off.
    /// </summary>
    /// <param name="MinListings">
    /// <b>Gate 1, presence.</b> How many active listings a page needs before it is worth a
    /// crawler's time. 1 is today's behaviour: a page with nothing on it is a thin page.
    /// </param>
    /// <param name="MinCompleteListings">
    /// <b>Gate 2, sufficiency.</b> How many of those listings must be reasonably complete. 0 turns
    /// the gate off, which is the default.
    ///
    /// <para>
    /// Worth being honest about what this measures even once it is on: field completeness is a
    /// <i>proxy</i> for usefulness. Twelve filled-in fields of boilerplate are complete and no use
    /// to anybody. It is the best signal the database actually holds.
    /// </para>
    /// </param>
    /// <param name="MinDistinctFraction">
    /// <b>Gate 3, distinctness.</b> The share of a narrower page's listings that must not already
    /// be on its parent before the narrower page earns its own URL. 0 turns the gate off.
    ///
    /// <para>
    /// This prevents duplication and <b>nothing else</b>. Two pages can be perfectly distinct from
    /// each other and both be thin; only gate 2 speaks to thinness.
    /// </para>
    /// </param>
    public sealed record Thresholds(
        int MinListings = 1,
        int MinCompleteListings = 0,
        double MinDistinctFraction = 0)
    {
        public static readonly Thresholds Default = new();

        /// <summary>Reads the thresholds from configuration, falling back to the defaults.</summary>
        public static Thresholds From(IConfiguration configuration)
        {
            var section = configuration.GetSection("Seo:Indexing");
            return new Thresholds(
                section.GetValue("MinListings", Default.MinListings),
                section.GetValue("MinCompleteListings", Default.MinCompleteListings),
                section.GetValue("MinDistinctFraction", Default.MinDistinctFraction));
        }

        public bool SufficiencyActive => MinCompleteListings > 0;
        public bool DistinctnessActive => MinDistinctFraction > 0;
    }

    /// <summary>The kinds of page this decides for. One case each, so nothing falls through.</summary>
    public enum PageKind
    {
        /// <summary>/hyderabad — the city's own page.</summary>
        City,
        /// <summary>/hyderabad/food — a segment (categories level 0).</summary>
        Segment,
        /// <summary>/hyderabad/restaurants-and-food — a category (level 1).</summary>
        Category,
        /// <summary>/hyderabad/restaurants — a subcategory (level 2), city-wide.</summary>
        Subcategory,
        /// <summary>/hyderabad/beeramguda — a locality.</summary>
        Locality,
        /// <summary>/hyderabad/beeramguda/restaurants — a subcategory inside a locality.</summary>
        LocalityCategory,
    }

    /// <summary>
    /// What a page is measured on. All four counts come from one read; a page kind that does not
    /// use a field leaves it at zero.
    /// </summary>
    /// <param name="Listings">Active listings on the page, counting primary filing only (D69).</param>
    /// <param name="CompleteListings">How many of those clear the completeness bar.</param>
    /// <param name="Children">
    /// Active rows in the tier below — subcategories for a category, categories for a segment.
    /// A hub with nothing under it has nothing to list.
    /// </param>
    /// <param name="ParentListings">
    /// Active listings on the page one level up, for the distinctness comparison.
    /// </param>
    public sealed record Facts(
        int Listings = 0,
        int CompleteListings = 0,
        int Children = 0,
        int ParentListings = 0);

    /// <summary>
    /// Indexable, or the reason it is not. The reason is carried rather than discarded because it
    /// is what makes the decision reviewable: the admin SEO screen can say *why* a page is held
    /// back, which "noindex" on its own never explains.
    /// </summary>
    public sealed record Verdict(bool Indexable, string Reason)
    {
        public static readonly Verdict Yes = new(true, "eligible");
    }

    /// <summary>
    /// The decision. Pure: same facts, same answer, no database and no clock, which is what lets
    /// the whole table of cases be asserted in a unit test with no QA database.
    /// </summary>
    public static Verdict Decide(PageKind kind, Facts facts, Thresholds thresholds)
    {
        /* The city page is always indexable. It is the root of the directory and it lists the
           taxonomy, so it is never empty while there is a taxonomy at all -- and if there is not,
           the site has nothing to index anywhere and this is the wrong place to say so. */
        if (kind == PageKind.City)
        {
            return Verdict.Yes;
        }

        /* A hub lists the tier below it, so with nothing below it there is a heading and no page.
           Checked before the listing count because it is the more specific complaint: "no
           categories have been assigned to this segment" is actionable, "no listings" is not. */
        if (kind is PageKind.Segment or PageKind.Category && facts.Children <= 0)
        {
            return new Verdict(false, kind == PageKind.Segment
                ? "no categories are assigned to this segment"
                : "no subcategories under this category");
        }

        // ---- gate 1: presence -------------------------------------------------------------------
        if (facts.Listings < thresholds.MinListings)
        {
            return new Verdict(
                false,
                $"{facts.Listings} active listing(s), {thresholds.MinListings} needed");
        }

        // ---- gate 2: sufficiency ----------------------------------------------------------------
        if (thresholds.SufficiencyActive && facts.CompleteListings < thresholds.MinCompleteListings)
        {
            return new Verdict(
                false,
                $"{facts.CompleteListings} reasonably complete listing(s), "
                + $"{thresholds.MinCompleteListings} needed");
        }

        /* ---- gate 3: distinctness ----------------------------------------------------------------
           Only a narrowed page can duplicate a broader one, so only the locality+category page is
           asked. Dividing by the narrower count, not the parent's: the question is "how much of
           *this* page is not already on the page above it", and a locality page that happens to
           hold every business in the city is still worth its own URL if the city page is bigger. */
        if (kind == PageKind.LocalityCategory && thresholds.DistinctnessActive && facts.ParentListings > 0)
        {
            var distinct = Math.Max(0, facts.Listings - facts.ParentListings);
            var fraction = facts.Listings == 0 ? 0 : (double)distinct / facts.Listings;
            if (fraction < thresholds.MinDistinctFraction)
            {
                return new Verdict(
                    false,
                    $"{fraction:P0} of these listings are not already on the broader page, "
                    + $"{thresholds.MinDistinctFraction:P0} needed");
            }
        }

        return Verdict.Yes;
    }
}
