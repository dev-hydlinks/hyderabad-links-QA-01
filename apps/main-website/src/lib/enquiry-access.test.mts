// Run with `npm run test:web`. Node's own test runner and type stripping, same as the other .mts
// tests here — see `request-timeout.test.mts` for why the extension matters.
//
// The rule these pin is a business rule, not a cosmetic one: the enquiry channel is a Verified-plan
// feature, and the dashboard's lock has to agree with the API's refusal. The API is still the
// control; what is asserted here is that the UI does not contradict it.

import test from "node:test";
import assert from "node:assert/strict";
import {
  enquiriesLocked,
  listingsMissingEnquiries,
  takesEnquiries,
  type ListingVerification,
} from "./enquiry-access.ts";

const listing = (over: Partial<ListingVerification> = {}): ListingVerification => ({
  verified: false,
  isPlaceholder: false,
  stagedForListingId: null,
  status: "active",
  ...over,
});

test("a verified live listing takes enquiries", () => {
  assert.equal(takesEnquiries(listing({ verified: true })), true);
});

test("an unverified listing does not", () => {
  assert.equal(takesEnquiries(listing({ verified: false })), false);
});

test("a listing nobody has saved does not, even marked verified", () => {
  // A placeholder has no plan and no public page; `verified` on one could only be a mistake.
  assert.equal(takesEnquiries(listing({ verified: true, isPlaceholder: true })), false);
});

test("a staged copy does not: its parent is the real listing", () => {
  assert.equal(takesEnquiries(listing({ verified: true, stagedForListingId: 42 })), false);
});

test("a listing that is not live does not, whatever it has paid for", () => {
  for (const status of ["draft", "pending_review", "rejected", "suspended", "archived"]) {
    assert.equal(takesEnquiries(listing({ verified: true, status })), false, status);
  }
});

test("the dashboard is locked for an owner with no verified listing", () => {
  assert.equal(enquiriesLocked([listing(), listing()]), true);
});

test("one verified listing unlocks the account-wide inbox", () => {
  assert.equal(enquiriesLocked([listing(), listing({ verified: true })]), false);
});

test("an owner with no listings at all is locked", () => {
  assert.equal(enquiriesLocked([]), true);
});

test("verification lapsing locks it again", () => {
  // The same listing, read a day after its plan expired: the API sends verified: false and the
  // lock comes back without anything here knowing about subscriptions.
  const paid = [listing({ verified: true })];
  const lapsed = [listing({ verified: false })];
  assert.equal(enquiriesLocked(paid), false);
  assert.equal(enquiriesLocked(lapsed), true);
});

test("only live unverified listings are named as missing the feature", () => {
  const rows = [
    listing({ verified: true }),
    listing({ verified: false }),
    listing({ verified: false, status: "draft" }),
    listing({ verified: false, isPlaceholder: true }),
    listing({ verified: false, stagedForListingId: 7 }),
  ];

  assert.deepEqual(listingsMissingEnquiries(rows), [rows[1]]);
});
