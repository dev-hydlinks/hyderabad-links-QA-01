/**
 * The search box and the search results page: the one interaction almost every visitor uses.
 *
 * These walk the page rather than call the API, because the bugs here live in the form — a filter
 * that does not reach the query string, a result card linking somewhere that 404s, an empty state
 * that looks like a failure.
 */

import { test, expect } from "../../fixtures/test";
import { auditPage } from "../../support/helpers/audit";

test("searching from the homepage lands on the results page with the query kept", async ({
  visit,
  page,
  expectNoPageFaults,
}) => {
  await visit("/");

  /* The field has no `name`: SearchBox is a client component that pushes the route itself, so the
     label is what identifies it. Asking by label is also the check a screen-reader user depends on. */
  const box = page.getByLabel(/what are you looking for/i).first();
  await expect(box, "the homepage has no search field").toBeVisible();
  await box.fill("cafe");
  await box.press("Enter");

  await expect(page).toHaveURL(/\/search\?.*q=cafe/);
  await auditPage(page);
  expectNoPageFaults();
});

test("a query with no matches says so instead of looking broken", async ({ visit, page }) => {
  await visit("/search?q=zzzzqqqqnothing");
  await auditPage(page);
  const body = await page.locator("body").innerText();
  expect(
    /no (results|businesses|matches)|nothing (found|matched)|could not find/i.test(body),
    "a search with no matches should say so in words",
  ).toBe(true);
});

test("a result card links to a page that exists", async ({ visit, page }) => {
  await visit("/search?q=cafe");

  const firstResult = page.locator("main a[href^='/']").first();
  const href = await firstResult.getAttribute("href");
  test.skip(!href, "no results to follow in this environment");

  const response = await page.goto(href!);
  expect(response?.status(), `a result linked to ${href}, which did not answer 200`).toBe(200);
  await auditPage(page);
});

test("the results page keeps its filters in the URL, so a search can be shared", async ({ visit, page }) => {
  await visit("/search?q=cafe&locality=madhapur&sort=name");
  await auditPage(page);
  await expect(page).toHaveURL(/locality=madhapur/);
  await expect(page).toHaveURL(/sort=name/);
});
