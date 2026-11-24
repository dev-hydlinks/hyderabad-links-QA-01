/**
 * Runs once before the whole suite.
 *
 * It does two things, and the first one is not cosmetic:
 *
 * **It clears each website's fetch cache in mock mode.** The websites ask the API with
 * `next: { revalidate: n }`, and `next dev` honours that by keeping the answer — in memory and in
 * `.next/cache/fetch-cache` — for up to ten minutes. Change a fixture, re-run, and the pages serve
 * yesterday's data while the mock sits there unasked. That is the single most confusing failure
 * this harness can produce (it reported broken images from a fixture that no longer existed), so
 * the cache goes before every run. It is a build cache: deleting it costs a recompile, nothing more.
 *
 * **It prints what the run is pointed at.** Every report should start by saying which mode and
 * which hosts, because "it passed" means nothing without that.
 *
 * **It compiles the two sign-in screens before any test is timed.** `next dev` builds a route the
 * first time it is asked for, and with two dev servers competing that first build of /login has
 * taken well over a minute on a cold cache. The first thing every signed-in project does is sign
 * in, so that minute landed inside a test's 90-second budget: four projects in one run and both
 * sign-ins timed out, while the same two passed in 4 and 2 seconds when run on their own.
 * Requesting the page here moves the compile outside every test's clock. It is a GET of a public
 * page — it signs nothing in and asserts nothing, so no authentication test is weakened by it.
 */

import { rmSync } from "node:fs";
import { resolve } from "node:path";
import { API_URL, MAIN_URL, MODE, REPORT_DIR, STAFF_URL } from "./env";

export default async function globalSetup(): Promise<void> {
  const repoRoot = resolve(__dirname, "../../..");

  console.log("");
  console.log(`  HYDERABAD LINKS end-to-end tests — ${MODE} mode`);
  console.log(`    main website:  ${MAIN_URL}`);
  console.log(`    staff website: ${STAFF_URL}`);
  console.log(`    API:           ${API_URL}${MODE === "mock" ? "  (fixtures, not the real API)" : ""}`);
  console.log("");

  if (MODE === "mock") {
    for (const app of ["main-website", "staff-website"]) {
      rmSync(resolve(repoRoot, "apps", app, ".next/cache/fetch-cache"), { recursive: true, force: true });
    }
  }

  /* The list of endpoints the mock had no fixture for is per-run, not cumulative: an old line would
     read as a gap that is still there. */
  rmSync(resolve(REPORT_DIR, "mock-api-misses.jsonl"), { force: true });

  await warmUp([`${MAIN_URL}/login`, `${STAFF_URL}/login`]);
}

/**
 * Asks for each page once, so `next dev` compiles it off the clock.
 *
 * Deliberately forgiving: a warm-up that failed the run would be a new way for the harness to
 * break, and the pages are about to be asked for again by a test that does assert on them. The
 * two-minute ceiling is the same order as the webServer start-up budget, because it is the same
 * work — a first Turbopack build of a route and everything it imports.
 */
async function warmUp(urls: string[]): Promise<void> {
  const started = Date.now();
  await Promise.all(
    urls.map(async (url) => {
      try {
        await fetch(url, { signal: AbortSignal.timeout(120_000) });
      } catch {
        // Not fatal: the test that needs this page will report it far better than this would.
      }
    }),
  );
  console.log(`    (sign-in screens compiled in ${Math.round((Date.now() - started) / 1000)}s)`);
  console.log("");
}
