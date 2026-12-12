import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * An owner's section save must refresh a page that renders something.
 *
 * <b>The bug this guards.</b> Nine per-listing screens became one accordion editor. The routes they
 * used to live at -- `/photos`, `/hours`, `/links`, `/about` -- are now `redirect()` stubs, but the
 * server actions behind each section carried on calling
 * `revalidatePath('/account/listings/{id}/photos')` and so on. `revalidatePath` on a route that
 * renders nothing is not an error and not a warning: it simply does nothing. So uploading a photo,
 * saving opening hours or renaming a link refreshed a stub, and the editor that actually draws
 * those lists kept serving the version from before the save. `about/actions.ts` was fixed on its
 * own; the other three were not, and nothing noticed for a release.
 *
 * <b>The second half.</b> The editor has two addresses. A listing being created is edited at
 * `/account/listings/new/{id}`, which re-exports the same page component so the sidebar lights up
 * Add New Listing rather than My Listings. Revalidating only `/edit` left that one stale -- the
 * same bug, one route over. `revalidateEditor` names both.
 *
 * So the rule is mechanical and worth keeping mechanical: no action under a per-listing route may
 * revalidate a route whose page is a redirect, and every section action goes through the one
 * helper that knows both editor addresses.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const listingRoutes = join(root, "apps", "main-website", "src", "app", "account", "listings", "[id]");

const read = (...parts) => readFileSync(join(...parts), "utf8");

/** The per-listing route folders whose `page.tsx` only redirects. */
function redirectOnlyRoutes() {
  const stubs = [];
  for (const entry of readdirSync(listingRoutes, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    let page;
    try {
      page = read(listingRoutes, entry.name, "page.tsx");
    } catch {
      continue;
    }
    // A stub calls redirect() and renders no markup of its own.
    if (page.includes("redirect(") && !page.includes("return (")) stubs.push(entry.name);
  }
  return stubs;
}

test("the editor consolidation left redirect-only stubs behind", () => {
  const stubs = redirectOnlyRoutes();
  // If these ever render again, this test's premise is gone and it should be re-read, not deleted.
  for (const expected of ["about", "hours", "links", "photos"]) {
    assert.ok(
      stubs.includes(expected),
      `/${expected} was a redirect-only stub when this test was written; it no longer is. ` +
        "Re-read the rule below before changing it.",
    );
  }
});

/** Every path handed to revalidatePath() in one file, as written. */
function revalidatedPaths(source) {
  return [...source.matchAll(/revalidatePath\(\s*([`"'])([^`"']*)\1/g)].map((match) => match[2]);
}

test("no owner action revalidates a route that only redirects", () => {
  const stubs = redirectOnlyRoutes();

  for (const entry of readdirSync(listingRoutes, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    let actions;
    try {
      actions = read(listingRoutes, entry.name, "actions.ts");
    } catch {
      continue;
    }

    /* Only the argument of a revalidatePath call, never the prose around it: these files explain
       the bug in comments that necessarily name the dead routes, and a test that read those would
       fail on its own documentation. */
    for (const path of revalidatedPaths(actions)) {
      const last = path.split("/").pop();
      assert.ok(
        !stubs.includes(last),
        `${entry.name}/actions.ts revalidates "${path}", and /${last} is a redirect-only stub ` +
          "that renders nothing. Use revalidateEditor from @/lib/editor-paths.",
      );
    }
  }
});

test("every section action refreshes the editor through the one helper", () => {
  for (const section of ["about", "hours", "links", "photos"]) {
    const actions = read(listingRoutes, section, "actions.ts");
    assert.match(
      actions,
      /revalidateEditor/,
      `${section}/actions.ts must call revalidateEditor so both editor addresses are refreshed.`,
    );
    assert.ok(
      !actions.includes("revalidatePath"),
      `${section}/actions.ts calls revalidatePath directly. The editor's addresses live in ` +
        "@/lib/editor-paths so that adding a third one is a single edit.",
    );
  }
});

test("the helper names both addresses the editor is served at", () => {
  const helper = read(root, "apps", "main-website", "src", "lib", "editor-paths.ts");
  assert.match(helper, /\/account\/listings\/\$\{listingId\}\/edit/);
  assert.match(helper, /\/account\/listings\/new\/\$\{listingId\}/);
});

test("the second editor address really is the same screen", () => {
  // If this stops re-exporting the editor, revalidating it is pointless and the helper should shrink.
  const alias = read(
    root, "apps", "main-website", "src", "app", "account", "listings", "new", "[id]", "page.tsx",
  );
  assert.match(alias, /export \{ default \} from "\.\.\/\.\.\/\[id\]\/edit\/page"/);
});
