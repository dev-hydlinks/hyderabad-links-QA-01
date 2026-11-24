/**
 * The public pages at the three widths that matter: a phone, a tablet and a laptop.
 *
 * It looks for the two faults a screenshot would show at a glance and a desktop-only run never
 * does: content wider than the screen (the horizontal scrollbar), and a tap target too small to
 * hit. Both are common in a layout built at 1280 and visited at 375.
 */

import { test, expect } from "../../fixtures/test";
import { auditPage } from "../../support/helpers/audit";
import { PUBLIC_PAGES, VIEWPORTS } from "../../support/inventory";

/** A representative page per kind of layout, rather than every page at every width. */
const SAMPLE = ["/", "/search?q=cafe", "/cafes-and-bakeries/cafes", "/cafes-and-bakeries/cafes/garden-cafe", "/areas/madhapur", "/pricing"];
const PAGES = PUBLIC_PAGES.filter((entry) => SAMPLE.includes(entry.path));

for (const [name, size] of Object.entries(VIEWPORTS)) {
  test.describe(`at ${name} (${size.width}px)`, () => {
    test.use({ viewport: size });

    for (const entry of PAGES) {
      test(`${entry.name} fits the screen`, async ({ visit, page }, testInfo) => {
        await visit(entry.path);
        await auditPage(page);

        const overflow = await page.evaluate(() => {
          const doc = document.documentElement;
          return { scrollWidth: doc.scrollWidth, clientWidth: doc.clientWidth };
        });

        // A screenshot of the whole page, kept for every width: this is the record of what the
        // site looked like, and the thing to look at when a layout question comes up later.
        await testInfo.attach(`${name}-${entry.name}.png`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: "image/png",
        });

        expect(
          overflow.scrollWidth,
          `${entry.path} is ${overflow.scrollWidth}px wide in a ${overflow.clientWidth}px viewport, so it scrolls sideways`,
        ).toBeLessThanOrEqual(overflow.clientWidth + 1);
      });
    }
  });
}

test.describe("at phone width", () => {
  test.use({ viewport: VIEWPORTS.phone });

  test("the header's controls are big enough to tap", async ({ visit, page }) => {
    await visit("/");

    const small = await page.evaluate(() => {
      const tooSmall: string[] = [];
      for (const element of Array.from(document.querySelectorAll("header a, header button"))) {
        const box = element.getBoundingClientRect();
        if (box.width === 0 || box.height === 0) continue; // hidden at this width: not a tap target
        if (box.width < 24 || box.height < 24) {
          tooSmall.push(`${element.tagName.toLowerCase()} "${(element.textContent ?? "").trim().slice(0, 30)}" is ${Math.round(box.width)}x${Math.round(box.height)}`);
        }
      }
      return tooSmall;
    });

    expect(small, `Controls in the header are smaller than 24px:\n${small.join("\n")}`).toHaveLength(0);
  });
});
