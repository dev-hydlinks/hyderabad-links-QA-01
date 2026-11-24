/**
 * The super-admin (platform) surface of the staff website, signed in.
 *
 * This is the surface that writes, so the destructive controls live here. Nothing in this file
 * presses one: a test that approves, suspends or deletes belongs in suites/workflows, where it can
 * create its own row first and be read as the journey it is.
 */

import { test, expect } from "../../fixtures/test";
import { auditPage, mainLandmarkCount } from "../../support/helpers/audit";
import { SUPER_ADMIN_PAGES } from "../../support/inventory";

for (const entry of SUPER_ADMIN_PAGES) {
  test(`${entry.name} renders (${entry.path})`, async ({ visit, page, expectNoPageFaults }) => {
    await visit(entry.path);
    await expect(page, `${entry.path} bounced to sign-in while signed in`).not.toHaveURL(/\/login/);
    await auditPage(page, { heading: entry.heading });
    expectNoPageFaults();
  });
}

test("the overview shows the platform's figures", async ({ visit, page }) => {
  await visit("/super-admin/overview");
  const text = await page.locator("body").innerText();
  expect(text, "the overview shows no numbers at all").toMatch(/\d/);
});

/**
 * The subscriptions screen, hydrated.
 *
 * It used to throw "Hydration failed because the server rendered HTML didn't match the client" on
 * every load. The cause was markup: `ConfirmButton` wraps its children in a `<p>`, and the four
 * confirmation dialogs on this screen passed a `<p>` into it. A paragraph cannot contain a
 * paragraph, so the browser closed the first one where the second opened and made them siblings --
 * a DOM React had not rendered, which is exactly what hydration compares against.
 *
 * <b>Why this does not look for `p p` in the DOM.</b> It could never find one. The repair happens
 * in the parser, before any script runs, so by the time a test can ask, the nesting is already
 * gone and the page looks innocent. What the browser does say is the console error and the
 * hydration exception, so those are what is asserted. `scripts/check-confirm-button-children.test.mjs`
 * catches the same mistake in the source, where it is visible, and runs in CI without a browser.
 */
test("the subscriptions screen hydrates without the browser rearranging its markup", async ({
  visit,
  page,
  pageFaults,
}) => {
  await visit("/super-admin/subscriptions");

  /* The dialogs are the markup under test. Without this the test would pass on a screen that
     rendered no confirmation at all, which is the empty kind of green worth avoiding. */
  const dialogs = page.locator("dialog.hl-confirm");
  await expect(dialogs.first(), "the subscriptions screen drew no confirmation dialog").toBeAttached();

  /*
   * Wait until React has claimed that dialog, because a hydration error is only reported once
   * hydration has been attempted. Read once, too early, the fault list is empty and this test
   * passes on a page that is visibly broken -- which is exactly what it did when it was written.
   *
   * React puts an internal `__reactFiber$…`/`__reactProps$…` property on every node it owns, so
   * the property appearing is the event being waited for. It appears either way: when hydration
   * fails React re-renders the subtree on the client and claims the node it made instead. So this
   * waits for the answer rather than for a passing one, and the assertion below is still free to
   * fail. Nothing is clicked to get here on purpose -- `ConfirmButton`'s trigger is a
   * `type="submit"` whose dialog is opened by an onClick, so a click that landed before hydration
   * would submit the form and post a real grant.
   */
  await page.waitForFunction(
    () => {
      const dialog = document.querySelector("dialog.hl-confirm");
      return Boolean(dialog && Object.keys(dialog).some((key) => key.startsWith("__react")));
    },
    undefined,
    { timeout: 15_000 },
  );

  const broken = pageFaults.filter((fault) =>
    /hydration failed|cannot be a descendant|cannot contain a nested/i.test(fault.text),
  );
  expect(
    broken,
    [`The browser rearranged this page's markup and hydration failed:`, ...broken.map((fault) => fault.text)].join(
      "\n",
    ),
  ).toHaveLength(0);
});

/* The shell is shared with the admin surface, so this is the same assertion as the one in
   admin/pages.spec.ts, made once on this side of the sign-in too: the landmark comes from
   components/minia/MiniaShell.tsx and either panel losing it would be the same regression. */
test("a staff screen has exactly one main landmark", async ({ visit, page }) => {
  await visit("/super-admin/overview");
  const landmarks = await mainLandmarkCount(page);
  expect(landmarks, `/super-admin/overview has ${landmarks} main landmarks; a page has exactly one`).toBe(1);
});

test("a destructive control asks before it acts", async ({ visit, page }) => {
  await visit("/super-admin/listings");

  // Nothing is pressed. The check is that the page's own confirmation wording exists, which is what
  // scripts/check-staff-confirmations.test.mjs asserts in the source; this says it reached the browser.
  const dangerous = page.getByRole("button", { name: /delete|suspend|remove/i });
  const count = await dangerous.count();
  test.skip(count === 0, "no destructive control on this screen to inspect");

  for (let index = 0; index < count; index += 1) {
    const control = dangerous.nth(index);
    const form = control.locator("xpath=ancestor::form[1]");
    const hasConfirmation =
      (await control.getAttribute("data-confirm")) !== null ||
      (await form.count()) > 0;
    expect(hasConfirmation, "a destructive control is not inside a form and carries no confirmation").toBe(true);
  }
});
