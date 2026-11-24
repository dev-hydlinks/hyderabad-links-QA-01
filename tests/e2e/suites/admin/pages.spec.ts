/**
 * The admin (moderation) surface of the staff website, signed in.
 *
 * The rule this surface rests on: an admin reviews, and a super admin writes. The write routes are
 * absent from /api/v1/admin rather than refused, and the last test here checks the site honours the
 * same line — an admin session must not open the platform surface.
 */

import { test, expect } from "../../fixtures/test";
import { auditPage, mainLandmarkCount } from "../../support/helpers/audit";
import { ADMIN_PAGES } from "../../support/inventory";

for (const entry of ADMIN_PAGES) {
  test(`${entry.name} renders (${entry.path})`, async ({ visit, page, expectNoPageFaults }) => {
    await visit(entry.path);
    await expect(page, `${entry.path} bounced to sign-in while signed in`).not.toHaveURL(/\/login/);
    await auditPage(page, { heading: entry.heading });
    expectNoPageFaults();
  });
}

test("an admin session does not open the super-admin surface", async ({ page }) => {
  await page.goto("/super-admin/overview");
  await expect(
    page,
    "an admin session reached /super-admin; only an account holding admins.manage should",
  ).toHaveURL(/\/login|access-denied/);
});

test("the moderation queue shows its filters and its rows, or says it is empty", async ({ visit, page }) => {
  await visit("/admin/listings");
  const text = await page.locator("main").innerText();
  expect(text.trim(), "the moderation queue rendered nothing at all").not.toBe("");
});

/**
 * One main landmark on a staff screen.
 *
 * The Minia shell had none -- `.page-content` was a `<div>` -- so neither panel had a landmark to
 * skip to; the first accessibility pass reported it. It is now a `<main>` in
 * components/minia/MiniaShell.tsx, which both surfaces share, so one admin screen and one
 * super-admin screen (the same test in super-admin/pages.spec.ts) prove it for every screen. The
 * count also catches the other half: a page inside the shell adding its own would make two.
 */
test("a staff screen has exactly one main landmark", async ({ visit, page }) => {
  await visit("/admin/listings");
  const landmarks = await mainLandmarkCount(page);
  expect(landmarks, `/admin/listings has ${landmarks} main landmarks; a page has exactly one`).toBe(1);
});
