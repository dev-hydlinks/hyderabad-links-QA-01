import type { Metadata } from "next";
import { getPageIndexable } from "@/lib/api";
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
