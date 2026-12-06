import type { Metadata } from "next";
import { getPageEligibility, getPageIndexable } from "@/lib/api";
import { robotsFromVerdict } from "@/lib/robots-verdict";
import type { Resolved } from "@/lib/types";

/** Every listing page on this site shows twenty at a time. */
export const PAGE_SIZE = 20;

/**
 * How far around a locality a search reaches.
 *
 * The page shows businesses in the area and those just outside it, so somebody looking in
 * Beeramguda is told about the plumber one suburb over rather than nothing at all.
 *
 * <b>This is the page's reach, not the indexing rule.</b> `IndexEligibility` in the API counts a
 * locality's listings by *membership* — the listings filed to it plus those that declare it a
 * service area — because "does this page deserve to be in the index" cannot depend on a radius the
 * website happens to pass today. The two numbers therefore differ, and deliberately: see
 * `PageEligibilityReader`.
 */
export const RADIUS_KM = 8;

/**
 * `?page=` as a positive integer. Anything else, including junk and negatives, means page 1.
 *
 * Re-exported rather than written out here: the upper bound belongs with the reason for it, and
 * three routes need the same rule. See `@/lib/pagination`.
 */
export { pageNumber } from "@/lib/pagination";

/** What a path that resolves to nothing says. */
export const NOT_FOUND_METADATA: Metadata = { title: "Not found", robots: { index: false } };

/**
 * The canonical URL for a page of a list.
 *
 * <b>The page is its own canonical, `?page=` and all.</b> Every paged list used to point its
 * canonical at page one, which is the thing Google's own documentation tells you not to do: a
 * canonical says "these two addresses are the same page", and page three of a list is not page
 * one — it holds different businesses. Consolidating them asks a crawler to treat forty listings
 * as if they were twenty, and the forty it is told to ignore are the ones it then has no reason
 * to fetch.
 *
 * <b>And it stays `noindex` above page one</b>, which is a separate decision and the one that was
 * always right: page three is not a landing page, and `follow` keeps the crawler walking through
 * to the listings on it. The two directives do different jobs — `noindex` keeps the page out of
 * results, the self-canonical stops it being misdescribed as a page it is not — and the old
 * pairing had one doing the other's work.
 */
export function canonicalForPage(basePath: string, pageNo: number): string {
  return pageNo > 1 ? `${basePath}?page=${pageNo}` : basePath;
}

/**
 * The subcategories that have at least one listing in this area, out of the ones offered.
 *
 * <b>The defect this exists for.</b> A locality page linked to <i>every</i> subcategory in the
 * directory, unconditionally — 134 links on each of 103 area pages, so 13,802 addresses of the
 * form `/hyderabad/{area}/{subcategory}`, of which three had anything on them. The rest answered
 * 200 with an empty result and `noindex, follow`: not indexed, but fetched, and each one reachable
 * by two internal links. Measured on deployed QA, `/hyderabad/alwal` emitted exactly 134 of them.
 *
 * <b>Why the eligibility verdicts are the right list.</b> `PageEligibilityReader` produces a
 * locality-plus-subcategory row only for a pair that has a listing, and that is the same list the
 * sitemap is filtered through — so linking from this list is linking to exactly the pages the site
 * advertises. No new endpoint and no second rule: the verdicts are already fetched for
 * {@link robotsFor} on this very render, so this filter costs one more read of a cached array.
 *
 * <b>When the verdicts cannot be read, nothing is linked.</b> Not "link them all", which is the
 * behaviour being removed, and not a cached guess. The sitemap omits every one of these pages in
 * the same outage for the same reason, so the two stay in step, and the page still has its
 * listings, its breadcrumbs and its search box. A quiet navigation for five minutes is a smaller
 * price than restoring 13,799 links to pages the site is not advertising.
 */
export async function eligiblePairKeys(): Promise<ReadonlySet<string> | null> {
  const result = await getPageEligibility();
  if (!result.available) {
    return null;
  }
  return new Set(
    result.verdicts
      .filter((v) => v.entityType === "locality_category" && v.indexable)
      .map((v) => v.key),
  );
}

/**
 * Whether a crawler should index this page, decided by the API and nothing else.
 *
 * <b>This is the single decision the sitemap also reads.</b> `/api/v1/public/page-eligibility` and
 * the sitemap are built from the same `IndexEligibility.Decide` call over the same facts, so a page
 * cannot be advertised in one and refused in the other. That disagreement is what this replaced:
 * the API listed every active category unconditionally, each page decided for itself by looking at
 * whether its own search came back empty, and 139 of the 167 URLs in the QA sitemap pointed at a
 * page asking crawlers to stay away.
 *
 * <b>A missing verdict means "no". A missing <i>answer</i> does not.</b> This used to treat both
 * the same, and that was a defect rather than a simplification. Two different things produce "no
 * verdict for this page": the verdicts loaded and this page is genuinely not among them — a
 * locality-plus-subcategory pair with no listings is deliberately absent rather than listed as
 * ineligible — or they could not be loaded at all. The first is the API's answer and is honoured.
 * The second is the API saying nothing, and the page keeps whatever its own template decided.
 *
 * <b>Why that asymmetry is right.</b> Treating an unreachable API as `noindex` made one failing
 * endpoint de-index the entire site: on QA, `/api/v1/public/page-eligibility` answered 500 on every
 * request and every city-first page served `noindex, follow` while rendering perfectly, so nothing
 * looked wrong. The two directions are not equally expensive — a page left out of the sitemap is
 * back in the index after one crawl, a page told to leave it is not — so the fail-safe direction is
 * to say nothing, not to say "go away".
 *
 * <b>And the agreement the old rule was protecting still holds.</b> The property worth keeping is
 * that no page is advertised in the sitemap *and* refused by its own robots directive. When the
 * verdicts cannot be read the sitemap, reading the same failed call, omits the page — so the page is
 * not advertised, and not refused either. Nothing contradicts anything; the site is simply quieter
 * for as long as the API is unwell.
 *
 * `pageNo > 1` is `noindex` regardless: page three of a list is not a destination, and its content
 * is already reachable from page one.
 */
export async function robotsFor(
  entityType: string,
  key: string,
  pageNo = 1,
): Promise<Metadata["robots"] | undefined> {
  /* The fetch is here; the rule is in `@/lib/robots-verdict`, so it can be tested on its own
     without the API client or the Next.js module graph around it. `robots-verdict.test.mts` is
     where the three cases are pinned. */
  return robotsFromVerdict(await getPageIndexable(entityType, key), pageNo);
}

/**
 * A segment the resolver promised but did not send.
 *
 * Throws rather than rendering half a page or quietly 404ing. Every `Resolved` field is nullable
 * because one DTO covers nine outcomes, but which fields each outcome fills is fixed — so a
 * missing one is a defect in the API, and the error boundary saying so beats a 404 that hides it.
 */
export function must(value: string | null, what: string, resolved: Resolved): string {
  if (!value) {
    throw new Error(`The resolver returned a ${resolved.kind} with no ${what}.`);
  }
  return value;
}
