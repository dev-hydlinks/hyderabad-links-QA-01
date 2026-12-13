// Run with `npm run test:web`. Node's own test runner and type stripping, same as the other .mts
// tests here.
//
// The dashboard's figures are the thing most worth pinning: a tile that counts one filter and links
// to another is a page that lies quietly, and it would look right in every screenshot. These assert
// the real tile list against the real href builder the filter tabs use, so each card's number and
// its destination are the same query by construction.

import test from "node:test";
import assert from "node:assert/strict";
import {
  DASHBOARD_GROUPS,
  DASHBOARD_TILES,
  EVERY_STATUS,
  LISTING_CHANGES,
  QUICK_LINKS,
  SAMPLE_SIZE,
  TILE_CHANGES,
  TILE_PENDING,
  TILE_TOTAL,
  allowed,
} from "./admin-dashboard.ts";
import {
  FILTERABLE_PLANS,
  FILTERABLE_STATUSES,
  LISTING_STATUS_TABS,
  listingFilterHref,
} from "./listing-tabs.ts";

const PATHS = { listings: "/admin/listings", changes: "/admin/listing-changes" };
const hrefFor = (tile: { status: string; plan?: string }) =>
  listingFilterHref(PATHS, { status: tile.status, plan: tile.plan ?? "", q: "" }, {});

const byKey = (key: string) => {
  const tile = DASHBOARD_TILES.find((t) => t.key === key);
  assert.ok(tile, `there is no ${key} tile`);
  return tile!;
};

test("the dashboard shows exactly the nine figures that were asked for", () => {
  assert.deepEqual(
    DASHBOARD_TILES.map((tile) => tile.key),
    [
      "total",
      "verified",
      "free",
      "pending",
      "changes",
      "active",
      "rejected",
      "draft",
      "suspended",
    ],
  );
  assert.equal(DASHBOARD_TILES.length, 9);
});

test("every tile counts a filter the API accepts", () => {
  /* A tile asking for a status the API refuses would answer 400 and read as a dash; one asking for
     a status it accepts but that no tab offers would be a figure with nowhere to go. */
  for (const tile of DASHBOARD_TILES) {
    const known =
      tile.status === EVERY_STATUS ||
      tile.status === LISTING_CHANGES ||
      FILTERABLE_STATUSES.includes(tile.status);
    assert.ok(known, `${tile.key} counts an unknown status: ${tile.status}`);
    if (tile.plan) {
      assert.ok(FILTERABLE_PLANS.includes(tile.plan), `${tile.key} counts an unknown plan`);
    }
  }
});

test("each tile links to the filter it counts", () => {
  // The whole point of the page: pressing a figure shows exactly the rows it counted.
  assert.equal(hrefFor(byKey("total")), "/admin/listings?status=all");
  assert.equal(hrefFor(byKey("verified")), "/admin/listings?status=all&plan=verified");
  assert.equal(hrefFor(byKey("free")), "/admin/listings?status=all&plan=free");
  assert.equal(hrefFor(byKey("pending")), "/admin/listings?status=pending_review");
  assert.equal(hrefFor(byKey("active")), "/admin/listings?status=active");
  assert.equal(hrefFor(byKey("rejected")), "/admin/listings?status=rejected");
  assert.equal(hrefFor(byKey("draft")), "/admin/listings?status=draft");
  assert.equal(hrefFor(byKey("suspended")), "/admin/listings?status=suspended");
  // The staged-edit tile is not a status, so it opens the screen rather than a filter.
  assert.equal(hrefFor(byKey("changes")), "/admin/listing-changes");
});

test("every tile stays on the admin surface", () => {
  // The super-admin dashboard is untouched by this page; neither may link into the other.
  for (const tile of DASHBOARD_TILES) {
    assert.ok(hrefFor(tile).startsWith("/admin/"), `${tile.key} leaves the admin surface`);
  }
  for (const link of QUICK_LINKS) {
    assert.ok(link.href.startsWith("/admin/"), `${link.label} leaves the admin surface`);
  }
});

test("no two tiles count the same thing", () => {
  const seen = new Set<string>();
  for (const tile of DASHBOARD_TILES) {
    const filter = `${tile.status}|${tile.plan ?? ""}`;
    assert.ok(!seen.has(filter), `two tiles count ${filter}`);
    seen.add(filter);
  }
});

