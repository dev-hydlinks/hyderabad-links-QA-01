// Run with `npm run test:web`. Node's own test runner and type stripping, same as the other .mts
// tests here.
//
// These assert the real functions the sidebar calls, against the real menus and real addresses. The
// Listings row is a link and a group at once now -- it opens All Listings and holds Free, Verified
// and Listing Changes -- so "which row is marked" and "which group is open" are two answers that
// have to agree, and neither can be read off the path alone.

import test from "node:test";
import assert from "node:assert/strict";
import { activeRowHref, navHrefs, openGroupLabel } from "./staff-nav.ts";
import { ADMIN_NAV, SUPER_ADMIN_NAV } from "../components/minia/nav.ts";

/* The menus as an account holding every permission sees them. `visibleNav` only drops rows, so
   anything marked here is marked for everybody who can see it. */
const adminHrefs = navHrefs(ADMIN_NAV);
const superHrefs = navHrefs(SUPER_ADMIN_NAV);

const markedOnAdmin = (pathname: string, search = "") =>
  activeRowHref(pathname, search, adminHrefs);
const markedOnSuper = (pathname: string, search = "") =>
  activeRowHref(pathname, search, superHrefs);

const openOnAdmin = (pathname: string, search = "") =>
  openGroupLabel(ADMIN_NAV, markedOnAdmin(pathname, search));
const openOnSuper = (pathname: string, search = "") =>
  openGroupLabel(SUPER_ADMIN_NAV, markedOnSuper(pathname, search));

test("the Listings row itself is marked on All Listings", () => {
  assert.equal(markedOnAdmin("/admin/listings", "status=all"), "/admin/listings?status=all");
  assert.equal(
    markedOnSuper("/super-admin/listings", "status=all"),
    "/super-admin/listings?status=all",
  );
});

test("Free and Verified are told apart by the plan, not by the path", () => {
  /* All three rows are one page with one filter between them. Compared on the path alone, all three
     light up at once -- which is what the sidebar did before the filter was part of the answer. */
  assert.equal(
    markedOnAdmin("/admin/listings", "status=all&plan=free"),
    "/admin/listings?status=all&plan=free",
  );
  assert.equal(
    markedOnAdmin("/admin/listings", "status=all&plan=verified"),
    "/admin/listings?status=all&plan=verified",
  );
  assert.equal(
    markedOnSuper("/super-admin/listings", "status=all&plan=free"),
    "/super-admin/listings?status=all&plan=free",
  );
});

test("a plan filter is not lost by a status filter beside it", () => {
  // Free Listings, then the Live tab: still Free Listings in the sidebar.
  assert.equal(
    markedOnAdmin("/admin/listings", "status=active&plan=free"),
    "/admin/listings?status=all&plan=free",
  );
});

test("filtering by status inside All Listings keeps the Listings row marked", () => {
  assert.equal(markedOnAdmin("/admin/listings", "status=draft"), "/admin/listings?status=all");
  assert.equal(markedOnAdmin("/admin/listings", "status=pending_review&q=smile"), "/admin/listings?status=all");
});

test("Listing Changes is marked on the staged-edit screen", () => {
  assert.equal(markedOnAdmin("/admin/listing-changes"), "/admin/listing-changes");
  assert.equal(markedOnSuper("/super-admin/listing-changes"), "/super-admin/listing-changes");

  // And the Listings row is not: `/admin/listing-changes` is not inside `/admin/listings`.
  assert.notEqual(markedOnAdmin("/admin/listing-changes"), "/admin/listings?status=all");
});

test("a listing's own screen keeps its section marked", () => {
  assert.equal(markedOnAdmin("/admin/listings/42"), "/admin/listings?status=all");
  assert.equal(markedOnSuper("/super-admin/listings/42"), "/super-admin/listings?status=all");
  assert.equal(markedOnSuper("/super-admin/listings/new"), "/super-admin/listings?status=all");
});

test("the longest match wins, so a nested section marks itself and not its parent", () => {
  /* `/super-admin/listings` is a prefix of `/super-admin/listings/by-category`. A first-match rule
     marked the Listings header while somebody was looking at Listings by Subcategory, and opened
     the wrong group to do it. */
  assert.equal(
    markedOnSuper("/super-admin/listings/by-category"),
    "/super-admin/listings/by-category",
  );
  assert.equal(
    openOnSuper("/super-admin/listings/by-subcategory"),
    "Website Management",
  );
});

