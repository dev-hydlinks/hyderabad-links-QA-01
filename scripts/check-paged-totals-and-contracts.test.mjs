import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { blankNonCode } from "./check-sql-columns.test.mjs";

/**
 * Four reported defects, pinned at the level CI can reach without a database.
 *
 * Each was found by probing the deployed QA environment, and each is the kind of thing that comes
 * back the next time somebody writes a paged query or changes a freshness value. The behaviour
 * itself is asserted against the running environment by the independent QA suite
 * (`hyderabad-links-qa-automation`); what is asserted here is the arrangement that produces it, so
 * a regression fails in CI rather than on a crawler's next visit.
 *
 * <b>D3 — a paged list reported `total: 0` for a page past the end.</b> `GET /public/blog?page=99`
 * answered `total: 0, totalPages: 0` while `page=1` answered `total: 1`. The cause is
 * `COUNT_BIG(*) OVER ()` carried on each row of the page: past the last page there are no rows, so
 * there is nothing to read the count off. A paging control built from that concludes the collection
 * is empty the moment a reader steps one page too far. The same pattern was in the super-admin
 * listing list and the super-admin owner list. The fix in all three is the shape the public search
 * and the moderation queue already used: count over the matched set in a subquery, and join
 * `(SELECT 1 AS one)` so there is always a row to carry it.
 *
 * <b>D2 — the anonymous report endpoint accepted reasons it does not publish.</b> It ran
 * `Trim().ToLowerInvariant()` *before* matching, so `OTHER` and `'spam '` were both accepted —
 * values `GET /public/report-reasons` does not offer and the form cannot produce. The route needs
 * no session, so anything it accepts can be submitted at volume, and each submission is a
 * moderation record a person has to action.
 *
 * <b>D4 — `/sitemap.xml` was uncacheable.</b> It declares `revalidate = 300`, but collected the
 * blog's URLs through a `no-store` read, and one uncached fetch opts a whole route out of the
 * full-route cache. The declared window therefore did nothing: the deployed sitemap answered
 * `max-age=0, must-revalidate` with `x-vercel-cache: MISS` every time, and cold that was 27–34
 * seconds — past the point a crawler waits.
 *
 * <b>N1 — comments named `?verified=1`.</b> The parameter binds as a boolean, so `verified=1` is a
 * 400 and `verified=true` is the working value. Nothing was broken; the comment would mislead the
 * next person to use the filter.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const apiDir = join(root, "backend", "BusinessDirectory.Api");
const mainSrc = join(root, "apps", "main-website", "src");

function walk(dir, test) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    if (entry === "obj" || entry === "bin" || entry === "node_modules" || entry === ".next") continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...walk(path, test));
    else if (test(entry)) out.push(path);
  }
  return out;
}

const csharp = walk(apiDir, (f) => f.endsWith(".cs"));
const web = walk(mainSrc, (f) => /\.tsx?$/.test(f));

// ------------------------------------------------------------- D3
test("the scan reads a believable number of files, so the rules below are not vacuous", () => {
  assert.ok(csharp.length > 60, `only ${csharp.length} C# files were walked`);
  assert.ok(web.length > 40, `only ${web.length} website files were walked`);
});

test("no paged query reads its total off the rows of the page", () => {
  /* `COUNT_BIG(*) OVER ()` is not wrong in itself -- it is wrong next to OFFSET/FETCH, where the
     page can be empty. Both appearing in one statement is the shape that fails, so that is what is
     looked for rather than the window function alone. */
  const offenders = [];
  for (const file of csharp) {
    const sql = blankNonCode(readFileSync(file, "utf8"));
    for (const m of sql.matchAll(/COUNT_BIG\s*\(\s*\*\s*\)\s*OVER\s*\(\s*\)/gi)) {
      // Look at the statement around it: a paged one has OFFSET ... FETCH NEXT.
      const window = sql.slice(Math.max(0, m.index - 4000), m.index + 4000);
      if (/OFFSET\s+@?\w+\s+ROWS\s+FETCH\s+NEXT/i.test(window)) {
        offenders.push(relative(root, file));
      }
    }
  }
  assert.deepEqual(
    [...new Set(offenders)],
    [],
    "a paged query carries its total on the page's rows, so a page past the end reports zero:\n  " +
      [...new Set(offenders)].join("\n  "),
  );
});

test("the three lists that had the defect now count over the matched set", () => {
  const expected = [
    ["Endpoints/BlogEndpoints.cs", 2],
    ["Endpoints/SuperAdminListingEndpoints.cs", 1],
    ["Endpoints/SuperAdminDirectoryEndpoints.cs", 1],
  ];
  for (const [file, times] of expected) {
    const sql = readFileSync(join(apiDir, file), "utf8");
    const counts = [...sql.matchAll(/\(SELECT COUNT_BIG\(\*\) FROM matched\)/g)].length;
    assert.equal(counts, times, `${file} should count over \`matched\` ${times} time(s), found ${counts}`);
    assert.match(
      sql,
      /FROM \(SELECT 1 AS one\) AS always_one_row/,
      `${file} must join a row that always exists, so an empty page still carries the total`,
    );
  }
});

// ------------------------------------------------------------- D2
test("a report reason is matched against the published set exactly", () => {
  const source = readFileSync(join(apiDir, "Endpoints", "ReportEndpoints.cs"), "utf8");

  // The published list and the validated list are the same array, by construction.
  assert.match(source, /MapGet\("\/report-reasons", \(\) => Results\.Ok\(Reasons\)\)/);
  assert.match(
    source,
    /!Reasons\.Contains\(reason, StringComparer\.Ordinal\)/,
    "the reason must be matched ordinally against Reasons",
  );
  assert.doesNotMatch(
    source,
    /request\.Reason\?\.Trim\(\)\.ToLowerInvariant\(\)/,
    "normalising before matching is the defect: it accepted OTHER and 'spam '",
  );
});