test("the labels the status tabs also use have not drifted from them", () => {
  /* Six of the nine name a status the Listings page names too. A card reading "Pending" above a tab
     reading "Waiting for Review" is the same number called two things. */
  const tabLabel = (value: string) => LISTING_STATUS_TABS.find((tab) => tab.value === value)?.label;
  for (const [key, status] of [
    ["pending", "pending_review"],
    ["active", "active"],
    ["rejected", "rejected"],
    ["draft", "draft"],
    ["suspended", "suspended"],
  ] as const) {
    assert.equal(byKey(key).label, tabLabel(status), `the ${key} tile is labelled differently`);
  }
});

test("the three tiles that feed a list ask for rows, and the rest ask for a count", () => {
  /* `sample` is what makes the lists free: the same request returns the figure and the five rows
     under it. A tile without one asks for `pageSize=1`, so counting 4,000 listings reads one. */
  for (const key of [TILE_TOTAL, TILE_PENDING, TILE_CHANGES]) {
    assert.equal(byKey(key).sample, SAMPLE_SIZE, `${key} does not sample rows for its list`);
  }
  const sampling = DASHBOARD_TILES.filter((tile) => tile.sample).map((tile) => tile.key);
  assert.deepEqual(sampling, [TILE_TOTAL, TILE_PENDING, TILE_CHANGES]);
  assert.ok(SAMPLE_SIZE <= 50, "the API clamps pageSize at 50");
});

test("only the staged-edit tile needs a permission of its own", () => {
  /* Everything else on the page is the listing queue, which the page as a whole already needs. The
     API refuses each request again regardless -- hiding a tile is never the control. */
  const gated = DASHBOARD_TILES.filter((tile) => tile.permission);
  assert.deepEqual(gated.map((tile) => tile.key), [TILE_CHANGES]);
  assert.equal(byKey(TILE_CHANGES).permission, "listings.review");
});

test("an account is shown only the tiles and links it may open", () => {
  const moderator = ["listings.view", "listings.review"];
  assert.ok(allowed(DASHBOARD_TILES, moderator).some((tile) => tile.key === TILE_CHANGES));
  assert.ok(!allowed(DASHBOARD_TILES, ["listings.view"]).some((tile) => tile.key === TILE_CHANGES));

  // A quick link is offered only with the permission the API checks behind it.
  assert.deepEqual(
    allowed(QUICK_LINKS, ["reports.handle"]).map((link) => link.label),
    ["Reports"],
  );
  assert.deepEqual(allowed(QUICK_LINKS, []), []);
  // Every tile that needs nothing is shown to an account that holds nothing.
  assert.equal(allowed(DASHBOARD_TILES, []).length, 8);
});

test("the groups hold every tile once, and each fills its row at every width", () => {
  assert.deepEqual(
    DASHBOARD_GROUPS.flatMap((group) => group.tiles.map((tile) => tile.key)),
    DASHBOARD_TILES.map((tile) => tile.key),
  );

  /* Three, two and four across. The columns have to divide twelve by the number of tiles, or the
     last card in a group sits alone on a half-empty row -- which is what nine tiles in one row of
     `col-xl-3` did. Checked at every breakpoint the width names, phone included. */
  for (const group of DASHBOARD_GROUPS) {
    assert.ok(group.heading.length > 0, `${group.key} has no heading`);
    assert.ok(group.description.length > 0, `${group.key} says nothing about its figures`);

    const columns = group.width.match(/col(?:-(?:sm|md|lg|xl|xxl))?-(\d+)/g) ?? [];
    assert.ok(columns.length >= 3, `${group.key} has no width for phone, tablet and desktop`);
    for (const column of columns) {
      const span = Number(column.match(/(\d+)$/)![1]);
      const perRow = 12 / span;
      assert.ok(
        Number.isInteger(perRow),
        `${group.key}'s ${column} does not divide the row evenly`,
      );
      assert.ok(
        group.tiles.length % perRow === 0 || group.tiles.length < perRow,
        `${group.key} has ${group.tiles.length} tiles at ${perRow} per row, which leaves a gap`,
      );
    }
  }
});

test("every quick link is a distinct screen with a reason to be there", () => {
  const seen = new Set<string>();
  for (const link of QUICK_LINKS) {
    assert.ok(!seen.has(link.href), `${link.href} is offered twice`);
    seen.add(link.href);
    assert.ok(link.label.length > 0 && link.detail.length > 0, `${link.href} says nothing`);
    assert.ok(link.permission.includes("."), `${link.label} has no permission code`);
  }
  assert.equal(QUICK_LINKS.length, 6);
});
