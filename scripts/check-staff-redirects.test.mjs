import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Every path a staff server action redirects to is a page that exists.
 *
 * `/admin/categories` and `/admin/locations` both declared their redirect targets as
 * `"/categories?done="` and `"/locations?error="` -- without the `/admin` prefix the rest of the
 * app uses. Those are not routes, so all eight actions on those two screens (add, rename, switch
 * on or off, delete) finished by sending the administrator to the staff 404 page. The work itself
 * had already been done: the API returned 204, the list was revalidated, and the line directly
 * above each redirect, `revalidatePath("/admin/categories")`, named the right path. Only the person
 * using it ever found out, because they landed on "That screen does not exist" and could not tell
 * whether the category had been deleted.
 *
 * Nothing could have caught it below this level. The HTTP call succeeded, the types were right, and
 * `redirect()` takes any string. It needs the route tree to be the judge, which is what this does.
 */

const here = dirname(fileURLToPath(import.meta.url));
const appDir = join(here, "..", "apps", "staff-website", "src", "app");

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

const files = walk(appDir);

/** The routes the app actually serves, as segment arrays. Route groups "(x)" do not appear in URLs. */
const routes = files
  .filter((f) => /[/\\](page|route)\.tsx?$/.test(f))
  .map((f) =>
    relative(appDir, dirname(f))
      .split(/[/\\]/)
      .filter((s) => s !== "" && !s.startsWith("(")),
  );

/**
 * Redirect targets, with template expressions reduced to a single dynamic segment. `${id}` in a
 * path becomes one unknown segment, which is what it is.
 */
