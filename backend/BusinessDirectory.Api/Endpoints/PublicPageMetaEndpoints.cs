using BusinessDirectory.Api.Data;
using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Endpoints;

/// <summary>
/// The staff-written page titles and descriptions, for the website to read.
///
/// `page_meta` and its admin screen already existed; until this endpoint there was nothing on the
/// public side that could see them, so an override saved in the admin panel changed nothing. This
/// is the read half.
///
/// <b>An override, never a requirement.</b> A page with no row keeps the metadata it works out for
/// itself, so 404 here is the normal answer and the website treats it as "use your own".
///
/// One call returns everything, because the website needs the whole map rather than one page at a
/// time: Next.js builds metadata per page, and a fetch per page would be one request per render.
/// The table holds at most a few hundred rows and the response is cached, so sending it whole is
/// cheaper than the alternative in every way that matters here.
/// </summary>
public static class PublicPageMetaEndpoints
{
    /// <param name="Key">The page slug, or the page key for a static page.</param>
    public sealed record PublicMetaDto(
        string EntityType,
        string Key,
        string? MetaTitle,
        string? MetaDescription,
        string? OgImageUrl,
        bool Noindex);

    public static RouteGroupBuilder MapPublicPageMetaEndpoints(this RouteGroupBuilder group)
    {
        group.MapGet("/page-meta", GetAll);
        return group;
    }

    private static async Task<IResult> GetAll(SqlDatabase db, CancellationToken ct)
    {
        /* Keyed by SLUG, not by id. The admin panel addresses a row by the entity's id because that
           is what it has; the website only ever knows a page by its slug, and sending ids would
           mean either exposing them in the public API or making every page fetch its own id first.
           The join does the translation once, here.

           meta_keywords is deliberately not returned. Google has ignored the keywords meta tag for
           years; it is kept in the table because staff still like filling it in, and leaving it out
           here stops the website rendering a tag that does nothing. */
        /* ---------------------------------------------------------------- one row per page
           A page may hold several live configurations (S0036), and renders one title. **This query
           is where that is decided**, and the website never learns there was a choice: it receives
           at most one row per page and so cannot emit two titles or pick differently from the
           panel.

           The order is total, which is the whole point:

               priority DESC    -- what staff set, highest wins
               updated_at DESC  -- then the most recently edited
               id DESC          -- then the newest row; id is unique, so there is never a tie

           Without the last key the result would be *stable* only while no two rows shared a
           priority and a timestamp -- and datetimeoffset(3) ties are perfectly reachable when two
           configurations are saved in the same millisecond. A query that is almost deterministic
           produces a page whose title changes for no visible reason, which is the failure this is
           written to avoid.

           is_active leads the ordering as well as filtering, so that the intent reads in one place:
           saved configurations never win. */
        await using var command = db.CreateCommand(
            @"WITH keyed AS (
                  SELECT m.entity_type,
                         COALESCE(m.page_key, li.slug, c.slug, lo.slug) AS page_key,
                         m.meta_title, m.meta_description, m.og_image_url, m.noindex,
                         ROW_NUMBER() OVER (
                             PARTITION BY m.entity_type, COALESCE(m.page_key, li.slug, c.slug, lo.slug)
                             ORDER BY m.is_active DESC, m.priority DESC, m.updated_at DESC, m.id DESC
                         ) AS rank_in_page
                  FROM dbo.page_meta m
                  LEFT JOIN dbo.listings li ON m.entity_type = 'listing' AND li.id = m.entity_id
                  LEFT JOIN dbo.categories c ON m.entity_type = 'category' AND c.id = m.entity_id
                  LEFT JOIN dbo.localities lo ON m.entity_type = 'locality' AND lo.id = m.entity_id
                  -- An override whose entity has since been deleted has nothing to key on, so it is
                  -- left out rather than returned with a null the website would have to guard against.
                  WHERE COALESCE(m.page_key, li.slug, c.slug, lo.slug) IS NOT NULL
                    -- A saved configuration is precisely the one nobody chose to publish. Filtered
                    -- here rather than ranked below it, so a page whose only rows are saved returns
                    -- nothing at all and keeps the title it works out for itself.
                    AND m.is_active = 1
              )
              SELECT entity_type, page_key, meta_title, meta_description, og_image_url, noindex
              FROM keyed
              WHERE rank_in_page = 1
              ORDER BY entity_type, page_key");

        var items = new List<PublicMetaDto>();
        await using var reader = await command.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            items.Add(new PublicMetaDto(
                reader.GetString(0),
                reader.GetString(1),
                reader.IsDBNull(2) ? null : reader.GetString(2),
                reader.IsDBNull(3) ? null : reader.GetString(3),
                reader.IsDBNull(4) ? null : reader.GetString(4),
                reader.GetBoolean(5)));
        }

        return Results.Ok(items);
    }
}
