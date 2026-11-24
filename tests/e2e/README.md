# End-to-end tests (Playwright)

Browser tests for the whole platform: the public directory, the customer account, the business
owner dashboard, both staff surfaces, the API's own rules, and cross-role journeys.

```powershell
npm run test:e2e           # everything that can run with no database (mock mode)
npm run test:e2e:report    # open the HTML report from the last run
```

The first run also needs the browser, once:

```powershell
npm run test:e2e:install   # downloads Chromium for Playwright
```

## Two modes, and the difference matters

| | `mock` (default) | `live` (`npm run test:e2e:live`) |
|---|---|---|
| What answers the websites | the fixture API in `support/mock-api` | the real API on a development database |
| Needs a database | no | yes |
| Needs secrets | no | `ConnectionStrings:Default` in user-secrets |
| Proves screens render, forms submit, sessions work | yes | yes |
| Proves a permission, an entitlement or a moderation decision | **no** | yes |

**Mock mode is a renderer, not a referee.** It serves fixtures shaped like the API's answers so
every screen can be walked on a machine with no SQL Server. It knows nothing about who may do
what — the one rule it does enforce is that a token from one realm is refused by another's routes,
because that is cheap and because getting it wrong is a real bug. Anything that is actually a rule
(an admin may not write, an owner may only touch their own listing, a lapsed plan hides media) is
`test.skip`ped in mock mode and runs in live mode, on purpose. A suite that passed against the mock
would otherwise report a rule as checked when nothing had checked it.

Live mode does **not** start the API, because the API needs a connection string from user-secrets:

```powershell
npm run dev:api                      # in one window, against a DEVELOPMENT database
npm run test:e2e:live                # in another
npm run test:e2e:live -- --project api
```

## These tests never run against production

`support/guard.ts` runs before a single browser starts and throws if any target is the live domain,
a Vercel deployment, the App Service or the database host. **No environment variable switches that
off.** A non-local target that is not on that list needs `HL_ALLOW_REMOTE_TARGET=1` to confirm it is
disposable. `suites/meta/guard.spec.ts` tests the guard itself; if it ever fails, fix the guard
rather than the test.

These tests sign in, submit forms and press buttons. Point them at a copy, never at anything
carrying real listings, accounts or payments.

## What to run

| Command | What it covers |
|---|---|
| `npm run test:e2e` | every project this mode can run |
| `npm run test:e2e:meta` | the inventory and the production guard — no browser, under five seconds |
| `npm run test:e2e:public` | the public directory: pages, search, SEO, responsive, accessibility |
| `npm run test:e2e:account` | the owner dashboard and the customer account |
| `npm run test:e2e:staff` | `/admin` and `/super-admin` |
| `npm run test:e2e:api` | the API's rules (live mode only — it skips otherwise) |
| `npm run test:e2e:explore` | the exploratory crawl |
| `npm run test:e2e:ui` | Playwright's UI mode, for writing tests |
| `npm run test:e2e:headed` | watch it happen in a real window |

Narrower still:

```powershell
npm run test:e2e -- --project public --grep "listing detail"
npm run test:e2e -- tests/e2e/suites/public/seo.spec.ts
npm run test:e2e -- --project owner --headed --workers 1
```

## Where everything is

```
playwright.config.ts   modes, projects, reporters, the servers to start
support/
  env.ts               every environment variable, resolved once
  guard.ts             the production guard
  global-setup.ts      prints the targets, clears the websites' fetch caches
  inventory.ts         EVERY PAGE ON THE PLATFORM, as a list
  run.mjs              the runner behind test:e2e:live (Windows has no VAR=x prefix)
  helpers/
    audit.ts           the checks every page gets
    console-noise.ts   which console messages are not faults, and why
    sign-in.ts         signing in as each of the four identities
    totp.ts            authenticator codes for staff sign-in in live mode
  mock-api/
    data.mjs           the fixture data
    routes.mjs         one entry per endpoint
    server.mjs         the server, and the record of what it had no fixture for
    start.mjs          run it by hand
fixtures/test.ts       the `test` every suite imports
setup/*.setup.ts       sign in once per identity, save the cookie jar
suites/
  meta/                the inventory and the guard
  public/              the public directory
  customer/  owner/    the two identities on the main site
  admin/  super-admin/ the two staff surfaces
  api/                 the API called directly (live mode)
  workflows/           journeys that need more than one identity (live mode)
  exploratory/         the crawl: find what no test was written for
reports/               git-ignored: HTML report, traces, screenshots, videos, JSON, JUnit
.auth/                 git-ignored: signed-in cookie jars. Treat as credentials
```

## Adding a test

**A new page.** Add a line to `support/inventory.ts`. It is picked up by the page audits for its
surface — rendering, title, heading, console errors, broken images — and, for a public page, by the
SEO and accessibility suites as well. `npm run test:e2e:meta` fails when a `page.tsx` exists with
no line in the inventory, so this cannot be forgotten quietly.

**A behaviour.** Put it in the suite for its surface, import `test` from `fixtures/test`, and use
`visit()` so a 5xx fails immediately with a clear message:

```ts
import { test, expect } from "../../fixtures/test";
import { auditPage } from "../../support/helpers/audit";

test("an owner can rename a listing", async ({ visit, page, expectNoPageFaults }) => {
  await visit("/account/listings/101/edit");
  await page.getByLabel(/business name/i).fill("New Name");
  await page.getByRole("button", { name: /save/i }).click();
  await expect(page.locator("body")).toContainText(/sent for review/i);
  expectNoPageFaults();
});
```

