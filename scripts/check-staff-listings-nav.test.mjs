import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The Listings section, on both staff surfaces: one shape, described once.
 *
 * What was reported, and what this file holds in place:
 *
 *   - **the Listings menu row did nothing.** It was a group header and nothing else, so reaching
 *     every listing took two presses and the first of them was wasted. It opens All Listings now,
 *     and the three rows under it are Free Listings, Verified Listings and Listing Changes --
 *     exactly three, with no "All Listings" row repeating what the header does.
 *   - **Listing Changes sat under Reviews & Reports**, two groups away from the listings it is
 *     about, and on both surfaces. It is in the Listings group now, once per menu.
 *   - **the admin Dashboard button did nothing.** `/admin` is a single `redirect("/admin/listings")`
 *     -- there is no admin dashboard -- so the row could only ever land on the moderation queue, and
 *     pressing it on that queue redirected to the page already open. The row is gone; the super
 *     surface keeps its own Dashboard, because `/super-admin/overview` is a real page.
 *   - **the two Listings pages asked the same question differently.** The admin queue had two rows
 *     of filter tabs; the super-admin directory had two `<select>` boxes with different labels.
 *     Both draw their rows from `lib/listing-tabs.ts` now.
 *
 * The behaviour of the tabs themselves -- what survives a filter change and what does not -- is
 * asserted against the real functions in `apps/staff-website/src/lib/listing-tabs.test.mts`, and
 * which sidebar row is marked in `staff-nav.test.mts`. This file is about the structure those
 * functions are wired into, which types alone cannot check.
 */

const here = dirname(fileURLToPath(import.meta.url));
const staffSrc = join(here, "..", "apps", "staff-website", "src");
const api = join(here, "..", "backend", "BusinessDirectory.Api");

const read = (...parts) => readFileSync(join(...parts), "utf8");

/** Comments stripped before any scan, so a file's prose cannot satisfy a search about its code. */
const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const nav = code(read(staffSrc, "components", "minia", "nav.ts"));
const sidebar = code(read(staffSrc, "components", "minia", "SidebarMenu.tsx"));
const adminListings = code(read(staffSrc, "app", "admin", "listings", "ModerationQueueScreen.tsx"));
const superListings = code(read(staffSrc, "app", "super-admin", "listings", "page.tsx"));
const changesScreen = code(
  read(staffSrc, "app", "admin", "listing-changes", "ListingChangesScreen.tsx"),
);
const tabsLib = code(read(staffSrc, "lib", "listing-tabs.ts"));

/** One exported nav array's source, from its declaration to the line that closes it. */
function navBlock(name) {
  const start = nav.indexOf(`export const ${name}`);
  assert.notEqual(start, -1, `${name} is not exported from nav.ts`);
  const end = nav.indexOf("\n];", start);
  assert.notEqual(end, -1, `${name} has no end`);
  return nav.slice(start, end);
}

/** The `{ ... }` of one top-level group of a nav array, found by its label. */
function groupBlock(name, label) {
  const block = navBlock(name);
  const start = block.indexOf(`label: "${label}"`);
  assert.notEqual(start, -1, `${name} has no ${label} row`);
  const children = block.indexOf("children: [", start);
  assert.notEqual(children, -1, `${name}'s ${label} row has no children`);
  const end = block.indexOf("\n    ],", children);
  assert.notEqual(end, -1, `${name}'s ${label} group has no end`);
  return block.slice(start, end);
}

/** The labels of a group's rows, in order. */
const childLabels = (name, label) =>
  [...groupBlock(name, label).matchAll(/\{\s*label: "([^"]+)"/g)].map((m) => m[1]);

const SURFACES = [
  { nav: "ADMIN_NAV", prefix: "/admin", changes: "/admin/listing-changes" },
  { nav: "SUPER_ADMIN_NAV", prefix: "/super-admin", changes: "/super-admin/listing-changes" },
];

test("the Listings row opens All Listings on both surfaces", () => {
  for (const { nav: name, prefix } of SURFACES) {
    const group = groupBlock(name, "Listings");
    /* The header's own href, which is the first one in the group. `status=all` is asked for
       explicitly rather than left off: the admin queue defaults to the review queue, and the page
       marks the All tab from what the address says. */
    assert.match(
      group,
      new RegExp(`href: \`${prefix}/listings\\?status=\\$\\{ALL\\}\``),
      `${name}'s Listings row does not open ${prefix}/listings?status=all`,
    );
  }
});

test("the Listings group holds exactly Free, Verified and Listing Changes", () => {
  for (const { nav: name } of SURFACES) {
    assert.deepEqual(
      childLabels(name, "Listings"),
      ["Free Listings", "Verified Listings", "Listing Changes"],
      `${name}'s Listings group is not the three rows it should be`,
    );
  }
});

test("no 'All Listings' row repeats what the Listings row itself does", () => {
  // Two rows at one address: one of them is decoration, and nobody can tell which.
  assert.ok(!nav.includes('label: "All Listings"'), "the All Listings row is back");
});

test("Listing Changes is in the Listings group, once per menu", () => {
  for (const { nav: name, changes } of SURFACES) {
    const block = navBlock(name);
    const rows = [...block.matchAll(/label: "Listing Changes"/g)].length;
    assert.equal(rows, 1, `${name} lists Listing Changes ${rows} times`);
    assert.ok(
      groupBlock(name, "Listings").includes(`href: "${changes}"`),
      `${name} does not offer Listing Changes under Listings`,
    );
  }
});

test("Listing Changes is gated on the permission the API checks", () => {
  /* `listings.review`, the same as the listing queue: it is the same judgement about the same
     content (S0031). The API checks it again on every request; this only decides what is drawn. */
  for (const { nav: name } of SURFACES) {
    assert.match(
      groupBlock(name, "Listings"),
      /label: "Listing Changes", href: "[^"]+", permission: PERM\.listingsReview/,
      `${name}'s Listing Changes row is not gated on listings.review`,
    );
  }
  // And the group itself still needs the view permission, as it did before.
  for (const { nav: name } of SURFACES) {
    assert.match(groupBlock(name, "Listings"), /permission: PERM\.listingsView/);
  }
});

