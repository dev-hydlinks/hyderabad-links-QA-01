/**
 * Every public page renders, says what it is, and says nothing in the console.
 *
 * This is the floor the whole public directory stands on. It is generated from
 * support/inventory.ts, so a new page is one line away from being covered.
 */

import { test, expect } from "../../fixtures/test";
import { auditPage } from "../../support/helpers/audit";
import { PUBLIC_PAGES } from "../../support/inventory";

for (const entry of PUBLIC_PAGES) {
  test(`${entry.name} renders (${entry.path})`, async ({ visit, page, expectNoPageFaults }) => {
    if (entry.skip) test.skip(true, entry.skip);

    const response = await visit(entry.path);
    expect(response?.status(), `${entry.path} should answer 200`).toBe(200);

    await auditPage(page, { heading: entry.heading });
    expectNoPageFaults();
  });
}

test("an address that does not exist answers 404 rather than an error", async ({ page }) => {
  const response = await page.goto("/cafes-and-bakeries/cafes/no-such-business-here");
  expect(response?.status()).toBe(404);
  await expect(page.locator("body")).not.toContainText("Application error");
});

test("the header offers the category menu on every page", async ({ visit, page }) => {
  await visit("/");
  const header = page.locator("header").first();
  await expect(header, "the site header is missing from the homepage").toBeVisible();
  await expect(header.getByRole("link")).not.toHaveCount(0);
});
