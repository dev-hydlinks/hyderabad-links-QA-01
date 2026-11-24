/**
 * Playwright for HYDERABAD LINKS.
 *
 * One config, two modes (see support/env.ts): `mock` starts the fixture API and needs nothing
 * installed; `live` runs against a real API on a development database and is the only mode in which
 * permissions, entitlement and moderation mean anything.
 *
 * The projects are the surfaces, so a run can be as narrow as the work:
 *
 *   npm run test:e2e                      everything this mode can do
 *   npm run test:e2e -- --project public   the public directory only
 *   npm run test:e2e:live -- --project api the API's own rules
 *
 * Each signed-in project depends on a setup project that signs in once and saves the cookie jar,
 * rather than signing in again per test. The four identities get four separate jars on purpose:
 * one of the things worth testing is that they cannot be mixed up.
 */

import { resolve } from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { API_URL, AUTH_DIR, MAIN_URL, MODE, MOCK_API_PORT, REPORT_DIR, STAFF_URL } from "./support/env";
import { assertSafeTargets } from "./support/guard";

// Before anything starts, and unconditionally: these tests write, so they never point at production.
assertSafeTargets({ "the main website": MAIN_URL, "the staff website": STAFF_URL, "the API": API_URL });

/* Playwright loads this file as CommonJS, so `__dirname` is the honest way to find the repository
   root; `import.meta.url` is not available here. */
const repoRoot = resolve(__dirname, "../..");

/**
 * Both websites read the API's address at runtime (see apps/main-website/src/lib/api-base.ts),
 * which is the whole reason one unmodified build can be pointed at a mock.
 */
const siteEnv: Record<string, string> = { API_BASE_URL: API_URL };

/** See the note beside the setup projects: a margin for a cold compile, not a looser test. */
const SETUP_TIMEOUT = 180_000;

const mockApiServer = {
  command: `node tests/e2e/support/mock-api/start.mjs --port ${MOCK_API_PORT}`,
  url: `http://127.0.0.1:${MOCK_API_PORT}/__mock/health`,
  cwd: repoRoot,
  reuseExistingServer: !process.env.CI,
  stdout: "pipe" as const,
  timeout: 30_000,
};

const mainSite = {
  command: "npm run dev -w apps/main-website",
  url: `${MAIN_URL}/health`,
  cwd: repoRoot,
  env: { ...siteEnv, SITE_URL: MAIN_URL },
  reuseExistingServer: !process.env.CI,
  stdout: "pipe" as const,
  timeout: 180_000,
};

const staffSite = {
  command: "npm run dev -w apps/staff-website",
  url: `${STAFF_URL}/health`,
  cwd: repoRoot,
  env: siteEnv,
  reuseExistingServer: !process.env.CI,
  stdout: "pipe" as const,
  timeout: 180_000,
};

export default defineConfig({
  testDir: "./suites",
  /* Clears the websites' fetch caches and prints what the run is pointed at. See global-setup.ts. */
  globalSetup: "./support/global-setup.ts",
  /* A page audit waits on a dev-mode first compile, which is slow and not a fault. */
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  /* One worker by default: two Next dev servers compiling pages on demand is the bottleneck, and
     parallel workers make a slow first render look like a flaky test. Raise it with --workers. */
  workers: process.env.CI ? 2 : 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,

  outputDir: `${REPORT_DIR}/artifacts`,
  reporter: [
    ["list"],
    ["html", { outputFolder: `${REPORT_DIR}/html`, open: "never" }],
    ["json", { outputFile: `${REPORT_DIR}/results.json` }],
    ["junit", { outputFile: `${REPORT_DIR}/junit.xml` }],
  ],

  use: {
    /* Everything a failure needs to be understood without re-running it. */
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    actionTimeout: 20_000,
    navigationTimeout: 60_000,
    ignoreHTTPSErrors: true,
    locale: "en-IN",
    timezoneId: "Asia/Kolkata",
    viewport: { width: 1280, height: 900 },
  },

  webServer: MODE === "mock" ? [mockApiServer, mainSite, staffSite] : [mainSite, staffSite],

  projects: [
    /* Not a browser project: it checks the inventory against the app directories. */
    {
      name: "meta",
      testDir: "./suites/meta",
    },

    {
      name: "api",
      testDir: "./suites/api",
      use: { baseURL: API_URL },
    },

    {
      name: "public",
      testDir: "./suites/public",
      use: { ...devices["Desktop Chrome"], baseURL: MAIN_URL },
    },

    {
      name: "exploratory",
      testDir: "./suites/exploratory",
      use: { ...devices["Desktop Chrome"], baseURL: MAIN_URL },
    },

    /* ---- signed-in surfaces. Each one signs in once, in its own setup project. ----
       The matchers are anchored to a path separator because an unanchored /admin\.setup\.ts/ also
       matches super-admin.setup.ts, which made the admin project sign a super admin in as well.

       `SETUP_TIMEOUT` is the one place a test gets longer than the 90 seconds above, and it is a
       margin rather than a budget: global-setup asks for both /login screens first, so the
       dev-server compile that used to land inside these tests is already paid for. It is here
       because the cost of being wrong is asymmetric -- a slow machine that overruns fails the
       setup and with it every test depending on it, and not one of those failures says anything
       about the product. Nothing inside the sign-in is relaxed: the steps, the waits and the
       assertions in support/helpers/sign-in.ts are exactly as they were. */
    { name: "setup-customer", testMatch: /[\\/]customer\.setup\.ts$/, testDir: "./setup", use: { baseURL: MAIN_URL }, timeout: SETUP_TIMEOUT },
    {
      name: "customer",
      testDir: "./suites/customer",
      dependencies: ["setup-customer"],
      use: { ...devices["Desktop Chrome"], baseURL: MAIN_URL, storageState: `${AUTH_DIR}/customer.json` },
    },

    { name: "setup-owner", testMatch: /[\\/]owner\.setup\.ts$/, testDir: "./setup", use: { baseURL: MAIN_URL }, timeout: SETUP_TIMEOUT },
    {
      name: "owner",
      testDir: "./suites/owner",
      dependencies: ["setup-owner"],
      use: { ...devices["Desktop Chrome"], baseURL: MAIN_URL, storageState: `${AUTH_DIR}/owner.json` },
    },

    { name: "setup-admin", testMatch: /[\\/]admin\.setup\.ts$/, testDir: "./setup", use: { baseURL: STAFF_URL }, timeout: SETUP_TIMEOUT },
    {
      name: "admin",
      testDir: "./suites/admin",
      dependencies: ["setup-admin"],
      use: { ...devices["Desktop Chrome"], baseURL: STAFF_URL, storageState: `${AUTH_DIR}/admin.json` },
    },

    {
      name: "setup-super-admin",
      testMatch: /[\\/]super-admin\.setup\.ts$/,
      testDir: "./setup",
      use: { baseURL: STAFF_URL },
      timeout: SETUP_TIMEOUT,
    },
    {
      name: "super-admin",
      testDir: "./suites/super-admin",
      dependencies: ["setup-super-admin"],
      use: { ...devices["Desktop Chrome"], baseURL: STAFF_URL, storageState: `${AUTH_DIR}/super-admin.json` },
    },

    /* Cross-role journeys: owner submits, admin reviews, the public page changes. These sign in
       themselves, because they need more than one identity in one test. */
    {
      name: "workflows",
      testDir: "./suites/workflows",
      use: { ...devices["Desktop Chrome"], baseURL: MAIN_URL },
    },
  ],
});