test("the website's own reason list is exactly the one the API publishes", () => {
  const api = readFileSync(join(apiDir, "Endpoints", "ReportEndpoints.cs"), "utf8");
  const fromApi = api
    .slice(api.indexOf("public static readonly string[] Reasons"))
    .match(/\[([^\]]+)\]/)[1]
    .match(/"([a-z_]+)"/g)
    .map((s) => s.replaceAll('"', ""));
  assert.ok(fromApi.length >= 6, `read only ${fromApi.length} published reasons`);

  const site = readFileSync(join(mainSrc, "lib", "api.ts"), "utf8");
  const fromSite = site
    .slice(site.indexOf("export const REPORT_REASONS"))
    .match(/\[([\s\S]*?)\] as const;/)[1]
    .match(/value: "([a-z_]+)"/g)
    .map((s) => s.replace(/value: "|"/g, ""));

  assert.deepEqual(
    fromSite,
    fromApi,
    "the form's values must be exactly the API's, now that the API matches them exactly",
  );
});

// ------------------------------------------------------------- D1
test("reviews for a listing that is not there are a 404, like every sibling route on that slug", () => {
  const source = readFileSync(join(apiDir, "Endpoints", "ReviewEndpoints.cs"), "utf8");
  const start = source.indexOf("private static async Task<IResult> GetPublicReviews(");
  assert.notEqual(start, -1, "GetPublicReviews has been renamed or removed");
  const body = source.slice(start, source.indexOf("private static string FirstNameOf", start));

  assert.match(
    body,
    /\(SELECT COUNT_BIG\(\*\) FROM target\) AS listing_exists/,
    "the query must report whether the listing existed, separately from how many reviews it has",
  );
  assert.match(body, /if \(!listingExists\)\s*\{\s*return Results\.NotFound\(\);/, "and answer 404 when it did not");

  // The sibling route it now agrees with.
  const reports = readFileSync(join(apiDir, "Endpoints", "ReportEndpoints.cs"), "utf8");
  assert.match(
    reports.slice(reports.indexOf("private static async Task<IResult> ReportListing(")),
    /Results\.NotFound\(\)/,
    "reporting a listing that does not exist is a 404; reviews must not disagree",
  );
});

// ------------------------------------------------------------- D4
test("nothing the sitemap reads is uncached, or its revalidate window does nothing", () => {
  const sitemap = readFileSync(join(mainSrc, "app", "sitemap.ts"), "utf8");
  assert.match(sitemap, /export const revalidate = 300;/);

  /* Every `getX(...)` the route awaits, checked against the freshness its definition uses. A
     "no-store" read anywhere in this route makes the whole route dynamic, which is the defect. */
  const api = readFileSync(join(mainSrc, "lib", "api.ts"), "utf8");
  /* Every `getX` the route names, however it is reached: `getSitemap` is awaited inside a
     `Promise.all`, not after an `await` of its own, so matching on `await` alone missed it. */
  const called = new Set([...sitemap.matchAll(/\b(get[A-Z]\w*)\(/g)].map((m) => m[1]));
  assert.ok(called.size >= 3, `expected the sitemap to read at least three sources, found ${[...called]}`);

  for (const name of called) {
    const at = api.indexOf(`export async function ${name}(`);
    if (at === -1) continue;   // defined in this file rather than the API client
    const body = api.slice(at, api.indexOf("\n}", at));
    assert.doesNotMatch(
      body,
      /"no-store"/,
      `${name} reads with no-store, which opts /sitemap.xml out of the full-route cache entirely`,
    );
  }
});

test("the sitemap's blog read is tagged, so publishing a post does not wait out the window", () => {
  const api = readFileSync(join(mainSrc, "lib", "api.ts"), "utf8");
  const at = api.indexOf("export async function getBlogPageForSitemap(");
  assert.notEqual(at, -1, "the sitemap's own blog read has been renamed or removed");
  assert.match(api.slice(at, api.indexOf("\n}", at)), /300, \[SITEMAP_TAG\]/);
});

test("the blog's own pages still read uncached, which is what no-store is for", () => {
  const api = readFileSync(join(mainSrc, "lib", "api.ts"), "utf8");
  for (const name of ["getBlogPage", "getBlogPost"]) {
    const at = api.indexOf(`export async function ${name}(`);
    assert.notEqual(at, -1, `${name} has been renamed or removed`);
    assert.match(
      api.slice(at, api.indexOf("\n}", at)),
      /"no-store"/,
      `${name} must stay uncached: a withdrawn post must stop being served on the next request`,
    );
  }
});

// ------------------------------------------------------------- N1
test("no comment names a query parameter value the binder rejects", () => {
  const offenders = [];
  for (const file of [...csharp, ...web]) {
    const source = readFileSync(file, "utf8");
    for (const line of source.split("\n")) {
      // `?verified=1` is a 400. A line that says so is the correction, not the defect.
      if (/[?&]verified=1\b/.test(line) && !/400|rejects|refuses|is a 400/.test(line)) {
        offenders.push(`${relative(root, file)}: ${line.trim()}`);
      }
    }
  }
  assert.deepEqual(offenders, [], `a comment names ?verified=1 without saying it is refused:\n  ${offenders.join("\n  ")}`);
});

test("the filter still binds as a boolean, which is why the comment had to change", () => {
  const source = readFileSync(join(apiDir, "Endpoints", "PublicSearchEndpoints.cs"), "utf8");
  assert.match(source, /bool\?\s+verified,/, "if this became a string, ?verified=1 would start working");
});
