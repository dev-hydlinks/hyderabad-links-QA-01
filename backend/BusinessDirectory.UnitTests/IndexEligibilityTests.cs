using BusinessDirectory.Api.Listings;
using Microsoft.Extensions.Configuration;
using Kind = BusinessDirectory.Api.Listings.IndexEligibility.PageKind;

namespace BusinessDirectory.UnitTests;

/// <summary>
/// One indexing decision, per page kind, with the gates on and off.
///
/// <para>
/// The decision is pure -- same facts, same answer, no database and no clock -- which is what lets
/// the whole table be asserted here, where CI runs with no database at all. What this guards is the
/// defect it replaced: the sitemap listed every active category on its own authority while each
/// page set <c>noindex</c> from its own search, and the two disagreed on 139 of 167 URLs on QA.
/// </para>
/// </summary>
public class IndexEligibilityTests
{
    private static readonly IndexEligibility.Thresholds Defaults = IndexEligibility.Thresholds.Default;

    private static bool Indexable(Kind kind, IndexEligibility.Facts facts,
        IndexEligibility.Thresholds? thresholds = null) =>
        IndexEligibility.Decide(kind, facts, thresholds ?? Defaults).Indexable;

    private static IndexEligibility.Verdict Decide(Kind kind, IndexEligibility.Facts facts,
        IndexEligibility.Thresholds? thresholds = null) =>
        IndexEligibility.Decide(kind, facts, thresholds ?? Defaults);

    // ---- the defaults are today's behaviour ------------------------------------------------------
    [Fact]
    public void Only_the_presence_gate_is_active_by_default()
    {
        /* Stated as a test rather than only in a comment, because it is the claim the whole release
           rests on: shipping the mechanism must not also change which pages are indexed. */
        Assert.Equal(1, Defaults.MinListings);
        Assert.False(Defaults.SufficiencyActive);
        Assert.False(Defaults.DistinctnessActive);
    }

    [Fact]
    public void The_city_page_is_always_indexable()
    {
        // It is the root of the directory and lists the taxonomy, so it is never empty while there
        // is a taxonomy at all -- and if there is not, the site has nothing to index anywhere.
        Assert.True(Indexable(Kind.City, new IndexEligibility.Facts()));
    }

    // ---- gate 1: presence --------------------------------------------------------------------------
    [Theory]
    [InlineData(Kind.Subcategory)]
    [InlineData(Kind.Locality)]
    [InlineData(Kind.LocalityCategory)]
    public void A_page_with_nothing_on_it_is_not_indexable(Kind kind)
    {
        Assert.False(Indexable(kind, new IndexEligibility.Facts(Listings: 0)));
        Assert.True(Indexable(kind, new IndexEligibility.Facts(Listings: 1)));
    }

    [Fact]
    public void The_presence_threshold_is_configurable()
    {
        var stricter = new IndexEligibility.Thresholds(MinListings: 5);
        Assert.False(Indexable(Kind.Subcategory, new IndexEligibility.Facts(Listings: 4), stricter));
        Assert.True(Indexable(Kind.Subcategory, new IndexEligibility.Facts(Listings: 5), stricter));
    }

    // ---- hubs list the tier below them ------------------------------------------------------------
    [Fact]
    public void A_segment_with_no_categories_assigned_is_not_indexable()
    {
        /* This is QA's actual state: all seven segments have zero assigned categories, because
           S0030's assignment UPDATE matched nothing and the migration only PRINTed about it. The
           reason is carried in words so the SEO screen can say what to do about it. */
        var verdict = Decide(Kind.Segment, new IndexEligibility.Facts(Listings: 10, Children: 0));
        Assert.False(verdict.Indexable);
        Assert.Contains("no categories are assigned", verdict.Reason);
    }

    [Fact]
    public void A_category_with_no_subcategories_is_not_indexable()
    {
        var verdict = Decide(Kind.Category, new IndexEligibility.Facts(Listings: 10, Children: 0));
        Assert.False(verdict.Indexable);
        Assert.Contains("no subcategories", verdict.Reason);
    }

    [Fact]
    public void A_hub_with_children_but_no_listings_beneath_it_is_not_indexable()
    {
        /* The deliberate tightening. Today /restaurants-and-food is indexable whenever it has
           subcategories, with no reference to listings -- which is why all 17 top categories are
           indexable on QA while only two have a listing anywhere beneath them. A hub is worth
           indexing when there are businesses under it, not merely when it has headings. */
        Assert.False(Indexable(Kind.Category, new IndexEligibility.Facts(Listings: 0, Children: 8)));
        Assert.True(Indexable(Kind.Category, new IndexEligibility.Facts(Listings: 1, Children: 8)));
    }

