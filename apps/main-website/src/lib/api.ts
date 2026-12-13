import type {
  PublicPlan,
  PageMetaOverride,
  BlogPage,
  BlogPost,
  Category,
  Highlights,
  HomepageCuration,
  ListingDetail,
  Locality,
  LocalitySuggestion,
  NearestLocality,
  SearchCriteria,
  SearchResults,
  PageEligibility,
  Resolved,
  Segment,
  Sitemap,
} from "./types";

// Server-side only: the browser never calls the API directly (architecture principle 1).
// Read at runtime, so one build works in staging and production. See api-base.ts for why the
// precedence between the two variables matters.
import { API_BASE_URL } from "./api-base";
import { failureMessage, requestSignal } from "./request-timeout";
/**
 * Thrown when the API answered, but with an error status. The status is carried so a caller can tell
 * "the directory is broken" from "we could not reach the directory" -- those read identically to a
 * visitor otherwise, and the search page spent a production outage telling people the API was
 * unreachable while it was in fact answering 500s promptly.
 */
export class ApiResponseError extends Error {
  /* Declared and assigned, rather than written as constructor parameter properties. The class's
     shape is identical; what changes is that Node can read this file with type stripping alone.
     Parameter properties are the one TypeScript feature that *emits* code rather than only removing
     types, so `node --test` refuses a module containing them -- and refusing it meant no test could
     import this module and assert how it calls `fetch`, which is where the blog caching bug lived.
     See blog-freshness.test.mts. */
  readonly status: number;
  readonly path: string;

  constructor(status: number, path: string) {
    super(`API request ${path} failed with status ${status}`);
    this.name = "ApiResponseError";
    this.status = status;
    this.path = path;
  }
}

/**
 * @param tags Cache tags for this fetch, so a staff change can invalidate it by name through
 *   `revalidateTag`. Without one, a shared fetch survives `revalidatePath` on any single page:
 *   the route re-renders and reads the same still-valid cache entry. That is not hypothetical —
 *   it is exactly what made a saved SEO title take up to five minutes to appear.
 */
/**
 * The cache tags on the site-wide reads.
 *
 * Exported because `/api/revalidate` has to name the same strings, and a tag that only matches by
 * accident is a tag that stops working. `scripts/check-cache-tags.test.mjs` asserts that every tag
 * named here is one that endpoint will act on, and the other way round.
 *
 * Each of these fetches is shared across the whole site, which is why a tag is needed at all:
 * `revalidatePath` on one page re-renders it and then reads the same still-valid cache entry, so
 * the page comes back with the old answer. That is not hypothetical — it is exactly what made a
 * saved SEO title take up to five minutes to appear.
 */
export const PAGE_META_TAG = "page-meta";

/**
 * The sitemap's contents. Untagged until now, and that is the whole of defect M2a: the sitemap
 * route was revalidated hourly *and* this fetch was cached for an hour independently, so the two
 * windows stacked to about two hours, and nothing a staff member could press would shorten it. The
 * QA sitemap was advertising a listing URL that had already become a 404 and omitting two listings
 * that were live.
 */
export const SITEMAP_TAG = "sitemap";

/** The indexing verdicts, read by every page's `generateMetadata`. */
export const PAGE_ELIGIBILITY_TAG = "page-eligibility";

/** The category tree, the segments and the locality lists: everything a taxonomy edit changes. */
export const TAXONOMY_TAG = "taxonomy";

/**
 * What staff curate onto the homepage: the popular-categories row with its icons, the scrolling
 * strip, and the featured, trending and named shelves.
 *
 * One tag for both reads, because one set of screens changes them -- Popular Categories, Scrolling
 * Text, Featured and the shelf editor -- and every call to `/api/revalidate` expires every tag in
 * this list anyway, so splitting them would buy no precision.
 *
 * Both reads were cached for 300 seconds and carried no tag at all, which is the same defect the
 * sitemap had: the staff screens do call `revalidatePublicPages(["/"])` on save, and that re-renders
 * the homepage, but the re-render then reads the same still-valid shared fetch and renders the old
 * answer. So uploading a category icon or reordering a shelf looked like it had not worked for up
 * to five minutes, with nothing a staff member could press to hurry it.
 */
export const HOMEPAGE_TAG = "homepage";

