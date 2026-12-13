import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The admin dashboard: a real page, counting real rows, through the API this surface already has.
 *
 * The admin surface had no dashboard. `/admin` was a single `redirect("/admin/listings")` and the
 * sidebar's Dashboard row pointed at it, so pressing Dashboard on the queue reloaded the queue --
 * reported twice (QA_STATUS 31o), and the row was removed in 31s because there was nothing for it
 * to open. `/admin/overview` is what it opens now.
 *
 * Three things this guards, none of which a type or a build can:
 *
 *   1. **no figure is invented.** Every count comes from `/api/v1/admin/listings` or
 *      `/api/v1/admin/listing-changes` -- the endpoints the Listings screens already use, with the
 *      same permissions -- and nothing was added to the API for this page. A hardcoded number, a
 *      second count written in SQL, or a call to the super-admin surface all fail here.
 *   2. **every card opens what it counted**, built through `listingFilterHref`, the same function
 *      the filter tabs use.
 *   3. **the super-admin dashboard is untouched**: it keeps its own endpoint, and this page does not
 *      import anything of its surface's.
 *
 * What each tile counts, and how the page lays them out, is asserted against the real modules in
 * `apps/staff-website/src/lib/admin-dashboard.test.mts`.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const staffSrc = join(root, "apps", "staff-website", "src");
const api = join(root, "backend", "BusinessDirectory.Api");

const read = (...parts) => readFileSync(join(...parts), "utf8");

/** Comments stripped, so a file's prose cannot satisfy a search about its code. */
const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const page = code(read(staffSrc, "app", "admin", "overview", "page.tsx"));
const tiles = code(read(staffSrc, "lib", "admin-dashboard.ts"));
const client = code(read(staffSrc, "lib", "admin-api.ts"));

test("the dashboard is a route on the admin surface, inside the admin shell", () => {
  const dir = join(staffSrc, "app", "admin", "overview");
  assert.ok(existsSync(join(dir, "page.tsx")), "/admin/overview has no page");
  /* A layout rather than chrome inside the page, which is what every other admin section does --
     and a screen that wraps itself in its own shell is the thing 31p had to undo on fourteen of
     them. */
  assert.match(code(read(dir, "layout.tsx")), /AdminChrome/);
  assert.ok(
    !/SuperAdminChrome/.test(code(read(dir, "layout.tsx"))),
    "the admin dashboard draws the super-admin shell",
  );
});

