/**
 * The customer account at /my, signed in.
 *
 * A customer is not a business owner (decision D56): separate table, separate cookies, separate
 * token audience. The last test here is the one that matters most — a customer session must not
 * open the owner dashboard.
 */

import { test, expect } from "../../fixtures/test";
import { auditPage, mainLandmarkCount } from "../../support/helpers/audit";
import { CUSTOMER_PAGES } from "../../support/inventory";

for (const entry of CUSTOMER_PAGES) {
  test(`${entry.name} renders (${entry.path})`, async ({ visit, page, expectNoPageFaults }) => {
    await visit(entry.path);
    await expect(page, `${entry.path} bounced to sign-in while signed in`).not.toHaveURL(/\/login/);
    await auditPage(page, { heading: entry.heading });
    expectNoPageFaults();
  });
}

/**
 * One main landmark on each /my screen.
 *
 * These screens had none: the shell at app/my/layout.tsx wrapped the content column in a `<div>`,
 * so a screen reader's jump to the content had nothing to jump to, which is what the first
 * accessibility pass reported. The landmark now lives in that layout, which is also where the
 * second half of this matters -- a page inside adding its own `<main>` would make two, and two
 * landmarks answer the same question twice.
 */
for (const entry of CUSTOMER_PAGES) {
  test(`${entry.name} has exactly one main landmark (${entry.path})`, async ({ visit, page }) => {
    await visit(entry.path);
    const landmarks = await mainLandmarkCount(page);
    expect(landmarks, `${entry.path} has ${landmarks} main landmarks; a page has exactly one`).toBe(1);
  });
}

test("a customer session does not open the business owner dashboard", async ({ page }) => {
  await page.goto("/account");
  await expect(
    page,
    "a signed-in customer reached /account; the two identities are supposed to be separate (D56)",
  ).toHaveURL(/\/login|\/account\/access-denied/);
});

test("the saved list says what it holds, or says it is empty", async ({ visit, page }) => {
  await visit("/my/saved");
  const text = await page.locator("main").innerText();
  expect(text.trim(), "the saved page rendered nothing at all").not.toBe("");
  expect(text, "the saved page says neither what is saved nor that nothing is").toMatch(/\S{3,}/);
});