/** Every tag this website will act on, for the revalidation endpoint to check against. */
export const CACHE_TAGS = [
  PAGE_META_TAG,
  SITEMAP_TAG,
  PAGE_ELIGIBILITY_TAG,
  TAXONOMY_TAG,
  HOMEPAGE_TAG,
] as const;

/**
 * How long a read may be served from Next's data cache.
 *
 * A number is seconds. <b>`"no-store"` means never</b> — the request goes to the API every time the
 * page renders, so what the API knows now is what the visitor sees now. Reserved for reads where a
 * stale answer is wrong rather than merely old: a post that was just published and is not listed,
 * or one that was just withdrawn and is still being served.
 */
export type Freshness = number | "no-store";

async function getJson<T>(path: string, freshness: Freshness, tags?: string[]): Promise<T | null> {
  /* **This one deliberately carries no timeout signal, unlike every other fetch in this app.**
     Worth stating, because it looks like an omission and reverting it would cost more than it buys.

     Next.js treats an `AbortSignal` on a fetch as the documented way to opt *out of request
     memoization* — the per-render dedupe that makes one shared read serve every caller in a single
     render pass. This fetch is exactly that shared read: eleven pages reach it through `getPageMeta`
     from `generateMetadata`. Adding a signal would therefore risk turning one call per render into
     several, which is the opposite of the latency this was meant to bound.

     There is a second, sharper reason. A signal attached to a cached fetch has historically been
     carried into Next's *background* revalidation, which runs long after the original request and so
     starts already aborted — vercel/next.js#54045. That fails the revalidation rather than the
     request, which is a silent staleness bug rather than a visible error.

     So the bound for this path belongs upstream (a server-side limit in the API, or an explicit
     `maxDuration`), not here. The failure is already contained: every caller of this function
     swallows the throw and falls back to the page's own metadata. */
  /* The two cases build different init objects rather than one carrying both keys, because
     `cache: "no-store"` and `next.revalidate` contradict each other -- one says never cache, the
     other says how long to cache for -- and Next refuses a route that sets both. Tags are
     meaningless without a cache entry to tag, so they are dropped in the no-store case. */
  const response = await fetch(
    `${API_BASE_URL}${path}`,
    freshness === "no-store"
      ? { cache: "no-store" }
      : { next: { revalidate: freshness, ...(tags ? { tags } : {}) } },
  );
  if (response.status === 404) return null;
  if (!response.ok) throw new ApiResponseError(response.status, path);
  return (await response.json()) as T;
}

/**
 * The category tree, used by the site header on every page.
 *
 * This one swallows failures on purpose. The header renders everywhere, including the 404 page,
 * which Next.js prerenders at build time when no API is running (CI builds with no API at all).
 * A category list we cannot load should degrade to an empty menu, never take the whole page — or
 * the build — down with it. Pages that need categories to be meaningful check for an empty list.
 */
export async function getCategories(): Promise<Category[]> {
  try {
    return (await getJson<Category[]>("/api/v1/public/categories", 300, [TAXONOMY_TAG])) ?? [];
  } catch {
    return [];
  }
}

/**
 * The segments: the tier above categories, and the menu's top row.
 *
 * Swallows failures for the same reason `getCategories` does -- it is read by pages that must
 * render on a build with no API -- and an empty list means every screen falls back to showing
 * categories ungrouped, which is what the site looked like before segments existed.
 */
export async function getSegments(): Promise<Segment[]> {
  try {
    return (await getJson<Segment[]>("/api/v1/public/segments", 300, [TAXONOMY_TAG])) ?? [];
  } catch {
    return [];
  }
}

/** Returns null when the city does not exist. */
export async function getLocalities(citySlug: string): Promise<Locality[] | null> {
  /* Swallows failures, for the same reason `getCategories` above does, and with more at stake.
     This is a reference list: a form field's options, or a filter's choices. Nothing on a page
     depends on it being present, and `null` is already what this returns for a city that does not
     exist -- so every caller already handles it.

     What it used to do instead was throw, and the throw was not contained. The listing editor
     gathers nine requests in one `Promise.all`: eight return a result and this one rejected, so a
     single rejection took the whole screen down with "This page could not be loaded" -- the
     owner's own listing, hours, photos, links and questions had all loaded fine.

     That is the path "Add your business" lands on. Press Start, the listing is created, the
     redirect arrives at the editor, and the editor dies because a *public* taxonomy read was
     briefly unavailable. On 2026-12-01 at 12:09 UTC this endpoint returned 500s from
     `PublicDirectoryEndpoints.GetLocalities` with `SqlException: Execution Timeout Expired`, which
     is exactly that.

     `search/page.tsx` already wrapped this call in its own `.catch` for the same reason. One call
     site patched is a hazard that is still live everywhere else; the fetcher is where it belongs.
     That `.catch` is now redundant rather than wrong, and is left where it is. */
  try {
    return await getJson<Locality[]>(
      `/api/v1/public/cities/${encodeURIComponent(citySlug)}/localities`,
      300,
      [TAXONOMY_TAG],
    );
  } catch (error) {
    console.error("Could not load the area list; continuing without it", error);
    return null;
  }
}

