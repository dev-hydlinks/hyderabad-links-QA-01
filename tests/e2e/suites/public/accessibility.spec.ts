/**
 * The accessibility floor: a main landmark, one h1, a language, labelled fields, named controls and
 * alt text.
 *
 * These are the mistakes a React codebase makes by accident, and all of them are also usability
 * bugs for people who can see the screen. It is not a full audit — see
 * support/helpers/audit.ts for where axe would go when one is wanted.
 */

import { test, expect } from "../../fixtures/test";
import { auditAccessibilityBasics } from "../../support/helpers/audit";
import { PUBLIC_PAGES } from "../../support/inventory";

for (const entry of PUBLIC_PAGES) {
  test(`${entry.name} meets the accessibility floor`, async ({ visit, page }) => {
    await visit(entry.path);
    const problems = await auditAccessibilityBasics(page);
    expect(problems, `${entry.path}:\n${problems.join("\n")}`).toHaveLength(0);
  });
}

test("the page can be operated from the keyboard", async ({ visit, page }) => {
  await visit("/");

  await page.keyboard.press("Tab");
  const focused = await page.evaluate(() => {
    const active = document.activeElement;
    if (!active || active === document.body) return null;
    const style = getComputedStyle(active);
    return {
      tag: active.tagName.toLowerCase(),
      text: (active.textContent ?? "").trim().slice(0, 40),
      hasOutline: style.outlineStyle !== "none" || style.boxShadow !== "none",
    };
  });

  expect(focused, "nothing took focus on the first Tab").not.toBeNull();
  expect(focused?.hasOutline, `the first focusable control (${focused?.tag} "${focused?.text}") shows no focus ring`).toBe(true);
});

/**
 * Exactly one <h1>, named for the two listing pages that had two.
 *
 * The accessibility floor above already counts headings, but this says it in the report in the
 * words of the bug: a listing page used to carry the business name as an <h1> twice, once in the
 * hero band and once at the top of the card. The hero's is the one that stayed, as on every other
 * page here, so the assertion is both "one heading" and "it is the business's name".
 */
const LISTING_PAGES = [
  { path: "/cafes-and-bakeries/cafes/garden-cafe", name: "Garden Cafe" },
  { path: "/restaurants/south-indian/sunrise-tiffins", name: "Sunrise Tiffins" },
];

for (const listing of LISTING_PAGES) {
  test(`${listing.path} has exactly one h1, and it names the business`, async ({ visit, page }) => {
    await visit(listing.path);

    const headings = await page.locator("h1").allInnerTexts();
    expect(headings, `expected one <h1>, found ${headings.length}: ${headings.join(" | ")}`).toHaveLength(1);
    expect(headings[0]?.trim()).toContain(listing.name);

    /* The name is still on the page twice, which is the look this page has always had. What must
       not come back is the second one being a heading. */
    const repeats = await page.getByText(listing.name, { exact: true }).count();
    expect(repeats, "the business name has disappeared from the card").toBeGreaterThan(0);
  });
}
