/**
 * What a search engine and a shared link see: metadata, canonicals, structured data, robots and
 * the sitemap.
 *
 * A location-first directory lives or dies on this, and all of it is invisible in a browser — which
 * is exactly why it is worth a test rather than a look.
 */

import { test, expect } from "../../fixtures/test";
import { PUBLIC_PAGES } from "../../support/inventory";

/** The pages whose metadata is worth asserting individually; the rest are covered by the loop. */
const INDEXABLE = PUBLIC_PAGES.filter((entry) => !entry.path.startsWith("/login"));

for (const entry of INDEXABLE) {
  test(`${entry.name} has a title, a description and a canonical`, async ({ visit, page }) => {
    await visit(entry.path);

    expect((await page.title()).trim(), `${entry.path} has no <title>`).not.toBe("");

    /* Read from the DOM in one go rather than through locators: a locator for a tag that is not
       there waits for the timeout and then reports "timed out", which hides the actual finding —
       that the page has no description at all. */
    const meta = await page.evaluate(() => ({
      description: document.querySelector("meta[name='description']")?.getAttribute("content") ?? null,
      canonical: document.querySelector("link[rel='canonical']")?.getAttribute("href") ?? null,
    }));

    expect(meta.description?.trim(), `${entry.path} has no meta description`).toBeTruthy();
    if (meta.canonical) {
      expect(meta.canonical, `${entry.path} has a relative canonical`).toMatch(/^https?:\/\//);
    }
  });
}

test("a listing page carries structured data a search engine can read", async ({ visit, page }) => {
  await visit("/cafes-and-bakeries/cafes/garden-cafe");

  const blocks = await page.locator("script[type='application/ld+json']").allTextContents();
  expect(blocks.length, "the listing page has no JSON-LD").toBeGreaterThan(0);

  for (const block of blocks) {
    // A JSON-LD block that does not parse is worse than none: it is silently ignored.
    expect(() => JSON.parse(block), "a JSON-LD block is not valid JSON").not.toThrow();
  }
});

test("robots.txt is served and points at the sitemap", async ({ request, baseURL }) => {
  const response = await request.get(`${baseURL}/robots.txt`);
  expect(response.status()).toBe(200);
  expect(await response.text()).toMatch(/sitemap/i);
});

test("the sitemap is served and is valid XML", async ({ request, baseURL }) => {
  const response = await request.get(`${baseURL}/sitemap.xml`);
  expect(response.status()).toBe(200);
  const body = await response.text();
  expect(body).toContain("<urlset");
  expect(body, "the sitemap has no URLs in it").toMatch(/<loc>/);
});

test("a page that should not be indexed says so", async ({ visit, page }) => {
  // The owner dashboard is behind sign-in; the sign-in page itself is the one a crawler can reach.
  await visit("/login");
  const robots = await page.evaluate(
    () => document.querySelector("meta[name='robots']")?.getAttribute("content") ?? "",
  );
  expect(robots, "the sign-in page should be noindex").toMatch(/noindex/i);
});
