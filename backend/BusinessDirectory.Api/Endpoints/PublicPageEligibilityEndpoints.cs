using BusinessDirectory.Api.Data;
using BusinessDirectory.Api.Listings;

namespace BusinessDirectory.Api.Endpoints;

/// <summary>
/// Whether each public page may be indexed, for the website to read.
///
/// <para>
/// <b>Why the website is told rather than deciding.</b> Indexability depends on how many active
/// listings sit beneath a page, how many of them are reasonably complete, and how much a narrowed
/// page duplicates the one above it. None of that is in any payload the website already has: the
/// sitemap DTO carries no counts, and working them out on the website would mean one search query
/// per page per render. So the decision lives beside the data, in
/// <see cref="IndexEligibility"/>, and this is the read half — the same arrangement, for the same
/// reason, as <c>page-meta</c>.
/// </para>
///
/// <para>
/// One call returns everything, because Next.js builds metadata one page at a time and a fetch per
/// page would be a request per render. The list is a few hundred rows and the website caches it.
/// </para>
///
/// <para>
/// <b>An absent page means "no opinion", not "do not index".</b> A page kind this endpoint does not
/// cover — the home page, the blog, <c>/about</c> — keeps whatever its own template decides. Only
/// the pages built out of listings and taxonomy are judged here.
/// </para>
/// </summary>
public static class PublicPageEligibilityEndpoints
{
    /// <param name="EntityType">
    /// <c>city</c>, <c>segment</c>, <c>category</c>, <c>subcategory</c>, <c>locality</c> or
    /// <c>locality_category</c>.
    /// </param>
    /// <param name="Key">
    /// The page's slug, or <c>locality/category</c> for a pair. Keyed by slug because that is all
    /// the website knows a page by; sending ids would mean exposing them or making every page fetch
    /// its own id first.
    /// </param>
    /// <param name="Reason">
    /// Why it is not indexable, in words. Carried so the answer is reviewable: "noindex" on its own
    /// never explains itself, and "no categories are assigned to this segment" tells a staff member
    /// what to do about it.
    /// </param>
    public sealed record PageEligibilityDto(
        string EntityType,
        string Key,
        string Path,
        bool Indexable,
        string Reason,
        int Listings);

    public static RouteGroupBuilder MapPublicPageEligibilityEndpoints(this RouteGroupBuilder group)
    {
        group.MapGet("/page-eligibility", GetAll);
        return group;
    }

    private static async Task<IResult> GetAll(
        SqlDatabase db, IConfiguration configuration, CancellationToken ct)
    {
        var thresholds = IndexEligibility.Thresholds.From(configuration);
        var items = new List<PageEligibilityDto>();

        foreach (var page in await PageEligibilityReader.ReadAsync(db, ct))
        {
            var verdict = IndexEligibility.Decide(page.Kind, page.Facts, thresholds);
            items.Add(new PageEligibilityDto(
                page.EntityType,
                page.Key,
                page.Path,
                verdict.Indexable,
                verdict.Reason,
                page.Facts.Listings));
        }

        return Results.Ok(items);
    }
}