/**
 * Partial-name locality lookup for the location autocomplete. Called by the route handler in
 * src/app/api/localities, never by the browser directly (architecture principle 1).
 *
 * The same fragment is typed by many visitors, so the answers are worth caching briefly; the
 * locality list itself changes only when the reference data does.
 */
export async function searchLocalities(text: string, city: string, limit = 8): Promise<LocalitySuggestion[]> {
  const query = new URLSearchParams({ q: text, city, limit: String(limit) });
  return (await getJson<LocalitySuggestion[]>(`/api/v1/public/localities/search?${query.toString()}`, 300)) ?? [];
}

/**
 * Resolves a visitor's coordinates to the nearest locality we know about, so "use my current
 * location" can show a real area name instead of raw numbers. Returns null when the API has no
 * active locality to offer.
 */
export async function getNearestLocality(lat: number, lng: number): Promise<NearestLocality | null> {
  const query = new URLSearchParams({ lat: String(lat), lng: String(lng) });
  // Every visitor's coordinates differ, so caching these would fill the cache with single-use entries.
  return getJson<NearestLocality>(`/api/v1/public/localities/nearest?${query.toString()}`, 0);
}

/**
 * Database-backed listing search: keyword, category, locality, proximity, sorting and paging.
 * Throws when the API rejects the request or is unreachable, so the page can show an error state.
 */
export async function searchListings(criteria: SearchCriteria): Promise<SearchResults> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(criteria)) {
    if (value !== undefined && value !== null && value !== "") {
      query.set(key, String(value));
    }
  }
  const results = await getJson<SearchResults>(`/api/v1/public/listings/search?${query.toString()}`, 60);
  // The endpoint always answers 200, so null would mean a shape change rather than "not found".
  return results ?? { items: [], page: 1, pageSize: 0, total: 0, totalPages: 0 };
}

/**
 * The homepage's Featured and Trending shelves, in one request.
 *
 * Failures degrade to empty shelves rather than taking the homepage down, the same reasoning as
 * getCategories: the homepage is the page most likely to be hit while the API is restarting, and
 * two missing shelves are better than a 500. The page skips a shelf that comes back empty.
 */
export async function getHighlights(city: string): Promise<Highlights> {
  const empty: Highlights = { featured: [], trending: [], trendingWindowDays: 30, featuredGroups: [] };
  try {
    const query = new URLSearchParams({ city });
    return (
      (await getJson<Highlights>(
        `/api/v1/public/listings/highlights?${query.toString()}`,
        300,
        [HOMEPAGE_TAG],
      )) ?? empty
    );
  } catch {
    return empty;
  }
}

/** One approved review. The author is a first name only; nothing else is public. */
export type PublicReview = {
  id: number;
  rating: number;
  body: string;
  authorName: string;
  createdAt: string;
};

/** `average` is null when nothing has been approved yet, rather than 0, which would read as "rated zero". */
export type ReviewSummary = { average: number | null; count: number; items: PublicReview[] };

export async function getReviews(citySlug: string, localitySlug: string, slug: string): Promise<ReviewSummary> {
  const path = [citySlug, localitySlug, slug].map(encodeURIComponent).join("/");
  const summary = await getJson<ReviewSummary>(`/api/v1/public/listings/${path}/reviews`, 60);
  return summary ?? { average: null, count: 0, items: [] };
}

export type EnquiryFailure = { ok: false; message: string; fieldErrors: Record<string, string> };
export type EnquiryResult = { ok: true } | EnquiryFailure;

/**
 * Sends a customer enquiry to a business. Called from a server action, so the browser still never
 * talks to the API directly.
 *
 * Unlike the read helpers above this one reports failures instead of throwing: the person is in the
 * middle of filling in a form and needs to be told which field to fix.
 */
