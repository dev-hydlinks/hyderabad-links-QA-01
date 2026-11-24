/**
 * Signing in as each of the four identities, through the real sign-in screens.
 *
 * Through the screens, not by planting a cookie: the cookie names, the OTP step and the MFA step
 * are the thing most likely to break, and a test that skipped them would still pass while sign-in
 * was broken. The cost is that these are the slowest helpers here, which is why the storage states
 * in tests/e2e/setup run them once per suite instead of once per test.
 *
 * Customer and owner are separate identities on the same site with separate cookies (decision
 * D56); admin and super admin are one sign-in page issuing two different tokens. All four are kept
 * apart on purpose — a helper that signed "a user" in would hide exactly the bug these tests exist
 * to find.
 *
 * **Why each step retries.** These forms are React server actions. Clicked before the page has
 * hydrated, the button submits natively, the server re-renders the same step, the element is
 * replaced under Playwright, and the click is lost — the first run of this file spent twenty
 * seconds watching `/login` navigate to itself. `advance()` therefore presses and waits for the
 * next step to appear, and presses again if it has not. It is not a sleep: it is the same thing a
 * person does when a button seems not to have worked.
 */

import { expect, type Locator, type Page } from "@playwright/test";
import { ACCOUNTS, MAIN_URL, MODE, STAFF_URL } from "../env";
import { totp } from "./totp";

/** The six digits the authenticator would be showing. Mock mode takes any six. */
function staffCode(secret: string): string {
  if (secret) return totp(secret);
  if (MODE === "mock") return "123456";
  throw new Error(
    "Staff sign-in in live mode needs the account's authenticator secret. " +
      "Set HL_ADMIN_TOTP_SECRET (and HL_SUPER_ADMIN_TOTP_SECRET) to the base32 secret the account enrolled with.",
  );
}

/**
 * Presses `button` until `nextStep` appears. `fill` is re-run before each attempt, because a
 * re-rendered form comes back empty.
 */
async function advance(
  page: Page,
  what: string,
  fill: () => Promise<void>,
  button: Locator,
  nextStep: Locator,
  attempts = 3,
): Promise<void> {
  /* Wait for the page to finish loading before the first press: a click that lands before React has
     hydrated submits the form natively, and the native submit is what loses the step. */
  await page.waitForLoadState("load").catch(() => undefined);

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    await fill();
    await button.click({ timeout: 20_000 }).catch(() => undefined);
    try {
      /* Generous, because under `next dev` the first run of a server action compiles it. A sign-in
         that takes twenty seconds once is slow, not broken. */
      await nextStep.waitFor({ state: "visible", timeout: 30_000 });
      return;
    } catch {
      if (attempt === attempts) break;
      // Still on the same step. Give the page a moment to finish whatever it was doing, then retry.
      await page.waitForLoadState("domcontentloaded").catch(() => undefined);
    }
  }
  throw new Error(
    `Sign-in did not get past "${what}" after ${attempts} attempts. The page is at ${page.url()}. ` +
      `Either the form is broken or the step after it never appeared.`,
  );
}

/** Phone OTP sign-in on the main site. `tab` picks the identity, exactly as the screen does. */
async function signInWithOtp(
  page: Page,
  tab: "business" | "user",
  account: { phone: string; otp: string },
  landsOn: RegExp,
): Promise<void> {
  const next = tab === "business" ? "/account" : "/my";
  await page.goto(`${MAIN_URL}/login?tab=${tab}&next=${encodeURIComponent(next)}`);

  const phone = page.getByLabel("Mobile number");
  const code = page.getByLabel(/6-digit code/i);

  await advance(
    page,
    "asking for a code",
    async () => phone.fill(account.phone),
    page.getByRole("button", { name: /send code/i }),
    code,
  );

  await code.fill(account.otp);
  await page.getByRole("button", { name: /verify and sign in/i }).click();

  await expect(page, `Signing in as ${tab} did not land on ${landsOn}`).toHaveURL(landsOn, { timeout: 30_000 });
}

export async function signInAsOwner(page: Page): Promise<void> {
  await signInWithOtp(page, "business", ACCOUNTS.owner, /\/(account|onboarding)/);
}

export async function signInAsCustomer(page: Page): Promise<void> {
  await signInWithOtp(page, "user", ACCOUNTS.customer, /\/my/);
}

/** Password, then authenticator, on the one staff sign-in page. */
async function signInStaff(
  page: Page,
  tab: "admin" | "super",
  account: { email: string; password: string; totpSecret: string },
  landsOn: RegExp,
): Promise<void> {
  const next = tab === "super" ? "/super-admin/overview" : "/admin/listings";
  await page.goto(`${STAFF_URL}/login?tab=${tab}&next=${encodeURIComponent(next)}`);

  const code = page.locator("#code");

  await advance(
    page,
    "the password step",
    async () => {
      await page.locator("#email").fill(account.email);
      await page.locator("#password").fill(account.password);
    },
    page.getByRole("button", { name: "Continue" }),
    code,
  );

  await code.fill(staffCode(account.totpSecret));
  // "Sign in" on the authenticator step, "Confirm and sign in" when the account is enrolling.
  await page.getByRole("button", { name: /^(Sign in|Confirm and sign in)$/ }).click();

  await expect(page, `Signing in as ${tab} did not land on ${landsOn}`).toHaveURL(landsOn, { timeout: 30_000 });
}

export async function signInAsAdmin(page: Page): Promise<void> {
  await signInStaff(page, "admin", ACCOUNTS.admin, /\/admin(\/|$)/);
}

export async function signInAsSuperAdmin(page: Page): Promise<void> {
  await signInStaff(page, "super", ACCOUNTS.superAdmin, /\/super-admin(\/|$)/);
}