test("the admin Dashboard row opens a page, not a redirect to the queue", () => {
  /* The row pointed at `/admin`, which was a single `redirect("/admin/listings")`: on the queue,
     pressing Dashboard reloaded the queue. 31s removed the row because there was nothing for it to
     open; 31t gave it `/admin/overview` to open. Pointing it back at `/admin` is the regression. */
  const block = navBlock("ADMIN_NAV");
  assert.match(block, /label: "Dashboard", href: "\/admin\/overview"/);
  assert.ok(
    !/href: "\/admin"/.test(block),
    "a row points at /admin, which is a redirect rather than a screen",
  );
});

test("the super-admin menu keeps its own Dashboard, unchanged", () => {
  // The admin dashboard is a second page, not a shared one: nothing about the super surface moved.
  assert.match(navBlock("SUPER_ADMIN_NAV"), /label: "Dashboard", href: "\/super-admin\/overview"/);
});

test("/admin forwards to the dashboard, so the logo and saved links agree", () => {
  assert.match(code(read(staffSrc, "app", "admin", "page.tsx")), /redirect\("\/admin\/overview"\)/);
  // And the shell's logo goes to the same place, as the super-admin shell's does.
  assert.match(code(read(staffSrc, "components", "AdminChrome.tsx")), /homeHref="\/admin\/overview"/);
});

test("a group header that navigates is a link beside the chevron, not one control doing both", () => {
  /* A link cannot carry `aria-expanded`, and a tap that navigated *and* expanded would leave a
     phone showing a submenu over the page it had just left. */
  assert.match(sidebar, /minia-nav-split/);
  assert.match(sidebar, /className="minia-nav-btn minia-nav-toggle has-arrow"/);
  assert.match(sidebar, /aria-expanded=\{open\}/);
  assert.match(sidebar, /aria-controls=\{subId\}/);
  // The chevron says what it does, since it has no label of its own.
  assert.match(sidebar, /aria-label=\{`\$\{open \? "Hide" : "Show"\} \$\{item\.label\} submenu`\}/);
});

test("the sidebar decides what is marked with the functions that are tested", () => {
  /* The rule moved into lib/staff-nav.ts so it could be asserted; a copy left behind in the
     component is a second rule that nobody is testing. */
  assert.match(sidebar, /from "@\/lib\/staff-nav"/);
  assert.match(sidebar, /activeRowHref\(pathname, search, navHrefs\(items\)\)/);
  assert.match(sidebar, /openGroupLabel\(items, active\)/);
  assert.ok(
    !/function isCurrent\b/.test(sidebar),
    "SidebarMenu has its own copy of the active-row rule again",
  );
});

test("a cross-surface group header is marked inert like any other row", () => {
  /* `visibleNav` used to mark only leaves and children. A header is a destination now, so a header
     pointing at the other surface is the same mistake -- and the one that was reported as being
     moved into the Admin panel. */
  assert.match(nav, /result\.push\(\{ \.\.\.mark\(item\), children \}\)/);
});

test("both Listings pages draw both filter rows from the shared module", () => {
  for (const [what, source] of [
    ["the admin queue", adminListings],
    ["the super-admin directory", superListings],
  ]) {
    assert.match(source, /from "@\/lib\/listing-tabs"/, `${what} does not use the shared tabs`);
    assert.match(source, /LISTING_STATUS_TABS/, `${what} does not draw the status row`);
    assert.match(source, /LISTING_PLAN_TABS/, `${what} does not draw the plan row`);
    assert.match(source, /listingFilterHref/, `${what} builds its own tab hrefs`);
    assert.match(source, /label="Filter by plan"/, `${what} does not label the plan row`);
    // A tab list written out by hand is how the two surfaces drifted apart in the first place.
    assert.ok(
      !/value: "verified", label: "Verified"/.test(source),
      `${what} writes its own plan tabs again`,
    );
    assert.ok(
      !/label: "Live"/.test(source),
      `${what} writes its own status tabs again`,
    );
  }
});