export async function sendEnquiry(
  target: { city: string; locality: string; slug: string },
  input: { name: string; phone: string; email: string; message: string },
): Promise<EnquiryResult> {
  const path = [target.city, target.locality, target.slug].map(encodeURIComponent).join("/");

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/api/v1/public/listings/${path}/enquiries`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ ...input, email: input.email || null }),
      cache: "no-store",
      signal: requestSignal(),
    });
  } catch (error) {
    return { ok: false, message: failureMessage(error), fieldErrors: {} };
  }

  if (response.ok) return { ok: true };

  const fieldErrors: Record<string, string> = {};
  let message = "We could not send your enquiry. Please try again.";
  try {
    const body = (await response.json()) as { detail?: unknown; errors?: Record<string, unknown> };
    if (body.errors && typeof body.errors === "object") {
      for (const [field, messages] of Object.entries(body.errors)) {
        if (Array.isArray(messages) && typeof messages[0] === "string") fieldErrors[field] = messages[0];
      }
      message = "Please fix the fields marked below.";
    } else if (typeof body.detail === "string") {
      message = body.detail;
    }
  } catch {
    // Not JSON: keep the generic message.
  }

  if (response.status === 404) {
    message = "This business is no longer taking enquiries.";
  }

  return { ok: false, message, fieldErrors };
}

/**
 * Every page the sitemap should list. Returns null instead of throwing when the API is
 * unreachable: a sitemap that is briefly short is better than one that answers 500.
 *
 * Five minutes and a cache tag, not an hour and nothing. The hour was the second half of a stacked
 * window — see `SITEMAP_TAG` — and the tag is what lets approving a listing refresh the sitemap at
 * once instead of up to two hours later.
 */
export async function getSitemap(): Promise<Sitemap | null> {
  try {
    return await getJson<Sitemap>("/api/v1/public/sitemap", 300, [SITEMAP_TAG]);
  } catch {
    return null;
  }
}

/**
 * Either the indexing verdicts, or the fact that they could not be read.
 *
 * **The distinction is the whole point of this type, and leaving it out cost the site its index.**
 * A successful read with no entry for a page and a failed read are different answers: the first is
 * the API saying "that page is not worth indexing", the second is the API saying nothing at all.
 * Collapsed into one empty list, as they were, `robotsFor` could not tell them apart and treated
 * both as "do not index" — so a single failing endpoint put `noindex` on every city, locality,
 * category and subcategory page the site serves. That is exactly what happened on QA:
 * `PageEligibilityReader` threw on an `InvalidCastException`, the endpoint answered 500 on every
 * request, and the deployed site de-indexed itself in full while every page still rendered
 * perfectly and nothing visible was wrong.
 *
 * `noindex` is the expensive direction to be wrong in. Omitting a page from the sitemap is
 * recoverable in one crawl; telling a crawler to drop a page is not.
 */
export type PageEligibilityVerdicts =
  | { available: true; verdicts: PageEligibility[] }
  | { available: false };

/**
 * The indexing verdict for every public page built out of listings or taxonomy.
 *
 * Fetched whole and cached, then looked up per page, for the same reason `getPageMetaOverrides`
 * is: Next.js builds metadata one page at a time, so a request per page would be a request per
 * render.
 *
 * Never throws. That matters more than it looks: this is read from `generateMetadata`, which
 * Next.js runs *before* the page renders, so a throw here would fail the request before any error
 * boundary could show the visitor anything at all. A failure is reported as
 * `{ available: false }` instead, which is a statement the caller can act on rather than an empty
 * list indistinguishable from a real answer.
 */
export async function getPageEligibility(): Promise<PageEligibilityVerdicts> {
  try {
    const verdicts = await getJson<PageEligibility[]>(
      "/api/v1/public/page-eligibility",
      300,
      [PAGE_ELIGIBILITY_TAG],
    );
    /* A 404 from `getJson` is null, and that is not an answer either: the route is missing, which
       is a deployment out of step rather than a directory with no indexable pages in it. */
    return verdicts === null ? { available: false } : { available: true, verdicts };
  } catch (error) {
    console.error(
      "Could not load indexing verdicts; pages will keep their own robots directive",
      error,
    );
    return { available: false };
  }
}

/**
 * Whether one page may be indexed.
 *
 * Three answers, and each caller has to handle all three:
 *
 *   - a verdict — the API has an opinion about this page, and it is in it;
 *   - `{ available: true, verdict: null }` — the verdicts loaded and this page is not among them.
 *     That is a real "no": a locality-plus-subcategory pair with no listings is deliberately absent
 *     from the list rather than listed as ineligible;
 *   - `{ available: false }` — the verdicts could not be read, so the API has said nothing.
 */
export async function getPageIndexable(
  entityType: string,
  key: string,
): Promise<{ available: true; verdict: PageEligibility | null } | { available: false }> {
  const result = await getPageEligibility();
  if (!result.available) {
    return { available: false };
  }
  return {
    available: true,
    verdict: result.verdicts.find((v) => v.entityType === entityType && v.key === key) ?? null,
  };
}

/**
 * What a public path means: a page to render, a path to redirect to, or nothing.
 *
 * The website's catch-all route hands every path it is given to this. It could resolve the live
 * slugs itself from the taxonomy and locality lists it already caches and only ask on a miss, and
 * that would be faster — but it would also be a second implementation of resolution, which is the
 * arrangement that let the sitemap and the robots directives disagree about indexability on 139
 * URLs. One resolver, one answer, at the cost of one cached fetch per distinct path.
 *
 * Returns null when the API cannot be reached, which the route turns into its error state rather
 * than a 404: a path that exists must not be reported as missing because a fetch failed.
 */
export async function resolvePath(path: string): Promise<Resolved | null> {
  try {
    return await getJson<Resolved>(
      `/api/v1/public/resolve?path=${encodeURIComponent(path)}`,
      300,
      [TAXONOMY_TAG],
    );
  } catch (error) {
    console.error("Could not resolve a public path", error);
    return null;
  }
}

/** The reasons the API accepts. Shown in the form so the two cannot drift apart. */
export const REPORT_REASONS = [
  { value: "not_a_real_business", label: "This is not a real business" },
  { value: "wrong_details", label: "The details are wrong" },
  { value: "closed_down", label: "It has closed down" },
  { value: "offensive_content", label: "The content is offensive" },
  { value: "spam", label: "It is spam" },
  { value: "other", label: "Something else" },
] as const;

export type ReportResult = { ok: true } | { ok: false; message: string; fieldErrors: Record<string, string> };

/**
 * Reports a listing. Deliberately open to a visitor with no account: the people most likely to
 * spot a fake listing are the customers it tried to catch. The API counts the limits.
 */
export async function reportListing(
  target: { city: string; locality: string; slug: string },
  input: { reason: string; details: string },
): Promise<ReportResult> {
  const path = [target.city, target.locality, target.slug].map(encodeURIComponent).join("/");

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/api/v1/public/listings/${path}/reports`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ reason: input.reason, details: input.details.trim() === "" ? null : input.details.trim() }),
      cache: "no-store",
      signal: requestSignal(),
    });
  } catch (error) {
    return { ok: false, message: failureMessage(error), fieldErrors: {} };
  }

  if (response.ok) return { ok: true };

  const fieldErrors: Record<string, string> = {};
  let message = "We could not send your report. Please try again.";
  try {
    const body = (await response.json()) as { detail?: unknown; errors?: Record<string, unknown> };
    if (body.errors && typeof body.errors === "object") {
      for (const [field, messages] of Object.entries(body.errors)) {
        if (Array.isArray(messages) && typeof messages[0] === "string") fieldErrors[field] = messages[0];
      }
      message = "Please fix the fields marked below.";
    } else if (typeof body.detail === "string") {
      message = body.detail;
    }
  } catch {
    // Not JSON: keep the generic message.
  }

  return { ok: false, message, fieldErrors };
}

