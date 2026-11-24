/**
 * The homepage's own behaviour, and a regression test for the bug the first QA run found.
 *
 * The chips under the search box (`nav[aria-label="Popular categories"]`) are staff-curated
 * categories. Their addresses were built by a template literal that had lost its interpolations,
 * so each chip pointed at `//` — which a browser treats as a protocol-relative URL and follows off
 * the site — or at `/`. Because the address was also the React `key`, the repeated values were
 * duplicate keys as well, and the console said so on every render.
 *
 * Four assertions, because the bug had four visible symptoms: a wrong address, the same address
 * more than once, duplicate keys in the console, and a chip that does not lead to its category.
 * `scripts/check-link-interpolation.test.mjs` guards the same bug in CI, where there is no browser.
 */

import type { Page } from "@playwright/test";
import { test, expect } from "../../fixtures/test";
import { auditPage, evaluateSettled, gotoSettled } from "../../support/helpers/audit";

/** A category page is `/parent` or `/parent/child`, and nothing else. */
const CATEGORY_PATH = /^\/[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)?$/;

async function chipHrefs(page: Page): Promise<string[]> {
  const chips = page.locator('nav[aria-label="Popular categories"] a');
  await expect(chips.first(), "the homepage has no popular-category chips").toBeVisible();

  /* Read through `evaluateSettled`, because the homepage can navigate once more just after its
     first render and an evaluate caught in that moment throws "Execution context was destroyed" —
     which is the page moving, not a fault in it. */
  return evaluateSettled(page, () =>
    Array.from(document.querySelectorAll('nav[aria-label="Popular categories"] a')).map(
      (link) => link.getAttribute("href") ?? "",
    ),
  );
}

test("every popular-category chip addresses a category page", async ({ visit, page }) => {
  await visit("/");
  const hrefs = await chipHrefs(page);

  expect(hrefs.length, "there are no chips to check").toBeGreaterThan(0);
  for (const href of hrefs) {
    // The two the bug produced, named so a failure says which one came back.
    expect(href, "a chip links to `//`, a protocol-relative URL that leaves the site").not.toBe("//");
    expect(href, "a chip links to `/`, the homepage it is already on").not.toBe("/");
    expect(href, `a chip links to ${href}, which is not a category page`).toMatch(CATEGORY_PATH);
  }
});

test("no two popular-category chips share an address", async ({ visit, page }) => {
  await visit("/");
  const hrefs = await chipHrefs(page);

  /* The address is the React key for these elements, so a repeat is a duplicate key. A category is
     popular by a flag on its own row (S0025), so it can appear here at most once. */
  const duplicates = hrefs.filter((href, index) => hrefs.indexOf(href) !== index);
  expect(duplicates, `these chip addresses appear more than once: ${duplicates.join(", ")}`).toHaveLength(0);
});

test("the homepage renders without React complaining about keys", async ({ visit, page, pageFaults }) => {
  await visit("/");
  await auditPage(page);

  const keyWarnings = pageFaults.filter((fault) => /same key|Keys should be unique/i.test(fault.text));
  expect(
    keyWarnings,
    `React reported duplicate keys on the homepage:\n${keyWarnings.map((fault) => fault.text).join("\n")}`,
  ).toHaveLength(0);
});

test("following a popular-category chip reaches that category's page", async ({ visit, page }) => {
  await visit("/");
  const [first] = await chipHrefs(page);
  expect(first, "there is no chip to follow").toBeTruthy();

  const response = await gotoSettled(page, first!);
  expect(response?.status(), `a chip led to ${first}, which did not answer 200`).toBe(200);
  await auditPage(page);
});
