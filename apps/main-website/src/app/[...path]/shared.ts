import type { Metadata } from "next";
import { getPageIndexable } from "@/lib/api";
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

/** `?page=` as a positive integer. Anything else, including junk and negatives, means page 1. */
export function pageNumber(raw: string | undefined): number {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 1;
}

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
 * <b>A missing verdict means "no", uniformly.</b> Two different things produce one: a
 * locality-plus-subcategory pair with no listings is deliberately absent from the list rather than
 * listed as ineligible, and an unreachable API yields an empty list. Both answer "no" here — and in
 * the second case the sitemap, reading the same failed call, also omits the page. So the two still
 * agree, which is the property worth more than either answer.
 *
 * `pageNo > 1` is `noindex` regardless: page three of a list is not a destination, and its content
 * is already reachable from page one.
 */
export async function robotsFor(
  entityType: string,
  key: string,
  pageNo = 1,
): Promise<Metadata["robots"] | undefined> {
  if (pageNo > 1) {
    return { index: false, follow: true };
  }
  const verdict = await getPageIndexable(entityType, key);
  return verdict?.indexable ? undefined : { index: false, follow: true };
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
