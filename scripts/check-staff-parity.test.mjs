import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * A super admin can do everything an admin can (Phase 3).
 *
 * `ccceb09` mounted fourteen shared sections on `/super-admin`, which closed most of this. One was
 * left, and it was the one that mattered most: **the moderation queue**, where a listing is
 * approved or rejected. Its admin address is `/admin/listings`, and `/super-admin/listings` was
 * already taken by the platform owner's listing *management* screen — so the section could not
 * simply be mounted under the same name, and it was not mounted at all. The most privileged account
 * in the system could create, edit, delete and feature a listing, and could not approve one.
 *
 * It is now `/super-admin/moderation`, one screen rendered twice, and this file is the parity claim
 * written down so it cannot quietly lapse again:
 *
 * 1. **Route parity.** Every route under `app/admin` has a counterpart under `app/super-admin`. A
 *    fifteenth shared section added to admin alone fails here, which is the whole point — nobody
 *    noticed the missing fourteen until a super admin reported losing access.
 * 2. **The queue is reachable.** A screen nothing links to is a screen nobody finds, which was
 *    true of several `/admin` sections before `ccceb09`.
 * 3. **Every decision is on both mounts.** Approve, reject, suspend, reinstate, alert and correct
 *    live in one screen, so they arrive together or not at all.
 * 4. **Both mounts are revalidated.** They are separate cache entries over the same rows: a
 *    decision made on one surface must not leave the other showing the listing as still waiting.
 *    This is the mistake the homepage actions already made once.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const app = join(root, "apps", "staff-website", "src", "app");
const read = (...parts) => readFileSync(join(root, ...parts), "utf8");

const surface = read("apps", "staff-website", "src", "lib", "staff-surface.ts");
const nav = read("apps", "staff-website", "src", "components", "minia", "nav.ts");
const actions = read("apps", "staff-website", "src", "app", "admin", "listings", "actions.ts");

/** Every route under a surface, as a path with the surface stripped: `/reviews`, `/blog/[id]`. */
function routes(surfaceDir) {
  const base = join(app, surfaceDir);
  const found = [];
  const walk = (dir, prefix) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(dir, entry.name), `${prefix}/${entry.name}`);
      else if (entry.name === "page.tsx") found.push(prefix || "/");
    }
  };
  walk(base, "");
  return found.sort();
}

/**
 * Admin routes whose super-admin counterpart has a different name, and why.
 *
 * Only one, and it is the subject of this phase. Keep this map as small as it is: a second entry
 * means two surfaces are drifting into two different vocabularies, which is how somebody ends up
 * unable to find the screen they were told to use.
 */
const RENAMED = {
  "/listings": "/moderation",
  "/listings/[id]": "/moderation/[id]",
};

test("every admin route has a super-admin counterpart", () => {
  const adminRoutes = routes("admin");
  const superRoutes = new Set(routes("super-admin"));

  assert.ok(adminRoutes.length >= 18, `only ${adminRoutes.length} admin routes found`);

  const missing = adminRoutes.filter((route) => {
    const counterpart = RENAMED[route] ?? route;
    return !superRoutes.has(counterpart);
  });

  assert.deepEqual(
    missing,
    [],
    "An admin section with no super-admin mount. A super admin is meant to be able to do " +
      "everything an admin can, and this is how that stops being true — silently, because the " +
      "admin surface keeps working.\n  " +
      missing.join("\n  "),
  );
});

