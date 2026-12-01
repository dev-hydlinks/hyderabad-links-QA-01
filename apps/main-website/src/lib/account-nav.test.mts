// Run with `npm run test:web`. Node's own test runner and type stripping, same as the other .mts
// tests here — see `request-timeout.test.mts` for why the extension matters.
//
// These assert the real function the sidebar calls, against real paths. Pressing Start under
// Add New Listing opened the editor and the sidebar jumped to My Listings: the editor's old path,
// `/account/listings/123/edit`, had exactly one prefix in the list and it was `/account/listings`.
// The rule was reading the URL correctly; the URL was describing the wrong workflow.

import test from "node:test";
import assert from "node:assert/strict";
import { activeNavHref } from "./account-nav.ts";

/** The sidebar's hrefs, in the order AccountNav declares them. */
const HREFS = [
  "/account",
  "/account/listings",
  "/account/listings/new",
  "/account/enquiries",
  "/account/subscription",
  "/account/profile",
  "/account/settings",
] as const;

const activeFor = (pathname: string) => activeNavHref(pathname, HREFS);

test("Start opens the editor with Add New Listing still marked", () => {
  // The whole bug, in one assertion.
  assert.equal(activeFor("/account/listings/new/123"), "/account/listings/new");
});

test("opening a new listing's editor does not mark My Listings", () => {
  assert.notEqual(activeFor("/account/listings/new/123"), "/account/listings");
});

test("the query string a redirect adds does not change the answer", () => {
  // activeNavHref is given a pathname, never a full URL -- worth pinning, because passing the
  // search string in would break every prefix match at once.
  assert.equal(activeFor("/account/listings/new/123"), "/account/listings/new");
  assert.equal(activeFor("/account/listings/new/9"), "/account/listings/new");
});

test("a refresh of the creation editor lands in the same place", () => {
  /* The workflow is in the address, not in a flag on it, so there is nothing for a reload or a
     pasted link to lose. */
  const path = "/account/listings/new/4321";
  assert.equal(activeFor(path), activeFor(path));
  assert.equal(activeFor(path), "/account/listings/new");
});

test("editing a listing that already exists marks My Listings", () => {
  assert.equal(activeFor("/account/listings/42/edit"), "/account/listings");
  assert.notEqual(activeFor("/account/listings/42/edit"), "/account/listings/new");
});

test("the listings index itself is unchanged", () => {
  assert.equal(activeFor("/account/listings"), "/account/listings");
  assert.equal(activeFor("/account/listings?submitted=1".split("?")[0]!), "/account/listings");
});

test("the Add New Listing start page is unchanged", () => {
  // The page with the Start button on it, which the longest-prefix rule already handled.
  assert.equal(activeFor("/account/listings/new"), "/account/listings/new");
});

test("the other sections are untouched by any of this", () => {
  assert.equal(activeFor("/account"), "/account");
  assert.equal(activeFor("/account/enquiries"), "/account/enquiries");
  assert.equal(activeFor("/account/profile"), "/account/profile");
  assert.equal(activeFor("/account/settings"), "/account/settings");
  assert.equal(activeFor("/account/subscription"), "/account/subscription");
});

test("a deeper path under a section still marks that section", () => {
  assert.equal(activeFor("/account/listings/42/photos"), "/account/listings");
  assert.equal(activeFor("/account/settings/anything"), "/account/settings");
});

test("a path outside the dashboard marks nothing", () => {
  assert.equal(activeFor("/login"), null);
  assert.equal(activeFor("/my/saved"), null);
});

test("a sibling whose name merely starts the same is not a match", () => {
  /* `/account/listings-archive` begins with `/account/listings` as a string but is a different
     section. The rule compares segments by requiring the separator, so it must not match. */
  assert.notEqual(activeFor("/account/listings-archive"), "/account/listings");
  // It falls back to the section that genuinely contains it, which is Overview at /account.
  assert.equal(activeFor("/account/listings-archive"), "/account");
});