/**
 * One listing, by city, area, category and slug: `/api/v1/public/listings/{city}/{locality}/{category}/{slug}`.
 *
 * <b>This is an API address and not the page's public URL any more.</b> The public URL dropped its
 * city segment at the D82 cutover (`/restaurants/beeramguda/sri-krishna`); this route kept all
 * four, because the city is what lets the API tell apart an area name that two cities share, and
 * because changing it would be renaming an endpoint for no reader's benefit.
 *
 * The API finds the listing by slug alone (unique since S0015) and then checks the other three
 * segments, so a wrong set is a 404 rather than a second URL for the same page. The resolver has
 * already established that they are right, so a 404 here means the listing went away between the
 * two calls.
 */
export async function getListing(
  citySlug: string,
  localitySlug: string,
  categorySlug: string,
  slug: string,
): Promise<ListingDetail | null> {
  const path = [citySlug, localitySlug, categorySlug, slug].map(encodeURIComponent).join("/");
  return getJson<ListingDetail>(`/api/v1/public/listings/${path}`, 60);
}

/**
 * Published blog posts, newest first. <b>Never cached.</b>
 *
 * This used to be cached for ten minutes, on the reasoning that a blog changes when somebody
 * publishes rather than continuously. The reasoning was right and the behaviour was still wrong:
 * publishing is meant to refresh this page at once through `/api/revalidate`, and when that did not
 * take effect the index sat there saying "Nothing here yet" while the API was already serving the
 * post. Measured on QA: published at 07:51:27Z, listed at 08:02:46Z — eleven minutes of a staff
 * member reasonably concluding the feature was broken.
 *
 * So the freshness no longer depends on an invalidation message arriving. The index is a listing of
 * at most a page of rows from one indexed query, and it is read far less often than any category
 * page; paying for it on each request is the cheaper half of that trade. Revalidation on publish is
 * still sent, and still useful for the client-side router cache — but nothing now *relies* on it.
 */
