import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * A line on the homepage strip can be corrected, not only added and deleted.
 *
 * `PUT /api/v1/admin/scrolling-text/{id}` has accepted message, url, sortOrder and isActive since
 * S0025, and every field on it is optional precisely so that switching a line off would not mean
 * retyping it. Nothing ever sent the other three: the only caller was
 * `setScrollingTextActive({ isActive })`. So staff could write a line and destroy a line, but not
 * fix a typo in one -- on a strip of dated announcements rendered across every public page, which
 * is the screen where a typo matters most. The endpoint was reachable and the capability was not.
 *
 * The blank-url rule is the part worth guarding. The API tells an absent `url` ("leave it alone")
 * from an empty one ("take the link off"), so the form must send the field as typed rather than
 * dropping it when empty -- otherwise a link can be added and never removed.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const read = (...parts) => readFileSync(join(root, ...parts), "utf8");

const api = read("apps", "staff-website", "src", "lib", "admin-api.ts");
const actions = read("apps", "staff-website", "src", "app", "admin", "homepage", "actions.ts");
/* The screen, not the route: `page.tsx` is now a four-line mount that renders this with
   `surface="admin"`, and /super-admin/homepage/scrolling-text renders the same component. */
const page = read(
  "apps", "staff-website", "src", "app", "admin", "homepage", "scrolling-text",
  "ScrollingTextScreen.tsx",
);
const endpoint = read("backend", "BusinessDirectory.Api", "Endpoints", "AdminHomepageEndpoints.cs");

test("the endpoint still accepts all three correctable fields", () => {
  // If this changes, the client below is sending fields that are being ignored.
  assert.match(endpoint, /SET message\s*= COALESCE\(@message, message\)/);
  assert.match(endpoint, /sort_order = COALESCE\(@sortOrder, sort_order\)/);
  assert.match(endpoint, /CASE WHEN @clearUrl = 1 THEN NULL ELSE COALESCE\(@url, url\) END/);
});

test("there is a client call that sends them", () => {
  assert.match(api, /export const updateScrollingText = \(/);
  assert.match(api, /body: json\(\{ message: fields\.message, url: fields\.url, sortOrder: fields\.sortOrder \}\)/);
});

test("the action passes the link through as typed, so it can be cleared", () => {
  assert.match(actions, /export async function editLineAction\(/);
  assert.match(actions, /await updateScrollingText\(id, \{ message, url, sortOrder \}\)/);
  assert.ok(
    !/url === "" \? null : url/.test(actions),
    'Converting a blank link to null makes it "leave it alone" instead of "remove it", and a ' +
      "link added by mistake could then never be taken off.",
  );
});

test("the screen offers the form", () => {
  assert.match(page, /editLineAction\.bind\(null, surface, line\.id\)/);
  assert.match(page, /defaultValue=\{line\.message\}/);
  assert.match(page, /defaultValue=\{line\.url \?\? ""\}/);
  assert.match(page, /defaultValue=\{line\.sortOrder\}/);
});

test("saving a line refreshes the public homepage", () => {
  // The strip is rendered into the page rather than read per request, so without this a
  // correction sits invisible until the cache expires.
  assert.match(actions, /await back\(surface, "\/homepage\/scrolling-text", "Line saved\."\)/);
  assert.match(actions, /await revalidatePublicPages\(\["\/"\]\)/);
});
