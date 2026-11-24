/** Signs a business owner in once and saves the cookie jar for the `owner` project. */

import { test as setup } from "@playwright/test";
import { AUTH_DIR } from "../support/env";
import { signInAsOwner } from "../support/helpers/sign-in";

setup("sign in as a business owner", async ({ page }) => {
  await signInAsOwner(page);
  await page.context().storageState({ path: `${AUTH_DIR}/owner.json` });
});