export async function getBlogPage(page: number): Promise<BlogPage | null> {
  return getJson<BlogPage>(`/api/v1/public/blog?page=${page}`, "no-store");
}

/**
 * The same page of the blog index, for the sitemap, cached rather than `no-store`.
 *
 * <b>This exists because one uncached fetch makes a whole route dynamic.</b> `app/sitemap.ts`
 * declares `revalidate = 300`, but it collected the blog's URLs through `getBlogPage`, and
 * `cache: "no-store"` opts the render out of the full-route cache altogether. So the declared
 * five-minute window never applied: the deployed sitemap answered
 * `cache-control: public, max-age=0, must-revalidate` with `x-vercel-cache: MISS` on *every*
 * request, recomputing the whole thing — one API read per blog page, plus the sitemap and
 * highlights reads — for each caller. Cold, that was measured at 27 to 34 seconds, which is past
 * the point where a crawler gives up, so the sitemap was effectively unreadable.
 *
 * The `no-store` on `getBlogPage` is right for the blog's own pages, where a withdrawn post must
 * stop being served on the next request; it is not right for a sitemap, which is a hint rather
 * than a page and is already recomputed every five minutes. Same path, same shape, different
 * freshness — hence a second function rather than a parameter nobody would set correctly.
 *
 * Tagged with `SITEMAP_TAG`, so publishing a post invalidates it together with the rest of the
 * sitemap instead of leaving the two to expire independently.
 */
export async function getBlogPageForSitemap(page: number): Promise<BlogPage | null> {
  return getJson<BlogPage>(`/api/v1/public/blog?page=${page}`, 300, [SITEMAP_TAG]);
}

/**
 * One published post. A draft answers 404, exactly as a post that does not exist does.
 *
 * <b>Never cached, for the sharper version of the same reason.</b> A cached post page does not just
 * show stale words: a post moved back to drafts keeps being served to anyone with the link, and an
 * edit that corrected something wrong stays uncorrected, both for as long as the entry lives. The
 * API decides what is published; this asks it every time, so withdrawing a post takes effect on the
 * next request.
 */
export async function getBlogPost(slug: string): Promise<BlogPost | null> {
  return getJson<BlogPost>(`/api/v1/public/blog/${encodeURIComponent(slug)}`, "no-store");
}

/**
 * The search box placeholders staff have configured.
 *
 * An empty list is a valid answer and means "use the built-in text" — the search box must never
 * render an empty placeholder because nobody has filled this in.
 */
export async function getSearchPlaceholders(): Promise<string[]> {
  /*
   * Swallowed on purpose, and only here because the empty answer is already the documented one.
   * The endpoint's own contract is that an empty list means "use your own default wording", so a
   * list we could not fetch and a list nobody has filled in lead to exactly the same search box.
   *
   * Without this the home page took the whole site's front door down over the hint text inside the
   * search field: `getJson` throws on any 5xx, and the homepage awaits this before it renders
   * anything. Logged rather than ignored, so a persistently failing endpoint is still visible.
   */
  try {
    return (await getJson<string[]>("/api/v1/public/search-placeholders", 600)) ?? [];
  } catch (error) {
    console.error("Could not load the search box placeholders; using the built-in wording", error);
    return [];
  }
}

