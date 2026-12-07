import type { MetadataRoute } from "next";
import { getBlogPageForSitemap, getHighlights, getSitemap } from "@/lib/api";
import { DEFAULT_CITY } from "@/lib/brand";
import { absoluteUrl } from "@/lib/format";
import { unstable_rethrow } from "next/navigation";

/**
 * The XML sitemap, built from the database through the API.
 *
 * Only live listings are in it: the API filters on `status = 'active'`, so a draft, a listing
 * waiting for review, a rejected one and a suspended one are all absent, as they must be — a
 * sitemap entry for a page that answers 404 is worse than no entry at all.
 *
 * <b>Every other page arrives already filtered</b>, decided by `IndexEligibility` in the API — the
 * same decision each page's own `robots` directive is read from. This route does no filtering of
 * its own, and that is the point: when it did, the two disagreed. The API listed every active
 * category with no condition on anything existing beneath it, each page set `noindex` when its own
 * search came back empty, and 139 of the 167 URLs in the QA sitemap pointed at a page telling
 * crawlers to stay away. A sitemap entry says "this is worth your time"; a `noindex` tag says the
 * opposite. One decision, in one place, is the only way the two cannot drift.
 *
 * Revalidated every five minutes rather than hourly, and the fetch underneath it carries a cache
 * tag. The two used to be an hour each and independent, so they stacked: for up to two hours after
 * a listing was approved the sitemap did not know, and nothing a staff member could press would
 * shorten it.
 *
 * <b>`revalidate` only applies if every read in this file is cacheable, and for a while one was
 * not.</b> The blog's URLs were collected through `getBlogPage`, which reads `no-store` — correct
 * for the blog's own pages, where a withdrawn post must stop being served immediately, and fatal
 * here: a single uncached fetch opts the whole route out of the full-route cache. The declared
 * window therefore did nothing. The deployed sitemap answered
 * `cache-control: public, max-age=0, must-revalidate` with `x-vercel-cache: MISS` every time and
 * was recomputed per caller, which cold was 27 to 34 seconds — long past the point a crawler waits,
 * so the file that tells search engines what to read was in practice never read. It now goes
 * through `getBlogPageForSitemap`, which is the same request with this route's own freshness and
 * cache tag.
 *
 * Nothing is served stale as a result. The five-minute window is a ceiling, not a wait: every read
 * here carries `SITEMAP_TAG`, and the staff site calls the website's `/api/revalidate` when a
 * listing is published, archived, deleted or renamed, which drops the entry at once. The window
 * only bounds a change nothing announced.
 */
export const revalidate = 300;

/**
 * How many pages of the blog index to walk.
 *
 * The blog has no sitemap endpoint of its own, so its posts are collected by paging the public
 * index — which is the "where supported by the existing architecture" part. The cap is here so a
 * blog that grows unexpectedly, or a `totalPages` that comes back wrong, cannot turn one sitemap
 * render into an unbounded number of requests. At 20 posts a page that is 1,000 posts.
 */
const MAX_BLOG_PAGES = 50;

/**
 * Every published post's URL.
 *
 * Returns what it managed to collect rather than throwing: a sitemap missing its blog posts is
 * worth more than no sitemap at all, and the posts are also linked from `/blog`, which is in the
 * sitemap either way, so a crawler still reaches them.
 */
async function blogUrls(): Promise<MetadataRoute.Sitemap> {
  const urls: MetadataRoute.Sitemap = [];
  try {
    for (let page = 1; page <= MAX_BLOG_PAGES; page += 1) {
      const result = await getBlogPageForSitemap(page);
      if (!result) break;

      for (const post of result.items) {
        urls.push({
          url: absoluteUrl(`/blog/${post.slug}`),
          lastModified: post.publishedAt ? new Date(post.publishedAt) : undefined,
          changeFrequency: "yearly",
          priority: 0.5,
        });
      }

      if (page >= result.totalPages) break;
    }
  } catch (error) {
    /* Next's own control-flow errors must go back up, and this catch was swallowing one.
       `getBlogPage` read with `revalidate: 0`, which during static generation throws
       `DynamicServerError` -- not a failure, but Next's way of saying "this route has to be
       dynamic". Catching it logged `Could not list blog posts for the sitemap` on every build,
       which was simply untrue: the served sitemap did contain the posts, because the route then
       rendered per request. A log line reporting a problem that is not happening is worse than no
       log line, because the next real blog failure looks identical.

       That read is now `getBlogPageForSitemap`, which is cached, so the framework error this was
       written for should no longer arise here. `unstable_rethrow` stays: it is Next's documented
       way to let any framework error through, it costs nothing, and removing it would reintroduce
       the same class of bug the moment another read in this file changed its freshness. A genuine
       API failure below still leaves the sitemap standing. */
    unstable_rethrow(error);
    console.error("Could not list blog posts for the sitemap; continuing without them", error);
  }
  return urls;
}

