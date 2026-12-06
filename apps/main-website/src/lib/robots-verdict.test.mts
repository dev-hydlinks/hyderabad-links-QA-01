// Run with `npm run test:web`. Node's own test runner and Node's own type stripping; `.mts` for the
// reasons `request-timeout.test.mts` sets out.
//
// These pin the rule that decides whether a public page tells crawlers to stay away. It is worth
// testing on its own because the bug it replaces was invisible: every page rendered correctly, the
// build passed, the typecheck passed, and the deployed site had quietly de-indexed itself.

import test from "node:test";
import assert from "node:assert/strict";
import { robotsFromVerdict, type IndexAnswer } from "./robots-verdict.ts";
import type { PageEligibility } from "./types.ts";

const verdict = (indexable: boolean): PageEligibility => ({
  entityType: "locality",
  key: "beeramguda",
  path: "/hyderabad/beeramguda",
  indexable,
  reason: indexable ? "enough listings" : "too few listings",
  listings: indexable ? 12 : 0,
});

const NOINDEX = { index: false, follow: true };

test("an indexable verdict adds no directive, so the page's own metadata stands", () => {
  assert.equal(robotsFromVerdict({ available: true, verdict: verdict(true) }), undefined);
});

test("a verdict of not-indexable says noindex", () => {
  assert.deepEqual(robotsFromVerdict({ available: true, verdict: verdict(false) }), NOINDEX);
});

test("verdicts that loaded with no entry for this page mean noindex", () => {
  /* A real "no", not a gap: a locality-plus-subcategory pair with no listings is deliberately left
     out of the list rather than listed as ineligible, so absence from a list that loaded is the
     API's answer. */
  assert.deepEqual(robotsFromVerdict({ available: true, verdict: null }), NOINDEX);
});

test("NO ANSWER AT ALL must not say noindex — this is the regression", () => {
  /* The bug, exactly. `getPageEligibility` returned an empty list both when the endpoint answered
     and when it failed, so this case was indistinguishable from the one above and got the same
     answer. The result on QA: `/api/v1/public/page-eligibility` answered 500 on every request after
     one bad `GetInt64`, and every city, locality, category and subcategory page served
     `noindex, follow`.

     `undefined` is the only safe answer here. A page left out of the sitemap recovers in one crawl;
     a page that told a crawler to drop it does not. */
  assert.equal(
    robotsFromVerdict({ available: false }),
    undefined,
    "an unreachable or failing eligibility endpoint must never de-index a page",
  );
});

test("page two and beyond is noindex whatever the API says", () => {
  // Including when the API says the page is indexable, and when it said nothing at all.
  assert.deepEqual(robotsFromVerdict({ available: true, verdict: verdict(true) }, 2), NOINDEX);
  assert.deepEqual(robotsFromVerdict({ available: true, verdict: verdict(false) }, 3), NOINDEX);
  assert.deepEqual(robotsFromVerdict({ available: false }, 2), NOINDEX);
});

test("page one is the default, and is not treated as a later page", () => {
  const first = robotsFromVerdict({ available: true, verdict: verdict(true) });
  const explicit = robotsFromVerdict({ available: true, verdict: verdict(true) }, 1);
  assert.equal(first, undefined);
  assert.equal(explicit, undefined);
});

test("the three answers are genuinely distinguishable at the type level", () => {
  /* The shape is the fix. If `IndexAnswer` is ever collapsed back to `PageEligibility | null`, the
     failure case stops being expressible and this whole file becomes untestable -- which is how the
     bug got in. Written as a compile-time assertion that is also checked at runtime. */
  const answers: IndexAnswer[] = [
    { available: true, verdict: verdict(true) },
    { available: true, verdict: null },
    { available: false },
  ];
  const results = answers.map((answer) => robotsFromVerdict(answer));
  assert.deepEqual(results, [undefined, NOINDEX, undefined]);

  // And the two `undefined`s arrive for different reasons, which is the point of the middle case.
  assert.notEqual(results[0], results[1]);
});