    [Fact]
    public void The_missing_children_complaint_comes_before_the_missing_listings_one()
    {
        // The more specific complaint is the actionable one: "assign some categories" is something
        // a staff member can do, "no listings" is not.
        var verdict = Decide(Kind.Segment, new IndexEligibility.Facts(Listings: 0, Children: 0));
        Assert.Contains("no categories are assigned", verdict.Reason);
    }

    // ---- gate 2: sufficiency ----------------------------------------------------------------------
    [Fact]
    public void Sufficiency_holds_nothing_back_while_it_is_off()
    {
        // Listings present, none of them complete: indexable, because the gate is off.
        Assert.True(Indexable(
            Kind.Subcategory, new IndexEligibility.Facts(Listings: 9, CompleteListings: 0)));
    }

    [Fact]
    public void Sufficiency_holds_a_thin_page_back_once_it_is_on()
    {
        var withGate2 = new IndexEligibility.Thresholds(MinCompleteListings: 3);
        Assert.False(Indexable(
            Kind.Subcategory, new IndexEligibility.Facts(Listings: 9, CompleteListings: 2), withGate2));
        Assert.True(Indexable(
            Kind.Subcategory, new IndexEligibility.Facts(Listings: 9, CompleteListings: 3), withGate2));
    }

    // ---- gate 3: distinctness ---------------------------------------------------------------------
    [Fact]
    public void Distinctness_holds_nothing_back_while_it_is_off()
    {
        // Every listing on this page is also on the broader one: still indexable, gate is off.
        Assert.True(Indexable(
            Kind.LocalityCategory, new IndexEligibility.Facts(Listings: 5, ParentListings: 5)));
    }

    [Fact]
    public void Distinctness_holds_a_duplicate_page_back_once_it_is_on()
    {
        var withGate3 = new IndexEligibility.Thresholds(MinDistinctFraction: 0.3);

        // All five are already on the city-wide page: nothing of its own.
        Assert.False(Indexable(
            Kind.LocalityCategory,
            new IndexEligibility.Facts(Listings: 5, ParentListings: 5),
            withGate3));

        // Ten here, three of them city-wide: seven are its own, which is 70%.
        Assert.True(Indexable(
            Kind.LocalityCategory,
            new IndexEligibility.Facts(Listings: 10, ParentListings: 3),
            withGate3));
    }

    [Fact]
    public void Distinctness_is_only_asked_of_a_narrowed_page()
    {
        /* Only a narrower page can duplicate a broader one. A city-wide subcategory page has
           nothing above it to be a copy of, so the question does not arise. */
        var withGate3 = new IndexEligibility.Thresholds(MinDistinctFraction: 0.9);
        Assert.True(Indexable(
            Kind.Subcategory, new IndexEligibility.Facts(Listings: 5, ParentListings: 5), withGate3));
    }

    [Fact]
    public void Distinctness_says_nothing_about_a_page_being_worth_reading()
    {
        /* Recorded as a test because the claim is easy to overstate. Gate 3 prevents duplication
           and nothing else: two pages can be perfectly distinct from each other and both be thin.
           Only gate 2 speaks to thinness, and it is a proxy even then. */
        var withGate3 = new IndexEligibility.Thresholds(MinDistinctFraction: 0.5);
        var thinButDistinct = new IndexEligibility.Facts(
            Listings: 1, CompleteListings: 0, ParentListings: 0);
        Assert.True(Indexable(Kind.LocalityCategory, thinButDistinct, withGate3));
    }

    // ---- configuration ----------------------------------------------------------------------------
    [Fact]
    public void Thresholds_are_read_from_configuration()
    {
        var configuration = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Seo:Indexing:MinListings"] = "3",
                ["Seo:Indexing:MinCompleteListings"] = "2",
                ["Seo:Indexing:MinDistinctFraction"] = "0.25",
            })
            .Build();

        var thresholds = IndexEligibility.Thresholds.From(configuration);
        Assert.Equal(3, thresholds.MinListings);
        Assert.Equal(2, thresholds.MinCompleteListings);
        Assert.Equal(0.25, thresholds.MinDistinctFraction);
        Assert.True(thresholds.SufficiencyActive);
        Assert.True(thresholds.DistinctnessActive);
    }

    [Fact]
    public void Configuration_with_nothing_set_leaves_the_defaults_in_place()
    {
        var thresholds = IndexEligibility.Thresholds.From(
            new ConfigurationBuilder().Build());
        Assert.Equal(Defaults, thresholds);
    }

    [Fact]
    public void A_refusal_always_says_why()
    {
        /* "noindex" on its own never explains itself. Every verdict carries a reason so the
           sitemap, the robots directive and the SEO screen can all show the same one. */
        foreach (var kind in Enum.GetValues<Kind>())
        {
            var verdict = Decide(kind, new IndexEligibility.Facts());
            Assert.False(string.IsNullOrWhiteSpace(verdict.Reason));
        }
    }
}