**A rule.** Anything about permissions or money belongs in `suites/api` or `suites/workflows`, with
`needsLive()` at the top so it skips rather than lies in mock mode.

**A fixture.** Add the endpoint to `support/mock-api/routes.mjs` and its data to `data.mjs`. Copy
the shape from the type the website consumes (`apps/main-website/src/lib/types.ts`,
`owner-api.ts`, `customer-api.ts`, `apps/staff-website/src/lib/*-api.ts`) — that is what a page
breaks on.

### The missing-fixture list is the to-do list

Any endpoint the mock has no route for answers **501** with an explanation, and the request is
appended to `reports/mock-api-misses.jsonl`. After a run:

```powershell
Get-Content tests/e2e/reports/mock-api-misses.jsonl | ConvertFrom-Json |
  Select-Object method, path -Unique | Sort-Object path
```

Every line is a signed-in screen that cannot be rendered in mock mode yet. Add the fixture, or run
that suite in live mode.

The first run of this harness printed **48** of them. All 48 are fixtures now, so an empty file is
the expected state and a line in it is news: a screen reaching for something nobody has written
down. What is deliberately still missing is every **write** — approve, reject, suspend, grant,
feature, change a password. Those are decisions, and the next section says why the mock will not
make them.

## Things that will bite you

**The websites cache the API's answers.** Pages fetch with `next: { revalidate: n }`, and `next dev`
honours it in memory and in `.next/cache/fetch-cache`. Change a fixture, re-run, and the pages can
serve the previous answer while the mock sits there unasked — it reported broken images from a
fixture that no longer existed. `global-setup.ts` clears both fetch caches before every mock run for
this reason. If you ever see a result that cannot be true, that is the first thing to suspect.

**`reuseExistingServer` is on outside CI.** A dev server you already have on 3000 or 3001 is used as
it is, with whatever `API_BASE_URL` it was started with. Stop them if a run looks impossible.

**The default is `next dev`, not a production build.** Development React prints warnings a visitor
never sees, so `helpers/console-noise.ts` filters the known ones. To audit what the visitor actually
gets, build first and point the tests at the built servers:

```powershell
npm run build
npm run start -w apps/main-website     # one window
npm run start -w apps/staff-website    # another
npm run test:e2e                       # reuses them, because the ports answer
```

**One worker by default.** Two Next dev servers compiling pages on demand are the bottleneck, and
parallel workers turn a slow first compile into something that looks like flakiness. Raise it with
`--workers 4` once the pages are warm.

## Accounts and environment variables

Mock mode needs nothing: the defaults match the fixtures. Live mode needs accounts on the
development database.

| Variable | Default | What it is |
|---|---|---|
| `HL_MODE` | `mock` | `mock` or `live` |
| `HL_MAIN_URL` / `HL_STAFF_URL` | `http://localhost:3000` / `:3001` | the websites |
| `HL_API_URL` | `http://127.0.0.1:5080` | the API, in live mode |
| `MOCK_API_PORT` | `5099` | so a real API can keep 5080 |
| `HL_OWNER_PHONE` / `HL_CUSTOMER_PHONE` | fixture numbers | who to sign in as |
| `HL_OWNER_OTP` / `HL_CUSTOMER_OTP` | `123456` | needs `Auth:DummyOtpEnabled` in live mode |
| `HL_ADMIN_EMAIL` / `HL_ADMIN_PASSWORD` | fixture account | staff sign-in |
| `HL_ADMIN_TOTP_SECRET` | — | the base32 secret the account enrolled with. **Required in live mode** |
| `HL_SUPER_ADMIN_*` | the same, for the platform account | |
| `HL_CRAWL_MAX` | `40` | how far the exploratory crawl goes |
| `HL_ALLOW_REMOTE_TARGET` | unset | confirms a non-local, disposable target |

`Auth:DummyOtpEnabled` makes every OTP `123456`. It is an authentication bypass: development
machines only, and never on anything reachable from outside. Secrets go in the environment, never
in a file in this directory.

## What this does not do yet

- **No axe.** `helpers/audit.ts` checks the accessibility floor by hand — landmarks, one `h1`, a
  language, labelled fields, named controls, alt text. Adding `@axe-core/playwright` and calling it
  from `auditAccessibilityBasics` is the obvious next step when a full audit is wanted.
- **No visual baselines.** The responsive suite attaches a full-page screenshot at each width to the
  report, which is a record rather than a comparison. `toHaveScreenshot()` is the upgrade, and it
  needs the layouts to settle first or every run will be a diff.
- **The mock renders every screen; it decides nothing on any of them.** Every GET an authenticated
  screen makes has a fixture, so the owner, admin and platform surfaces all draw in mock mode. Not
  one of those answers is a ruling. `canWrite`, `permissions`, `paymentsAvailable`,
  `mustChangePassword`, `uploadsAvailable` and every allowance are set to whatever draws the whole
  screen, so a test can find every control — **reading a permission, an entitlement or a moderation
  outcome out of them proves nothing**. A test that needs one of those answered belongs in
  `suites/api` or `suites/workflows`, in live mode, where the API is the one answering.
- **Nothing tests payment, uploads, SMS or email.** None of them is configured; every one answers
  503 by design. There is nothing to test until a provider exists.
