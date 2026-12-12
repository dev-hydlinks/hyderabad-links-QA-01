import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * A staff sidebar never moves you to the other surface.
 *
 * The super-admin menu used to link a dozen sections at /admin: Reviews, Reports, Listing Changes,
 * Categories, Locations, Requests, Service Requests, SEO, Search, Blog and the two homepage panels.
 * They loaded -- a super sign-in keeps the admin session too -- but they loaded inside AdminChrome.
 * The SUPER ADMIN badge became ADMIN, the super sidebar was replaced by the admin one, and from
 * there every link led further into /admin. It was reported as losing super-admin access.
 *
 * The fix mounts each of those sections a second time under /super-admin, pointing at the same
 * screen component with `surface="super-admin"` so the links it draws stay on the surface it was
 * rendered on. This file guards the three things that fix depends on:
 *
 *   1. no row of either menu points across surfaces, and every row resolves to a real route;
 *   2. nothing under /super-admin renders the admin shell, and nothing under /admin the super one;
 *   3. a screen mounted on both surfaces builds its links from `surface`, never from a literal.
 */

const here = dirname(fileURLToPath(import.meta.url));
const staffSrc = join(here, "..", "apps", "staff-website", "src");
const appDir = join(staffSrc, "app");
const navFile = join(staffSrc, "components", "minia", "nav.ts");

/* Comments stripped before any scan. check-staff-chrome.test.mjs learned this the hard way: a
   layout's prose named the shell it had stopped applying, and the search was satisfied. */
const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/** The hrefs of one exported nav array, in order. */
function navHrefs(name) {
  const source = code(readFileSync(navFile, "utf8"));
  const start = source.indexOf(`export const ${name}`);
  assert.notEqual(start, -1, `${name} is not exported from nav.ts`);
  const end = source.indexOf("\n];", start);
  assert.notEqual(end, -1, `${name} has no end`);
  const block = source.slice(start, end);
  return [...block.matchAll(/href:\s*[`"]([^`"]+)[`"]/g)].map((m) => m[1]);
}

/**
 * Resolves a sidebar href to its `page.tsx`, the way the App Router would.
 *
 * Query strings are dropped: `/super-admin/listings?plan=free` is the listings route with a filter,
 * not a route of its own. A segment with no directory of its own falls back to a dynamic one, so
 * `/super-admin/blog/12` finds `blog/[id]`.
 */
function resolveRoute(href) {
  const path = href.split("?")[0];
  let dir = appDir;
  for (const segment of path.split("/").filter(Boolean)) {
    const literal = join(dir, segment);
    if (existsSync(literal) && statSync(literal).isDirectory()) {
      dir = literal;
      continue;
    }
    const dynamic = readdirSync(dir).find((entry) => /^\[.+]$/.test(entry));
    if (!dynamic) return null;
    dir = join(dir, dynamic);
  }
  return existsSync(join(dir, "page.tsx")) ? join(dir, "page.tsx") : null;
}

function files(dir, name) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...files(full, name));
    else if (!name || entry === name) out.push(full);
  }
  return out;
}

test("no super-admin sidebar row points at the admin surface", () => {
  const strays = navHrefs("SUPER_ADMIN_NAV").filter((href) => !href.startsWith("/super-admin"));
  assert.deepEqual(
    strays,
    [],
    "these rows would drop a super admin into the admin panel:\n  " + strays.join("\n  "),
  );
});

test("no admin sidebar row points at the super-admin surface", () => {
  // The admin session holds no super cookie at all, so such a row is a bounce to the other sign-in.
  const strays = navHrefs("ADMIN_NAV").filter((href) => !href.startsWith("/admin"));
  assert.deepEqual(strays, [], "these rows leave the admin surface:\n  " + strays.join("\n  "));
});

test("every sidebar row resolves to a route that exists", () => {
  const missing = [];
  for (const name of ["ADMIN_NAV", "SUPER_ADMIN_NAV"]) {
    for (const href of navHrefs(name)) {
      if (!resolveRoute(href)) missing.push(`${name}: ${href}`);
    }
  }
  assert.deepEqual(missing, [], "these rows are dead links:\n  " + missing.join("\n  "));
});

test("each surface renders only its own shell", () => {
  const wrong = [];
  for (const [surface, forbidden] of [
    ["admin", /\bSuperAdminChrome\b/],
    ["super-admin", /\bAdminChrome\b/],
  ]) {
    for (const file of files(join(appDir, surface), null)) {
      if (!/\.tsx?$/.test(file)) continue;
      /* `SuperAdminChrome` contains `AdminChrome`, so the admin pattern has to be anchored on a
         word boundary -- which \b gives, since `r` and `A` are both word characters... it does not.
         Hence the explicit exclusion below. */
      const text = code(readFileSync(file, "utf8"));
      const hit = surface === "super-admin"
        ? /(^|[^r])\bAdminChrome\b/.test(text.replace(/SuperAdminChrome/g, "SuperShell"))
        : forbidden.test(text);
      if (hit) wrong.push(relative(appDir, file));
    }
  }
  assert.deepEqual(
    wrong,
    [],
    "these files draw the other surface's sidebar, badge and header:\n  " + wrong.join("\n  "),
  );
});

/** The files under app/admin that a page under app/super-admin imports: the shared screens. */
function sharedScreens() {
  const shared = new Set();
  for (const page of files(join(appDir, "super-admin"), "page.tsx")) {
    const text = readFileSync(page, "utf8");
    for (const m of text.matchAll(/from\s+"@\/app\/(admin\/[^"]+)"/g)) {
      shared.add(join(appDir, m[1] + ".tsx"));
    }
  }
  return [...shared].sort();
}

test("the shared screens are the ones the super-admin menu needs", () => {
  // A smoke count: if the mirroring is ever deleted wholesale, the two tests below would pass on an
  // empty list and say nothing.
  assert.ok(
    sharedScreens().length >= 12,
    `only ${sharedScreens().length} screens are mounted on both surfaces`,
  );
});

test("every shared screen exists", () => {
  const missing = sharedScreens().filter((file) => !existsSync(file));
  assert.deepEqual(missing, [], "imported by a super-admin page but not on disk:\n  " + missing.join("\n  "));
});

test("a shared screen builds its links from the surface it was given", () => {
  const offenders = [];
  for (const screen of sharedScreens()) {
    /* The screen, and everything beside it: the sub-components it renders and the server actions it
       posts to all redirect and revalidate, and a literal in any of them lands on the other
       surface just as surely as one in the screen itself. */
    for (const file of files(dirname(screen), null)) {
      if (!/\.(tsx|ts)$/.test(file)) continue;
      const text = code(readFileSync(file, "utf8"));
      const literals = [...text.matchAll(/["'`](\/admin(?:\/[^"'`]*)?)["'`]/g)].map((m) => m[1]);
      if (literals.length > 0) offenders.push(`${relative(appDir, file)}: ${literals.join(", ")}`);
    }
  }
  assert.deepEqual(
    offenders,
    [],
    "these hard-code the admin surface, so the super-admin mount of the same screen links back " +
      "into /admin:\n  " + offenders.join("\n  "),
  );
});

test("each shared screen is mounted on both surfaces", () => {
  const unmounted = [];
  for (const screen of sharedScreens()) {
    const section = relative(join(appDir, "admin"), dirname(screen));
    for (const surface of ["admin", "super-admin"]) {
      const page = join(appDir, surface, section, "page.tsx");
      if (!existsSync(page)) unmounted.push(join(surface, section).split(sep).join("/"));
    }
  }
  assert.deepEqual(unmounted, [], "these mounts are missing:\n  " + unmounted.join("\n  "));
});
