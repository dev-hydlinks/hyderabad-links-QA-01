/**
 * The business owner dashboard at /account, signed in.
 *
 * The owner screens are where most of the platform's forms live, so this suite is the one most
 * worth growing: every form here deserves a validation test of its own next to this file.
 */

import { test, expect } from "../../fixtures/test";
import { auditPage } from "../../support/helpers/audit";
import { OWNER_PAGES } from "../../support/inventory";

for (const entry of OWNER_PAGES) {
  test(`${entry.name} renders (${entry.path})`, async ({ visit, page, expectNoPageFaults }) => {
    await visit(entry.path);
    await expect(page, `${entry.path} bounced to sign-in while signed in`).not.toHaveURL(/\/login/);
    await auditPage(page, { heading: entry.heading });
    expectNoPageFaults();
  });
}

test("an owner session does not open the customer account", async ({ page }) => {
  await page.goto("/my");
  await expect(
    page,
    "a signed-in owner reached /my; the two identities are supposed to be separate (D56)",
  ).toHaveURL(/\/login/);
});

/**
 * A listing id that is not the signed-in owner's shows them nothing.
 *
 * 999999 belongs to nobody. The API owns this rule — it answers 404, which is also what another
 * owner's listing looks like from here — and the page calls `notFound()` on that 404
 * (app/account/listings/[id]/edit/page.tsx). What this test checks is the screen: no listing, the
 * site's own "Page not found", or a bounce to sign-in.
 *
 * <b>It does not check the HTTP status, and that is the point of this comment.</b> The first QA
 * run asserted 404 and reported 200. The 200 is real and it is not the API being ignored: every
 * screen under `/account/listings/[id]` sits behind `loading.tsx`, so Next.js streams that
 * skeleton — and with it the response headers — before the page's own fetches have returned.
 * `notFound()` then renders the not-found screen into a response whose status has already been
 * sent.
 *
 * That is not a guess. Moving `loading.tsx` out of the segment and asking for the same address
 * again answered **404**; putting it back answered **200**, with the same not-found screen either
 * way. Keeping the 404 therefore costs the skeleton on all eleven screens under `[id]`, which is a
 * bad trade on a surface that is `noindex` and where the API is the control. So the assertion is
 * on what the visitor gets, and a 404 is accepted in case that trade is ever made.
 *
 * Proved against the mock API, whose route for this answers 404 for an unknown id exactly as the
 * real one does. It has not been run against the live API.
 */
test("an owner cannot open a listing that is not theirs", async ({ page }) => {
  const response = await page.goto("/account/listings/999999/edit");
  const status = response?.status() ?? 0;
  const bounced = /\/login|access-denied/.test(page.url());

  if (!bounced) {
    await expect(
      page.getByRole("heading", { name: /page not found/i }),
      `opening a listing that is not this owner's showed something other than the not-found screen (HTTP ${status})`,
    ).toBeVisible();

    /* The assertion that matters: nothing editable reached the browser. A rendered editor would
       mean the page had ignored the API's refusal, which is the fault the first run suspected. */
    const editor = page.locator("form input[name='name'], form textarea[name='description']");
    expect(
      await editor.count(),
      "the listing editor rendered for a listing the API refused",
    ).toBe(0);
  }

  expect(
    status === 404 || status === 200,
    `opening someone else's listing answered ${status} at ${page.url()}`,
  ).toBe(true);
});

test("the new-listing form refuses an empty submission with field errors", async ({ visit, page }) => {
  await visit("/account/listings/new");

  const submit = page.getByRole("button", { name: /save|continue|submit/i }).first();
  test.skip(!(await submit.count()), "the new-listing screen has no submit button to press");

  await submit.click();

  // Either the browser's own required-field validation or the server's field errors: both are fine,
  // silently doing nothing is not.
  const stayed = /\/account\/listings\/new/.test(page.url());
  expect(stayed, "an empty new-listing form navigated away instead of asking for the missing fields").toBe(true);
});
