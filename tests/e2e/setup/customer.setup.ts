/**
 * Signs a customer in once and saves the cookie jar for the `customer` project.
 *
 * It runs as a test so a failure here is reported as a failure — "could not sign in" is itself one
 * of the most valuable results this suite can produce.
 */

import { test as setup } from "@playwright/test";
import { AUTH_DIR } from "../support/env";
import { signInAsCustomer } from "../support/helpers/sign-in";

setup("sign in as a customer", async ({ page }) => {
  await signInAsCustomer(page);
  await page.context().storageState({ path: `${AUTH_DIR}/customer.json` });
});
