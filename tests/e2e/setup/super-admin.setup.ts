/**
 * Signs a super admin in once for the `super-admin` project.
 *
 * The same sign-in page as the admin above: what differs is that the API returns a super-admin
 * token only for an account holding `admins.manage`, and the site keeps it in its own cookie.
 */

import { test as setup } from "@playwright/test";
import { AUTH_DIR } from "../support/env";
import { signInAsSuperAdmin } from "../support/helpers/sign-in";

setup("sign in as a super admin", async ({ page }) => {
  await signInAsSuperAdmin(page);
  await page.context().storageState({ path: `${AUTH_DIR}/super-admin.json` });
});