/**
 * Every curated shelf's URL.
 *
 * `/groups/<slug>` was the one indexable page type this file left out. Those pages set a
 * self-canonical, carry no `noindex`, and are linked from the homepage — so they were asking to be
 * indexed while the sitemap said nothing about them, which is the asymmetry `IndexEligibility` was
 * built to end everywhere else.
 *
 * Not gated on eligibility, and that is not an inconsistency: a group is hand-made by staff, so its
 * existence *is* the editorial decision a listing count stands in for elsewhere. It is gated on
 * having something on it, because a shelf with no businesses on it is a heading.
 *
 * Degrades to nothing rather than throwing, as `blogUrls` does: `getHighlights` already swallows
 * its own failure and answers an empty shelf list, so an outage costs these entries and leaves the
 * rest of the sitemap standing.
 */
async function groupUrls(): Promise<MetadataRoute.Sitemap> {
  const { featuredGroups } = await getHighlights(DEFAULT_CITY);
  return featuredGroups
    .filter((group) => group.listings.length > 0)
    .map((group) => ({
      url: absoluteUrl(`/groups/${group.slug}`),
      changeFrequency: "weekly" as const,
      priority: 0.5,
    }));
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  /*
   * The fixed pages are listed whatever the API says, so a sitemap is always served.
   *
   * /search is deliberately absent: its page sets robots noindex, because a filtered result page is
   * not a destination. /privacy and /terms are absent for the same reason while they hold
   * placeholder text. /areas, /categories, /listings, /trending and /verified are here — they are real browse
   * pages with content of their own, and they were missing from this list until now.
   */
  const fixed: MetadataRoute.Sitemap = [
    { url: absoluteUrl("/"), changeFrequency: "daily", priority: 1 },
    { url: absoluteUrl("/about"), changeFrequency: "yearly", priority: 0.4 },
    { url: absoluteUrl("/pricing"), changeFrequency: "monthly", priority: 0.7 },
    { url: absoluteUrl("/list-your-business"), changeFrequency: "monthly", priority: 0.7 },
    { url: absoluteUrl("/help"), changeFrequency: "monthly", priority: 0.4 },
    { url: absoluteUrl("/blog"), changeFrequency: "weekly", priority: 0.6 },
    { url: absoluteUrl("/areas"), changeFrequency: "weekly", priority: 0.6 },
    { url: absoluteUrl("/categories"), changeFrequency: "weekly", priority: 0.6 },
    { url: absoluteUrl("/listings"), changeFrequency: "daily", priority: 0.6 },
    { url: absoluteUrl("/trending"), changeFrequency: "daily", priority: 0.5 },
    { url: absoluteUrl("/verified"), changeFrequency: "daily", priority: 0.5 },
  ];

  const [data, blog, groups] = await Promise.all([getSitemap(), blogUrls(), groupUrls()]);
  if (!data) {
    /* The API is unreachable. A short sitemap of the pages we know exist beats a 500, which some
       crawlers treat as the whole sitemap being broken, and every URL in it is one that does exist
       and is indexable -- it is incomplete, never wrong.

       <b>It is logged, and that is new.</b> This branch used to be silent, which was tolerable
       while the route was recomputed per request: an incomplete answer lasted exactly one request.
       Now that the route is genuinely cached (see `revalidate` above), an incomplete answer can be
       served for up to five minutes, or baked in by a deployment whose build could not reach the
       API. Five minutes is the ceiling and it self-corrects, but nobody should have to infer from a
       crawl report that it happened. */
    console.error(
      "The sitemap could not be read from the API, so this one lists only the fixed pages. " +
        `It is incomplete and will be rebuilt within ${revalidate} seconds.`,
    );
    return [...fixed, ...blog, ...groups];
  }

  if (data.truncated) {
    /* The API hit its 50,000-URL ceiling, so this file is now incomplete and the sitemap needs
       splitting into an index. Logged rather than ignored: the old code read past this flag without
       looking at it, which would have meant silently losing pages with nothing to say so. */
    console.error(
      "The sitemap is truncated: there are more live listings than one file may hold. " +
        "It needs splitting into a sitemap index.",
    );
  }

  return [
    ...fixed,
    ...blog,
    ...groups,
    ...data.listings.map((entry) => ({
      url: absoluteUrl(entry.url),
      lastModified: entry.lastModified ? new Date(entry.lastModified) : undefined,
      changeFrequency: "weekly" as const,
      priority: 0.7,
    })),
    ...data.pages.map((entry) => ({
      url: absoluteUrl(entry.url),
      changeFrequency: "weekly" as const,
      priority: 0.6,
    })),
  ];
}