test("the super-admin page filters with tabs rather than select boxes", () => {
  assert.ok(!/<select[^>]*name="status"/.test(superListings), "the status select is back");
  assert.ok(!/<select[^>]*name="plan"/.test(superListings), "the plan select is back");
  // The search is still a GET form, and still carries both filters so a search stays inside them.
  assert.match(superListings, /<form method="get" action="\/super-admin\/listings"/);
  assert.match(superListings, /name="status" value=\{status\}/);
  assert.match(superListings, /name="plan" value=\{plan\}/);
});

test("the super-admin page never sends 'all' to the API as a status", () => {
  /* The endpoint compares `li.status = @status`, so "all" matches nothing: it is the absence of a
     filter wearing a name (`ModerationQueueQuery.AllStatuses`) and has to be translated here. */
  assert.match(superListings, /statusTab === EVERY_STATUS \? undefined : statusTab/);
});

test("a filter change never carries the page number", () => {
  /* Page 4 of Live is not page 4 of Draft, and keeping the number is how somebody lands on an empty
     table that reports a total it cannot show. The function is given no page at all, so there is
     nothing to carry -- asserted here because a `page` field added to its state would read as
     helpful and would be the bug. The paging links are `Pagination`'s job, and the test below is
     about those. */
  assert.ok(!/query\.set\("page"/.test(tabsLib), "a filter tab carries the page number again");
  assert.ok(!/\bpage\b/.test(tabsLib.match(/export function listingFilterHref[\s\S]*?\n\}/)[0]));
});

test("every filter travels with the page number, on both pages", () => {
  /* Page two of Verified Listings once showed every plan, because `plan` was missing from the
     pagination parameters. The status and the search are the same mistake waiting. */
  assert.match(superListings, /params=\{\{ q, status, plan \}\}/);
  assert.match(adminListings, /params=\{\{\s*status,\s*\.\.\.\(plan \? \{ plan \} : \{\}\),\s*\.\.\.\(search \? \{ q: search \} : \{\}\),\s*\}\}/);
});

test("the staged-edit screen is one of the tabs, and says so", () => {
  /* Without the row the screen looked like a detour out of the section: there was no way back to
     Live or Draft but the sidebar. */
  assert.match(changesScreen, /from "@\/lib\/listing-tabs"/);
  assert.match(changesScreen, /current=\{LISTING_CHANGES\}/);
  assert.match(changesScreen, /tabs=\{LISTING_STATUS_TABS\}/);
  // The six status tabs come back to the surface's own Listings page, not to the other surface's.
  assert.match(changesScreen, /listings: listingsPath\(surface\)/);
  assert.match(changesScreen, /\{sectionTabs\}/);
  // Its own filter row over the staged rows is untouched, and is labelled apart from the section's.
  assert.match(changesScreen, /label="Filter staged changes"/);
});

test("the two surfaces' Listings pages are named by one helper", () => {
  /* `/admin/listings` is the moderation queue and `/super-admin/listings` is the directory: two
     screens, one question. The helper is what the staged-edit screen comes back through. */
  const surface = code(read(staffSrc, "lib", "staff-surface.ts"));
  assert.match(surface, /export function listingsPath/);
  assert.match(surface, /`\/admin\/listings\$\{path\}`/);
  assert.match(surface, /`\/super-admin\/listings\$\{path\}`/);
});

test("the staged-edit tab is offered where its row comes back to", () => {
  /* The queue screen is the Listings page on the admin surface and the submission queue on the
     super-admin one. Offering the tab on the submission queue would send somebody to a screen whose
     own All tab returns them to a different list than the one they left. */
  assert.match(adminListings, /const offersChangesTab = here === listingsPath\(surface\)/);
  assert.match(
    adminListings,
    /LISTING_STATUS_TABS\.filter\(\(tab\) => tab\.value !== LISTING_CHANGES\)/,
  );
});

test("Listing Changes is the staged edits, and never a new submission", () => {
  /* The whole distinction, asserted where it is enforced. A staged edit is a row in `listings` whose
     `staged_for_listing_id` names the listing it stands in for (S0031/S0034); a new submission has
     none. The queue behind the tab takes the first kind and the listings behind the other six tabs
     take the second, so one listing can never appear in both. */
  const changes = code(read(api, "Endpoints", "AdminPendingChangeEndpoints.cs"));
  assert.match(changes, /WHERE s\.staged_for_listing_id IS NOT NULL/);
  assert.ok(
    !/staged_for_listing_id IS NULL/.test(changes),
    "the staged-edit queue has started reading unstaged listings",
  );

  for (const file of ["AdminListingEndpoints.cs", "SuperAdminListingEndpoints.cs"]) {
    assert.match(
      code(read(api, "Endpoints", file)),
      /staged_for_listing_id IS NULL/,
      `${file} would list staged edits among the listings`,
    );
  }

  /* And the screen says which it is in its own words, so nobody has to read the SQL to find out:
     "Every listing here is on the site and stays exactly as it is until a change is approved." */
  assert.match(changesScreen, /Every listing here is on the site/);
});
