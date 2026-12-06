import type { Metadata } from "next";
import type { PageEligibility } from "./types";

/**
 * What `getPageIndexable` answered: a verdict, no verdict, or no answer at all.
 *
 * The third case is the one that matters and the one the first version of this code could not
 * express. See {@link robotsFromVerdict}.
 */
export type IndexAnswer =
  | { available: true; verdict: PageEligibility | null }
  | { available: false };

/**
 * The `robots` directive for a page, given what the API said about it.
 *
 * Pure, and in its own module, so the rule can be tested without standing up the API client or the
 * Next.js module graph around it. `robotsFor` in `app/[...path]/shared.ts` is the caller; it does
 * the fetching and nothing else.
 *
 * <b>Three inputs, three answers, and the third is the whole reason this exists.</b>
 *
 *   - a verdict that says indexable → `undefined`, meaning "add no directive", so the page keeps
 *     whatever its own template decided;
 *   - a verdict that says not indexable, <i>or</i> a successfully loaded set of verdicts with no
 *     entry for this page → `noindex, follow`. The second is a real "no": a
 *     locality-plus-subcategory pair with no listings is deliberately absent from the list rather
 *     than listed as ineligible;
 *   - <b>no answer</b> — the verdicts could not be read — → `undefined`. The API has said nothing,
 *     so nothing is said on its behalf.
 *
 * <b>Why the last one is not `noindex`.</b> It used to be, because a failure and an empty list were
 * the same value, and the cost of that was the entire site's index. On QA,
 * `/api/v1/public/page-eligibility` answered 500 on every request — one `InvalidCastException` in
 * `PageEligibilityReader` — and every city, locality, category and subcategory page served
 * `noindex, follow` while rendering perfectly. Nothing looked broken, which is why it stayed that
 * way.
 *
 * The two directions are not equally expensive. A page missing from the sitemap is back in the
 * index after one ordinary crawl. A page that told a crawler to drop it has to be re-found, and in
 * the meantime it is gone. So the fail-safe direction is silence, not refusal.
 *
 * <b>The agreement this is sometimes thought to break, it does not.</b> The property worth keeping
 * is that no page is advertised in the sitemap <i>and</i> refused by its own robots directive.
 * When the verdicts cannot be read, the sitemap — reading the same failed call — omits the page
 * too. So the page is neither advertised nor refused, and nothing contradicts anything.
 *
 * `pageNo > 1` is `noindex` whatever the API says: page three of a list is not a destination, and
 * everything on it is reachable from page one.
 */
export function robotsFromVerdict(answer: IndexAnswer, pageNo = 1): Metadata["robots"] | undefined {
  if (pageNo > 1) {
    return { index: false, follow: true };
  }
  if (!answer.available) {
    return undefined;
  }
  return answer.verdict?.indexable ? undefined : { index: false, follow: true };
}