/**
 * Staff-written overrides for page titles, descriptions and indexing.
 *
 * Fetched whole and cached, then looked up per page: Next.js builds metadata one page at a time,
 * so a request per page would be a request per render. The table is small and the answer changes
 * only when somebody edits it in the admin panel.
 *
 * An empty list is normal and means every page keeps the metadata it works out for itself.
 */
export async function getPageMetaOverrides(): Promise<PageMetaOverride[]> {
  /*
   * Swallowed on purpose, for the same reason as the placeholders above: an empty list is the
   * normal state and means every page keeps the metadata it works out for itself. There is nothing
   * a visitor can be told about a title override that failed to load.
   *
   * This one matters more than it looks. Ten pages call `getPageMeta` from `generateMetadata`,
   * which Next.js runs *before* the page renders — so a throw here failed the request before any
   * error boundary could show the visitor a page at all. An override layer must never be able to
   * do that.
   */
  try {
    /* Tagged, and the tag is the whole point.

       Every page's `generateMetadata` reads its override from this one list, so the fetch is shared
       across the entire site. `revalidatePath` on a single listing re-renders that page but leaves
       this entry valid, and the page then renders with the old title again — for up to the window
       below. Staff saved an SEO title, reloaded, and saw no change, which reads as "the feature is
       broken" rather than "the cache has not turned over yet".

       The staff site now sends this tag alongside the paths, so a save invalidates the data as well
       as the pages that display it. The 300s window stays as the backstop for anything that does not
       go through the panel. */
    return (await getJson<PageMetaOverride[]>("/api/v1/public/page-meta", 300, [PAGE_META_TAG])) ?? [];
  } catch (error) {
    console.error("Could not load staff page-meta overrides; using each page's own metadata", error);
    return [];
  }
}

/**
 * The override for one page, or null when there is none.
 *
 * Returning null rather than a blank object is deliberate: the caller falls back to what the page
 * derives for itself, and an object full of nulls would invite that fallback being forgotten.
 */
export async function getPageMeta(
  entityType: string,
  key: string | number,
): Promise<PageMetaOverride | null> {
  const overrides = await getPageMetaOverrides();
  return overrides.find((m) => m.entityType === entityType && m.key === String(key)) ?? null;
}

/**
 * Applies an override to the metadata a page built for itself.
 *
 * Each field is replaced only when the override actually sets it, so an admin who writes a
 * description but no title keeps the page's own title. `noindex` adds the robots directive that
 * the sitemap also honours, so the two can never disagree.
 */
export function withPageMeta(
  base: { title?: string; description?: string },
  override: PageMetaOverride | null,
): {
  title?: string;
  description?: string;
  robots?: { index: boolean; follow: boolean };
  openGraph?: { title?: string; description?: string; images?: { url: string }[] };
} {
  if (!override) {
    return base;
  }

  const title = override.metaTitle ?? base.title;
  const description = override.metaDescription ?? base.description;

  return {
    title,
    description,
    ...(override.noindex ? { robots: { index: false, follow: false } } : {}),
    openGraph: {
      title,
      description,
      ...(override.ogImageUrl ? { images: [{ url: override.ogImageUrl }] } : {}),
    },
  };
}

/**
 * The plans on sale, for the pricing page.
 *
 * Cached for an hour: a price changes when somebody runs an UPDATE, not continuously. An empty
 * list means the API is unreachable, and the page says so rather than inventing a figure.
 */
export async function getPublicPlans(): Promise<PublicPlan[]> {
  return (await getJson<PublicPlan[]>("/api/v1/public/plans", 3600)) ?? [];
}

/**
 * What staff have curated for the homepage: which categories lead it, and the lines on the
 * scrolling strip (S0025).
 *
 * Both lists are empty until somebody curates something, and empty is a normal answer rather than
 * a failure — the homepage falls back to the category tree in its own order, and the strip falls
 * back to scrolling subcategories. A failed request degrades to the same thing for the same reason
 * getHighlights does: two decorative pieces are not worth a 500 on the busiest page on the site.
 */
export async function getHomepageCuration(): Promise<HomepageCuration> {
  const empty: HomepageCuration = { popularCategories: [], scrollingText: [] };
  try {
    return (await getJson<HomepageCuration>("/api/v1/public/homepage", 300, [HOMEPAGE_TAG])) ?? empty;
  } catch {
    return empty;
  }
}
