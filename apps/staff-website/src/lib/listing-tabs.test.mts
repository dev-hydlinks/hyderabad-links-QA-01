// Run with `npm run test:web`. Node's own test runner and type stripping, same as the other .mts
// tests here -- see `request-timeout.test.mts` for why the extension matters.
//
// These assert the real rows both Listings pages draw, and the real function their tabs point
// through. The filters are the whole point of the screen: a status that does not survive a plan
// change, or a page number that does survive one, is a table that answers a question nobody asked.

import test from "node:test";
import assert from "node:assert/strict";
import {
  EVERY_STATUS,
  FILTERABLE_PLANS,
  FILTERABLE_STATUSES,
  LISTING_CHANGES,
  LISTING_PLAN_TABS,
  LISTING_STATUS_TABS,
  currentPlanTab,
  currentStatusTab,
  listingFilterHref,
} from "./listing-tabs.ts";

const PATHS = { listings: "/admin/listings", changes: "/admin/listing-changes" };
const SUPER = { listings: "/super-admin/listings", changes: "/super-admin/listing-changes" };

/** The address as it is when nothing has been filtered. */
const fresh = { status: EVERY_STATUS, plan: "", q: "" };

test("the status row is exactly the seven tabs, in order", () => {
  /* Pinned as a list rather than as a count. The order is a listing's journey -- waiting, live,
     rejected, draft, suspended -- and the two ends are the ones that are not a status at all. */
  assert.deepEqual(
    LISTING_STATUS_TABS.map((tab) => tab.label),
    [
      "All",
      "Waiting for Review",
      "Live",
      "Rejected",
      "Draft",
      "Suspended",
      "Listing Changes",
    ],
  );
  assert.deepEqual(
    LISTING_STATUS_TABS.map((tab) => tab.value),
    ["all", "pending_review", "active", "rejected", "draft", "suspended", "changes"],
  );
});

test("the plan row is exactly All Plans, Free and Verified", () => {
  assert.deepEqual(
    LISTING_PLAN_TABS.map((tab) => tab.label),
    ["All Plans", "Free", "Verified"],
  );
  // "" is a value, not a missing one: it is what tells All Plans apart from Free when compared.
  assert.deepEqual(
    LISTING_PLAN_TABS.map((tab) => tab.value),
    ["", "free", "verified"],
  );
});

test("the five filterable statuses are the ones the API accepts", () => {
  /* ModerationQueueQuery.AllowedStatuses, mirrored. A tab for a status the API refuses answers 400;
     a status the API accepts with no tab is unreachable. "archived" is deliberately in neither, and
     is reached through All. */
  assert.deepEqual([...FILTERABLE_STATUSES], [
    "pending_review",
    "active",
    "rejected",
    "draft",
    "suspended",
  ]);
  assert.ok(!FILTERABLE_STATUSES.includes("archived"));
  assert.ok(!FILTERABLE_STATUSES.includes(EVERY_STATUS));
  assert.ok(!FILTERABLE_STATUSES.includes(LISTING_CHANGES));

  // ModerationQueueQuery.AllowedPlans, likewise.
  assert.deepEqual([...FILTERABLE_PLANS], ["free", "verified"]);
});

test("changing the status keeps the plan", () => {
  // The two filters are independent questions, and "Live and Verified" is one somebody asks.
  const href = listingFilterHref(PATHS, { status: EVERY_STATUS, plan: "verified", q: "" }, {
    status: "active",
  });
  assert.equal(href, "/admin/listings?status=active&plan=verified");
});

test("changing the plan keeps the status", () => {
  const href = listingFilterHref(PATHS, { status: "draft", plan: "", q: "" }, { plan: "free" });
  assert.equal(href, "/admin/listings?status=draft&plan=free");
});

test("All Plans clears the plan and keeps everything else", () => {
  const href = listingFilterHref(
    PATHS,
    { status: "suspended", plan: "verified", q: "smile" },
    { plan: "" },
  );
  assert.equal(href, "/admin/listings?status=suspended&q=smile");
});

test("the search survives a filter change", () => {
  /* Narrowing a result you are already looking at is the normal next move, and losing the term is
     how somebody types it three times. */
  const href = listingFilterHref(PATHS, { status: EVERY_STATUS, plan: "", q: "smile care" }, {
    status: "active",
  });
  assert.equal(href, "/admin/listings?status=active&q=smile+care");
});