test("the sidebar offers it, and it is the first row", () => {
  const nav = code(read(staffSrc, "components", "minia", "nav.ts"));
  const block = nav.slice(nav.indexOf("export const ADMIN_NAV"), nav.indexOf("\n];", nav.indexOf("export const ADMIN_NAV")));
  assert.match(block, /label: "Dashboard", href: "\/admin\/overview"/);
  // First, as on the super-admin menu: it is where the surface starts.
  assert.match(block.trimStart(), /^export const ADMIN_NAV[\s\S]*?=\s*\[\s*\{ label: "Dashboard"/);
});

test("every figure comes from the endpoints this surface already has", () => {
  /* `getQueue` is `/api/v1/admin/listings` and `listListingChanges` is
     `/api/v1/admin/listing-changes`: the same two the Listings page and the staged-edit screen
     call, with the same `listings.view` and `listings.review` behind them. */
  assert.match(page, /getQueue\(/);
  assert.match(page, /listListingChanges\("pending_review"\)/);
  assert.match(client, /authed<QueuePage>\(`\/api\/v1\/admin\/listings\?/);
  assert.match(client, /"\/api\/v1\/admin\/listing-changes"/);

  // Nothing was added to the API for this page, and nothing here counts rows for itself.
  assert.ok(
    !/\/api\/v1\/admin\/(overview|dashboard|stats|counts)/.test(client + page),
    "a dashboard endpoint was added; the figures are supposed to be the queue's own totals",
  );
  for (const forbidden of ["SELECT", "COUNT(", "COUNT_BIG"]) {
    assert.ok(!page.includes(forbidden), `the page writes its own ${forbidden}`);
  }
});

test("no count is hardcoded", () => {
  /* Every figure rendered is `results.get(...)` or an array length, never a literal. The specific
     failure this prevents is a placeholder number left in during layout work, which looks right in
     every screenshot and is wrong on every visit. */
  assert.match(page, /value=\{results\.get\(tile\.key\)\?\.total \?\? "—"\}/);
  assert.ok(
    !/value=\{\s*\d/.test(page) && !/value="\d/.test(page),
    "a StatCard is given a literal figure",
  );
  // A failed count shows a dash and says why; it must not fall back to zero.
  assert.ok(!/total \?\? 0/.test(page), "an uncountable figure reads as zero");
  assert.match(page, /total: null, items: \[\], message: result\.message/);
});

test("the counts are counts, not pages of rows", () => {
  /* `pageSize` reaches the endpoint, so a tile over 4,000 listings transfers one row rather than
     twenty. The three tiles that also feed a list ask for five, and the API clamps at 50 anyway. */
  assert.match(client, /if \(pageSize\) query\.set\("pageSize", String\(pageSize\)\)/);
  assert.match(page, /tile\.sample \?\? 1/);
  assert.match(tiles, /SAMPLE_SIZE = 5/);
});

test("the requests are driven by the tile list, so a card cannot show another filter's figure", () => {
  assert.match(page, /DASHBOARD_TILES\.filter\(\(tile\) => tile\.status !== LISTING_CHANGES\)/);
  assert.match(page, /queueTiles\.map\(\(tile\) =>/);
  assert.match(page, /getQueue\(tile\.status, 1, tile\.plan as ListingPlan \| undefined, undefined, tile\.sample \?\? 1\)/);
  // All of them at once: nine sequential reads would be nine round trips end to end.
  assert.match(page, /await Promise\.all\(\[/);
});

test("each card links to the filter it counts, through the tabs' own builder", () => {
  assert.match(page, /from "@\/lib\/listing-tabs"/);
  assert.match(
    page,
    /listingFilterHref\(PATHS, \{ status: tile\.status, plan: tile\.plan \?\? "", q: "" \}, \{\}\)/,
  );
  assert.match(page, /href=\{hrefFor\(tile\)\}/);
  // Written-out hrefs are how a figure and its screen drift apart.
  assert.ok(
    !/href="\/admin\/listings\?status=/.test(page),
    "a card's address is written out rather than built",
  );
});

test("the page reuses the shared components rather than inventing its own", () => {
  for (const component of ["StatCard", "PageTitle", "StatusBadge", "EmptyState"]) {
    assert.ok(page.includes(component), `the dashboard does not use ${component}`);
  }
  /* StatCard is the super-admin dashboard's card as well, so it is deliberately not modified here:
     "keep the Super Admin dashboard unchanged" includes its appearance. */
  const card = read(staffSrc, "components", "minia", "StatCard.tsx");
  assert.match(card, /export function StatCard/);
  assert.match(card, /width = "col-xl-3 col-md-6 col-sm-6"/, "StatCard's default width changed");
});

test("it is responsive at every breakpoint, including the tables", () => {
  /* The three tile groups carry their own grid (asserted tile by tile in admin-dashboard.test.mts);
     what matters here is that nothing on the page is fixed-width and every table can scroll. */
  assert.match(page, /width=\{group\.width\}/);
  const tables = (page.match(/<table/g) ?? []).length;
  const responsive = (page.match(/table-responsive/g) ?? []).length;
  assert.equal(responsive, tables, `${tables} tables but ${responsive} are wrapped to scroll`);
  for (const stacking of ["col-12 col-xl-6", "col-12 col-md-6 col-xl-4"]) {
    assert.ok(page.includes(stacking), `the page is missing its ${stacking} column`);
  }
  assert.ok(!/style=\{\{ width: "\d/.test(page), "something on the page is a fixed pixel width");
});

test("the permissions are the API's own codes, and the page draws only what is held", () => {
  const permissions = read(api, "Auth", "AdminPermissions.cs");
  const used = [...tiles.matchAll(/"([a-z]+(?:\.[a-z]+)+)"/g)].map((m) => m[1]);
  assert.ok(used.length >= 5, "the dashboard names no permissions at all");
  for (const permission of new Set(used)) {
    assert.ok(
      permissions.includes(`"${permission}"`),
      `${permission} is not a permission the API knows`,
    );
  }
  assert.match(page, /allowed\(group\.tiles, permissions\)/);
  assert.match(page, /allowed\(QUICK_LINKS, permissions\)/);
  assert.match(page, /PERMISSION_REVIEW_CHANGES/);
});

test("every quick link goes to a screen that exists", () => {
  /* Eight redirects once pointed at nothing (check-staff-redirects), which is the same mistake in
     another shape: a dashboard full of buttons is worth less than none if one of them 404s. */
  const appDir = join(staffSrc, "app");
  const resolve = (href) => {
    let dir = appDir;
    for (const segment of href.split("?")[0].split("/").filter(Boolean)) {
      const literal = join(dir, segment);
      if (existsSync(literal) && statSync(literal).isDirectory()) {
        dir = literal;
        continue;
      }
      const dynamic = readdirSync(dir).find((entry) => /^\[.+]$/.test(entry));
      if (!dynamic) return false;
      dir = join(dir, dynamic);
    }
    return existsSync(join(dir, "page.tsx"));
  };

  const hrefs = [...tiles.matchAll(/href: "([^"]+)"/g)].map((m) => m[1]);
  assert.ok(hrefs.length >= 6, "the quick links are gone");
  for (const href of hrefs) {
    assert.ok(resolve(href), `${href} is a dead link`);
  }
});

test("the super-admin dashboard is untouched by this page", () => {
  // Its own endpoint, its own permission, its own shell. This page borrows none of them.
  const superOverview = code(read(staffSrc, "app", "super-admin", "overview", "page.tsx"));
  assert.match(superOverview, /getOverview\(\)/);
  assert.match(superOverview, /SuperAdminChrome/);
  assert.ok(
    !/super-admin/.test(page),
    "the admin dashboard reaches into the super-admin surface",
  );
  assert.ok(
    !/super-admin-api/.test(page + tiles),
    "the admin dashboard uses the super-admin client",
  );
});

test("the dashboard says what its figures are, rather than leaving a bare number", () => {
  /* Every group states in a sentence what it counts, which is the difference between a dashboard
     and a wall of numbers -- and the queue's order is stated because it is not the obvious one:
     oldest first, first-come-first-served. */
  assert.match(tiles, /description:/);
  assert.match(page, /\{group\.description\}/);
  assert.match(page, /waited longest, oldest first/);
  // And no tile claims to count anything the database does not record.
  for (const invented of ["visits", "Visits", "page views", "revenue", "Revenue"]) {
    assert.ok(!tiles.includes(invented), `there is a ${invented} tile, which nothing records`);
  }
});