test("the moderation queue is mounted on both surfaces, and is one screen", () => {
  for (const path of [
    ["admin", "listings", "page.tsx"],
    ["admin", "listings", "ModerationQueueScreen.tsx"],
    ["admin", "listings", "[id]", "page.tsx"],
    ["admin", "listings", "[id]", "ListingDecisionScreen.tsx"],
    ["super-admin", "moderation", "page.tsx"],
    ["super-admin", "moderation", "layout.tsx"],
    ["super-admin", "moderation", "[id]", "page.tsx"],
  ]) {
    assert.ok(existsSync(join(app, ...path)), `${path.join("/")} is missing`);
  }

  /* Each mount renders the shared screen with its own surface, and neither contains a copy of it.
     Two implementations of "approve a listing" is the outcome worth preventing here: they would
     drift, and the one that drifts is the one nobody is testing. */
  const adminQueue = readFileSync(join(app, "admin", "listings", "page.tsx"), "utf8");
  const superQueue = readFileSync(join(app, "super-admin", "moderation", "page.tsx"), "utf8");
  assert.match(adminQueue, /<ModerationQueueScreen surface="admin"/);
  assert.match(superQueue, /<ModerationQueueScreen surface="super-admin"/);
  assert.match(superQueue, /from "@\/app\/admin\/listings\/ModerationQueueScreen"/);

  const adminOne = readFileSync(join(app, "admin", "listings", "[id]", "page.tsx"), "utf8");
  const superOne = readFileSync(join(app, "super-admin", "moderation", "[id]", "page.tsx"), "utf8");
  assert.match(adminOne, /<ListingDecisionScreen surface="admin"/);
  assert.match(superOne, /<ListingDecisionScreen surface="super-admin"/);

  // The super mount wears the super shell, or the badge and sidebar change under the person.
  const layout = readFileSync(join(app, "super-admin", "moderation", "layout.tsx"), "utf8");
  assert.match(layout, /SuperAdminChrome/);
});

test("the two mounts have different addresses on purpose, and the helper says so", () => {
  assert.match(surface, /export function moderationPath/);
  assert.match(surface, /`\/admin\/listings\$\{path\}`/);
  assert.match(surface, /`\/super-admin\/moderation\$\{path\}`/);

  /* `/admin/listings` must not move: it is in people's history, in ADMIN_NAV, and in the redirect
     the admin dashboard performs. */
  assert.match(nav, /href: `\/admin\/listings\?status=/);
});

test("a super admin is offered the queue, and it is gated on the review permission", () => {
  const superNav = nav.slice(nav.indexOf("export const SUPER_ADMIN_NAV"));

  assert.match(superNav, /label: "Moderation"/, "The super-admin sidebar has no Moderation group.");
  assert.match(
    superNav,
    /href: `\/super-admin\/moderation\?status=\$\{QUEUE\}`/,
    "The super-admin sidebar no longer offers the submission queue.",
  );
  assert.match(
    superNav,
    /label: "Moderation",\s*\n\s*icon: "[^"]+",\s*\n\s*permission: PERM\.listingsReview/,
    "The Moderation group is not gated on listings.review, which is the permission the API checks.",
  );
});

test("approve, reject, suspend, reinstate, alert and correct are all on the shared screen", () => {
  const screen = readFileSync(join(app, "admin", "listings", "[id]", "ListingDecisionScreen.tsx"), "utf8");

  /* One screen holds all six, so a super admin gets all six or the test fails. Before this phase
     they were reachable only at /admin/listings/{id}, which a super admin could open but which
     replaced their sidebar and badge with the admin surface's on arrival. */
  for (const form of ["DecisionForm", "LiveStatusForm", "AlertForm", "CorrectionForm"]) {
    assert.ok(screen.includes(`<${form}`), `${form} is no longer on the decision screen.`);
  }

  // The two that navigate afterwards have to know which surface to go back to.
  assert.match(screen, /<DecisionForm surface=\{surface\}/);
  assert.match(screen, /<LiveStatusForm surface=\{surface\}/);
});

test("a decision refreshes both surfaces, not just the one it was made on", () => {
  assert.match(actions, /bothModerationPaths/);
  assert.match(surface, /export function bothModerationPaths/);

  /* Each write revalidates both mounts, and the count is exact rather than a floor: a floor of
     five passed with one of the six removed, which is precisely the regression this guards. Six is
     one per path each write touches -- decide (the queue), liveStatus (queue + listing),
     sendAlert (listing), correct (queue + listing). Adding a write means adding to this number,
     which is the moment to ask whether both surfaces are covered. */
  const uses = [...actions.matchAll(/bothModerationPaths\(/g)].length;
  assert.equal(
    uses,
    6,
    `bothModerationPaths is used ${uses} times, expected 6: one per path each write touches. ` +
      "If a write was added, cover both mounts and raise this number; if one was removed, lower " +
      "it deliberately rather than leaving a surface a decision behind.",
  );

  // And no action may revalidate or redirect to a surface written out by hand.
  const code = actions.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/[^\n]*$/gm, "");
  assert.ok(
    !code.includes('"/admin/listings'),
    "An action names the admin surface directly, so a super admin's decision sends them to the " +
      "admin shell — the fault ccceb09 fixed for fourteen other screens.",
  );
});