test("the page number does not survive a filter change", () => {
  /* Page 4 of Live is not page 4 of Draft. `listingFilterHref` is never given the page, which is
     the strongest form of this guarantee: there is nothing for it to carry. */
  const href = listingFilterHref(PATHS, { status: "active", plan: "free", q: "" }, {
    status: "draft",
  });
  assert.ok(!href.includes("page"), href);
});

test("Listing Changes leaves the table behind and opens the staged-edit screen", () => {
  /* It is not a status: a staged edit is another row in another state, reviewed against the
     published listing. So the tab goes to that screen, and carries no plan or search with it --
     that queue has neither filter to apply them to. */
  assert.equal(
    listingFilterHref(PATHS, { status: "active", plan: "verified", q: "smile" }, {
      status: LISTING_CHANGES,
    }),
    "/admin/listing-changes",
  );
  assert.equal(
    listingFilterHref(SUPER, fresh, { status: LISTING_CHANGES }),
    "/super-admin/listing-changes",
  );
});

test("each surface's tabs stay on that surface", () => {
  // The whole point of taking the paths as an argument: neither mount can link into the other.
  for (const tab of LISTING_STATUS_TABS) {
    assert.ok(
      listingFilterHref(SUPER, fresh, { status: tab.value }).startsWith("/super-admin/"),
      `${tab.value} left the super-admin surface`,
    );
    assert.ok(
      listingFilterHref(PATHS, fresh, { status: tab.value }).startsWith("/admin/"),
      `${tab.value} left the admin surface`,
    );
  }
});

test("coming back from the staged-edit screen asks for a real status", () => {
  /* On that screen the state's status is "changes", which is not something to filter by. Pressing
     All has to produce `?status=all` and not `?status=changes`. */
  const href = listingFilterHref(PATHS, { status: LISTING_CHANGES, plan: "", q: "" }, {
    status: EVERY_STATUS,
  });
  assert.equal(href, "/admin/listings?status=all");
});

test("All is asked for explicitly, never by leaving the status off", () => {
  /* The admin queue defaults to the review queue, so an href with no status would open Waiting for
     Review while All was marked. */
  assert.equal(listingFilterHref(PATHS, fresh, {}), "/admin/listings?status=all");
  assert.equal(
    listingFilterHref(PATHS, { status: "", plan: "", q: "" }, {}),
    "/admin/listings?status=all",
  );
});

test("the marked tab is the one in the address, and an unknown one is All", () => {
  assert.equal(currentStatusTab("active"), "active");
  assert.equal(currentStatusTab(EVERY_STATUS), EVERY_STATUS);
  assert.equal(currentStatusTab(undefined), EVERY_STATUS);
  assert.equal(currentStatusTab(""), EVERY_STATUS);
  // A status the API would refuse, and one it accepts but this row does not offer.
  assert.equal(currentStatusTab("live"), EVERY_STATUS);
  assert.equal(currentStatusTab("archived"), EVERY_STATUS);
});

test("the staged-edit screen marks Listing Changes whatever the address says", () => {
  assert.equal(currentStatusTab(undefined, true), LISTING_CHANGES);
  assert.equal(currentStatusTab("active", true), LISTING_CHANGES);
});

test("the marked plan is the one in the address, and an unknown one is All Plans", () => {
  assert.equal(currentPlanTab("free"), "free");
  assert.equal(currentPlanTab("verified"), "verified");
  assert.equal(currentPlanTab(undefined), "");
  assert.equal(currentPlanTab("gold"), "");
});

test("every tab's href marks that same tab when it is followed", () => {
  /* The round trip, which is what "the active state works" means: press a tab, land on an address,
     and the tab that is marked there is the one that was pressed. Done for both rows at once, so a
     status href that quietly dropped the plan would be caught by the plan half. */
  for (const status of LISTING_STATUS_TABS) {
    if (status.value === LISTING_CHANGES) continue;
    for (const plan of LISTING_PLAN_TABS) {
      const href = listingFilterHref(PATHS, { status: status.value, plan: plan.value, q: "" }, {});
      const query = new URLSearchParams(href.split("?")[1] ?? "");
      assert.equal(currentStatusTab(query.get("status") ?? undefined), status.value);
      assert.equal(currentPlanTab(query.get("plan") ?? undefined), plan.value);
    }
  }
});