function targetsIn(source) {
  const found = [];
  // redirect("..."), redirect('...') and redirect(`...`)
  for (const m of source.matchAll(/redirect\(\s*(["'`])([^"'`]*)\1/g)) found.push(m[2]);
  // the two screens that kept their targets in a constant
  for (const m of source.matchAll(/^\s*const \w+ = (["'`])(\/[^"'`]*)\1/gm)) found.push(m[2]);
  /* ...and the screens where that constant became a function of the surface:
     `const DONE = (surface: StaffSurface) => `/admin/categories?done=``. */
  for (const m of source.matchAll(/^\s*const \w+ = \([^)]*\) =>\s*(["'`])(\/[^"'`]*)\1/gm)) found.push(m[2]);
  return found;
}

/**
 * Both mounts of a screen that is served on both surfaces.
 *
 * The sections the super-admin menu shares with the admin one -- reviews, categories, blog and the
 * rest -- are one component mounted at /admin/x and again at /super-admin/x, so their actions can
 * no longer name a prefix: they build it with `sectionPath(surface, "/x")`. Substituting each
 * surface's prefix back in gives this scan the two real paths to check, and keeps it honest about
 * both. Without it the targets simply disappeared from the scan, and the guard that exists because
 * eight redirects once pointed at nothing would have gone quiet on a dozen screens.
 */
function expand(source, prefix) {
  /* A surrounding `${...}` is taken with it: these calls are nearly always interpolated into a
     template -- `` `${sectionPath(surface, "/blog")}?done=` `` -- and leaving the braces behind
     turns the result into a path with a `${` in it, which matches no route and no pattern here. */
  const quoted = String.raw`(["'\`])([^"'\`]*)\1`;
  const of = (call) => new RegExp(String.raw`\$?\{?\s*${call}\s*\}?`, "g");
  return source
    .replace(of(String.raw`sectionPath\(\s*surface\s*,\s*${quoted}\s*\)`), `${prefix}$2`)
    .replace(of(String.raw`bothSurfacePaths\(\s*${quoted}\s*\)`), `${prefix}$2`);
}

const actionSources = files
  .filter((f) => /\.tsx?$/.test(f))
  .map((f) => [relative(appDir, f), readFileSync(f, "utf8")])
  .filter(([, src]) => src.includes("redirect(") || /const \w+ = "\//.test(src) || src.includes("sectionPath("));

const targets = [];
for (const [file, source] of actionSources) {
  const raws = ["/admin", "/super-admin"].flatMap((prefix) => targetsIn(expand(source, prefix)));
  for (const raw of raws) {
    if (!raw.startsWith("/")) continue; // not a path
    const pathOnly = raw.split("?")[0].split("#")[0];
    const segments = pathOnly
      .split("/")
      .filter((s) => s !== "")
      // "${listingId}" and "" (a trailing slash before an interpolation) are unknown segments
      .map((s) => (s.includes("${") ? "*" : s));
    if (pathOnly.endsWith("/")) segments.push("*");
    targets.push({ file, raw, segments });
  }
}

/** A target matches a route when the lengths agree and each segment agrees. */
function resolves(segments) {
  return routes.some(
    (route) =>
      route.length === segments.length &&
      route.every((routeSeg, i) => {
        const target = segments[i];
        if (target === "*") return true; // unknown value: any segment here is possible
        if (routeSeg.startsWith("[")) return true; // a dynamic route accepts a literal
        return routeSeg === target;
      }),
  );
}

test("the scan finds the staff route tree and its redirects", () => {
  // Guards the guard: with no routes or no targets, every assertion below passes by vacuity.
  assert.ok(routes.length > 30, `only found ${routes.length} staff routes`);
  assert.ok(targets.length > 20, `only found ${targets.length} redirect targets`);
  assert.ok(
    routes.some((r) => r.join("/") === "admin/categories"),
    "the route tree should contain admin/categories",
  );
  // And that the surface substitution above is doing something: these are the shared mounts.
  assert.ok(
    targets.some((t) => t.segments.join("/") === "super-admin/categories"),
    "no redirect resolved onto the super-admin mount of a shared screen",
  );
});

test("every staff redirect target is a route that exists", () => {
  const broken = targets
    .filter((t) => !resolves(t.segments))
    .map((t) => `${t.file} redirects to ${JSON.stringify(t.raw)}`);

  assert.deepEqual(
    [...new Set(broken)],
    [],
    "these redirects send staff to a page that does not exist:\n  " + [...new Set(broken)].join("\n  "),
  );
});

test("a missing route prefix is actually caught", () => {
  // Proves the matcher is not permissive enough to have let the original bug through.
  assert.equal(resolves(["categories"]), false, "'/categories' must not resolve");
  assert.equal(resolves(["locations"]), false, "'/locations' must not resolve");
  assert.equal(resolves(["admin", "categories"]), true, "'/admin/categories' must resolve");
  assert.equal(resolves(["admin", "listings", "*"]), true, "'/admin/listings/${id}' must resolve");
});

/* ---------------------------------------------------------------- the sidebar

   The menus were reorganised: the Listings group became All / Free / Verified, the groups that
   pointed at "/Super/UnderConstruction" in the original were dropped rather than greyed, and the
   rows served from /admin became live on the super surface. Each of those is a chance to leave a
   link pointing nowhere, which is exactly what the route tree can answer. */

const navSource = readFileSync(
  join(here, "..", "apps", "staff-website", "src", "components", "minia", "nav.ts"),
  "utf8",
);

/** Every href in nav.ts, as a path with its query dropped. Template literals are included. */
function navHrefs() {
  const found = [];
  for (const m of navSource.matchAll(/href:\s*(["'`])([^"'`]+)\1/g)) found.push(m[2]);
  return found;
}

test("the scan finds the sidebar's links", () => {
  // Guards the guard: an empty list would make both assertions below pass by vacuity.
  assert.ok(navHrefs().length > 15, `only found ${navHrefs().length} sidebar links`);
});

test("every sidebar link points at a page that exists", () => {
  const broken = navHrefs()
    .map((href) => ({ href, path: href.split("?")[0] }))
    .filter(({ path }) => !resolves(path.split("/").filter((s) => s !== "")))
    .map(({ href }) => href);

  assert.deepEqual(
    [...new Set(broken)],
    [],
    "these sidebar rows link to a page that does not exist:\n  " + [...new Set(broken)].join("\n  "),
  );
});

test("no sidebar row is inert or misnamed", () => {
  /* `comingSoon` rendered a greyed row with a badge for a page this backend cannot serve. They are
     gone: a menu listing what does not exist costs more to read than it gains in shape. And "My
     listings" was never anybody's own listings -- it was the moderation queue under a name that
     implied ownership. */
  assert.doesNotMatch(navSource, /comingSoon:\s*true/, "a Coming Soon row is back in the sidebar");
  assert.doesNotMatch(navSource, /label:\s*"My ?[Ll]istings"/, '"My listings" is back in the sidebar');
});

test("the three Listings rows differ only by their plan filter", () => {
  /* They are one page with one filter between them. If two rows ever carried the same filter the
     sidebar could not tell them apart, and whichever was second would never light up. */
  const listingRows = navHrefs().filter((href) => /\/listings(\?|$)/.test(href));
  assert.ok(listingRows.length >= 6, `expected both panels' Listings rows, found ${listingRows.length}`);

  const plans = listingRows.map((href) => new URLSearchParams(href.split("?")[1] ?? "").get("plan") ?? "");
  for (const wanted of ["", "free", "verified"]) {
    assert.ok(plans.includes(wanted), `no Listings row asks for plan=${JSON.stringify(wanted)}`);
  }
});
