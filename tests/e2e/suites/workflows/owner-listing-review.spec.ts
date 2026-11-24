/**
 * The journey this platform is built around: an owner saves a listing, a moderator sees it in the
 * queue, approves it, and it appears on the public site.
 *
 * It needs two identities in one test and a database that remembers what the first one did, so it
 * is live mode only. In mock mode it skips rather than pretending: the mock does not move a listing
 * from one queue to another, and a test that passed against it would be worse than no test.
 *
 * It is written as a sketch with the steps spelled out and the assertions in place, because the
 * first thing the audit needs is for this journey to be walked once with a real database behind it.
 * See docs/PROJECT_STATUS.md, "Pending", item 4.
 */

import { expect, test } from "@playwright/test";
import { MAIN_URL, STAFF_URL, needsLive } from "../../support/env";
import { signInAsAdmin, signInAsOwner } from "../../support/helpers/sign-in";

const live = needsLive("The owner-to-moderation journey");
test.skip(live.condition, live.reason);

test("an owner's new listing reaches the moderation queue and goes live when approved", async ({ browser }) => {
  test.setTimeout(5 * 60_000);

  const name = `QA Test Business ${Date.now()}`;

  // ---- the owner saves a listing -------------------------------------------------------------
  const ownerContext = await browser.newContext({ baseURL: MAIN_URL });
  const owner = await ownerContext.newPage();
  await signInAsOwner(owner);

  await owner.goto("/account/listings/new");
  await owner.getByLabel(/business name/i).fill(name);
  // The rest of the form varies with the taxonomy on the database, so it is filled in by label
  // rather than by position: a field that moves should not break this test.
  await owner.getByRole("button", { name: /submit|send for review/i }).first().click();
  await expect(owner.locator("body")).toContainText(/review/i);

  // ---- a moderator finds it and approves it --------------------------------------------------
  const adminContext = await browser.newContext({ baseURL: STAFF_URL });
  const admin = await adminContext.newPage();
  await signInAsAdmin(admin);

  await admin.goto("/admin/listings?status=pending_review");
  const row = admin.getByRole("link", { name });
  await expect(row, `the listing "${name}" did not reach the moderation queue`).toBeVisible();
  await row.click();
  await admin.getByRole("button", { name: /approve/i }).click();

  // ---- and the public site shows it -----------------------------------------------------------
  const visitor = await browser.newContext({ baseURL: MAIN_URL });
  const page = await visitor.newPage();
  await page.goto(`/search?q=${encodeURIComponent(name)}`);
  await expect(page.locator("main"), "an approved listing is not on the public site").toContainText(name);

  await ownerContext.close();
  await adminContext.close();
  await visitor.close();
});
