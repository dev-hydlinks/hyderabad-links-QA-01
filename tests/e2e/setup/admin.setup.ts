/** Signs an admin in once (password, then authenticator) for the `admin` project. */

import { test as setup } from "@playwright/test";
import { AUTH_DIR } from "../support/env";
import { signInAsAdmin } from "../support/helpers/sign-in";

setup("sign in as an admin", async ({ page }) => {
  await signInAsAdmin(page);
  await page.context().storageState({ path: `${AUTH_DIR}/admin.json` });
});
