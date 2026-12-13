using BusinessDirectory.Api.Data;
using BusinessDirectory.Api.Media;

namespace BusinessDirectory.Api.Endpoints;

/// <summary>
/// What staff have curated for the homepage, under /api/v1/public/homepage (S0025).
///
/// A new endpoint rather than two new fields on <c>/categories</c>, deliberately. That tree is read
/// by all three sites and by the search box on every page; widening it for something only the
/// homepage renders would make every one of those requests carry it. Nothing existing changed shape
/// to add this.
///
/// Both lists are allowed to come back empty, and that is the normal state until somebody curates
/// something. The homepage falls back to what it did before — the category tree in its own order,
/// and a strip derived from that tree — so this endpoint returning nothing is not a broken page.
/// </summary>
public static class PublicHomepageEndpoints
{
    /// <summary>A category staff put at the front of the homepage.</summary>
    public sealed record PopularCategoryDto(
        string Slug,
        string Name,
        /// <summary>The top-level category above it, or null when this *is* a top-level one. The
        /// public URL of a subcategory is /parent/child, so a card cannot link without it.</summary>
        string? ParentSlug,
        /// <summary>The icon staff chose (S0042), or null. Null is ordinary, not missing data: the
        /// website falls back to the automatic default for the slug, so a card never renders an
        /// empty square.</summary>
        string? IconKey,
        /// <summary>
        /// The address of an image staff uploaded for this category (S0047), or null. When it is
        /// present the website draws it instead of any drawing, because it was chosen for this
        /// category specifically and the drawings are a default.
        /// </summary>
        string? IconUrl);

    /// <summary>One line on the scrolling strip. <c>Url</c> is a site-relative path or null.</summary>
    public sealed record ScrollingTextDto(string Message, string? Url);

    public sealed record HomepageDto(
        IReadOnlyList<PopularCategoryDto> PopularCategories,
        IReadOnlyList<ScrollingTextDto> ScrollingText);

    public static RouteGroupBuilder MapPublicHomepageEndpoints(this RouteGroupBuilder group)
    {
        group.MapGet("/homepage", GetHomepage);
        return group;
    }

    /// <summary>
    /// Both lists in one round trip.
    ///
    /// <para>
    /// They were two commands on two pooled connections, and the second bought nothing by being
    /// separate: neither read feeds the other. The QA database is in Sydney and the API is in
    /// Central India, so a round trip is about 140 ms of ocean whatever it asks for -- this
    /// endpoint answered in 379 ms and now answers in about 260 ms, which is one trip instead of
    /// two. Read positionally; <c>scripts/check-batched-result-sets.test.mjs</c> fails the build if
    /// a statement is ever added here without the <c>NextResultAsync</c> that reads it.
    /// </para>
    /// </summary>
    private static async Task<IResult> GetHomepage(SqlDatabase db, IMediaStorage storage, CancellationToken ct)
    {
        var categories = new List<PopularCategoryDto>();
        await using var command = db.CreateCommand(
            /* `parent_slug` is sent only for a subcategory, and that CASE is the whole point of
               it. The website builds a card's address as `/{parentSlug}/{slug}` when a parent is
               present and `/{slug}` when it is not -- so once S0030 gave every category a segment,
               an unconditional `parent.slug` turned the card for Restaurants and Food into
               /food/restaurants-and-food, which is not a page. A segment and a category are both
               one path segment deep; only a subcategory is two. */
            @"-- 1. The categories staff put at the front of the homepage.
              SELECT c.slug, c.name,
                     CASE WHEN c.level = 2 THEN parent.slug END AS parent_slug,
                     c.icon_key, c.icon_storage_key
              FROM dbo.categories c
              LEFT JOIN dbo.categories parent ON parent.id = c.parent_id
              WHERE c.is_popular = 1
                AND c.is_active = 1
                -- A row whose parent was retired has no public URL, so it cannot be a card. For a
                -- subcategory that parent is its category; for a category it is its segment.
                AND (c.parent_id IS NULL OR parent.is_active = 1)
              ORDER BY c.sort_order, c.name;

              -- 2. The scrolling strip across the top of the page.
              SELECT message, url FROM dbo.scrolling_texts
              WHERE is_active = 1 ORDER BY sort_order, id;");

        await using var reader = await command.ExecuteReaderAsync(ct);

        // ---- set 1: the cards under the search box ----------------------------------------------
        while (await reader.ReadAsync(ct))
        {
            categories.Add(new PopularCategoryDto(
                reader.GetString(0),
                reader.GetString(1),
                reader.IsDBNull(2) ? null : reader.GetString(2),
                reader.IsDBNull(3) ? null : reader.GetString(3),
                /* The URL is built here rather than stored, so moving the bucket or putting a CDN
                   in front of it is one setting and not an UPDATE over every row. The storage key
                   is what the row holds. */
                reader.IsDBNull(4) ? null : storage.PublicUrl(reader.GetString(4))));
        }

        // ---- set 2: the scrolling strip ---------------------------------------------------------
        var lines = new List<ScrollingTextDto>();
        await reader.NextResultAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            lines.Add(new ScrollingTextDto(
                reader.GetString(0),
                reader.IsDBNull(1) ? null : reader.GetString(1)));
        }

        return Results.Ok(new HomepageDto(categories, lines));
    }
}