test("the super-admin moderation rows are told apart by the status they ask for", () => {
  /* Three rows, one page, one filter between them: Submission queue, All Submissions and Rejected.
     Before the status was part of the answer, all three were marked at once on every one of them --
     the rule looked at the plan and at nothing else. */
  assert.equal(
    markedOnSuper("/super-admin/moderation", "status=rejected"),
    "/super-admin/moderation?status=rejected",
  );
  assert.equal(
    markedOnSuper("/super-admin/moderation", "status=pending_review"),
    `/super-admin/moderation?status=${"pending_review"}`,
  );
  assert.equal(
    markedOnSuper("/super-admin/moderation", "status=all"),
    `/super-admin/moderation?status=${"all"}`,
  );
});

test("a row asking for one status is not marked while another is being shown", () => {
  assert.notEqual(
    markedOnSuper("/super-admin/moderation", "status=rejected"),
    "/super-admin/moderation?status=pending_review",
  );
  // Nor is Free Listings marked while Verified is on screen.
  assert.notEqual(
    markedOnAdmin("/admin/listings", "status=all&plan=verified"),
    "/admin/listings?status=all&plan=free",
  );
});

test("a search or a page number in the address changes nothing", () => {
  /* They belong to the page, not to the menu. A rule that compared the whole query string would
     unmark every row the moment somebody typed in the search box. */
  assert.equal(
    markedOnAdmin("/admin/listings", "status=all&plan=free&q=smile&page=3"),
    "/admin/listings?status=all&plan=free",
  );
  assert.equal(
    markedOnSuper("/super-admin/listings", "status=all&page=2"),
    "/super-admin/listings?status=all",
  );
});

test("the group holding the marked row is the one that opens", () => {
  assert.equal(openOnAdmin("/admin/listings", "status=all"), "Listings");
  assert.equal(openOnAdmin("/admin/listings", "status=all&plan=verified"), "Listings");
  assert.equal(openOnAdmin("/admin/listing-changes"), "Listings");
  assert.equal(openOnAdmin("/admin/reviews"), "Reviews & Reports");
  assert.equal(openOnSuper("/super-admin/moderation", "status=pending_review"), "Moderation");
  assert.equal(openOnSuper("/super-admin/listing-changes"), "Listings");
});

test("a row outside every group opens nothing", () => {
  // My Password and the super-admin Dashboard are rows of their own, not group members.
  assert.equal(openOnAdmin("/admin/password"), null);
  assert.equal(openOnSuper("/super-admin/overview"), null);
});

test("a page nobody linked marks nothing rather than the nearest prefix", () => {
  assert.equal(markedOnAdmin("/admin/access-denied"), null);
  assert.equal(openOnAdmin("/admin/access-denied"), null);
});

test("the admin Dashboard row is marked on the dashboard and nowhere else", () => {
  assert.equal(markedOnAdmin("/admin/overview"), "/admin/overview");
  assert.notEqual(markedOnAdmin("/admin/listings", "status=all"), "/admin/overview");
  // It is a row of its own, not a group member, so it opens no group.
  assert.equal(openOnAdmin("/admin/overview"), null);
});

test("a surface root matches exactly, so no row is marked on every screen", () => {
  /* `/admin` is an ancestor of every admin screen, and it redirects to the dashboard rather than
     being one, so no row points at it. The rule is what would make such a row safe, and somebody
     can still be on `/admin` for the instant before the redirect. */
  assert.equal(activeRowHref("/admin/reviews", "", ["/admin"]), null);
  assert.equal(activeRowHref("/admin", "", ["/admin"]), "/admin");
  assert.equal(activeRowHref("/super-admin/audit", "", ["/super-admin"]), null);
});

test("navHrefs collects group headers as well as their rows", () => {
  // The header is a destination now, so a flattening that skipped it could never mark Listings.
  assert.ok(adminHrefs.includes("/admin/listings?status=all"));
  assert.ok(adminHrefs.includes("/admin/listings?status=all&plan=free"));
  assert.ok(adminHrefs.includes("/admin/listing-changes"));
  assert.ok(superHrefs.includes("/super-admin/listings?status=all"));
  assert.ok(superHrefs.includes("/super-admin/listing-changes"));
});

test("no two rows of a menu share an address", () => {
  /* Two rows with the same href cannot both be marked, so one of them would be dead decoration --
     which is what the "All Listings" row under Listings became once the header itself opened it. */
  for (const [name, hrefs] of [
    ["ADMIN_NAV", adminHrefs],
    ["SUPER_ADMIN_NAV", superHrefs],
  ] as const) {
    const seen = new Set<string>();
    for (const href of hrefs) {
      assert.ok(!seen.has(href), `${name} points two rows at ${href}`);
      seen.add(href);
    }
  }
});
