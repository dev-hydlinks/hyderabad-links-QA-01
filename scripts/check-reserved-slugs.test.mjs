import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * No slug the API will hand out can be shadowed by a route the website already has.
 *
 * Every public page now lives under the city: `/hyderabad`, `/hyderabad/beeramguda`,
 * `/hyderabad/restaurants`. The website answers all of them from one catch-all,
 * `app/[...path]/page.tsx` — and Next.js prefers a literal folder over a dynamic one, so a static
 * route wins at every depth. `/blog` is the blog, whatever the taxonomy says.
 *
 * <b>Which makes a slug equal to a static route unreachable.</b> Name a city "blog" and its page is
 * the blog's; name a locality "search" and it has no page at all. Nothing fails: the save succeeds,
 * the sitemap advertises the URL, and the page it points at belongs to something else.
 * `UrlSlugs.ReservedFirstSegments` is what refuses those names at write time, and this is what
 * keeps that list honest as routes are added — because the list is in C# and the routes are
 * folders in a Next.js app, and nothing else connects them.
 *
 * The check runs one way on purpose. Every first-level route must be reserved; a reserved word
 * need not be a route. `favicon.ico`, `robots.txt`, `sitemap.xml` and `_next` are served by the
 * framework rather than by a folder, and a word may be reserved ahead of the page that will use
 * it.
 */

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..");
const appDir = join(repoRoot, "apps", "main-website", "src", "app");
const urlSlugs = readFileSync(
  join(repoRoot, "backend", "BusinessDirectory.Api", "Listings", "UrlSlugs.cs"),
  "utf8",
);

/** The words `ReservedFirstSegments` holds. */
function reservedWords() {
  const block = /ReservedFirstSegments\s*=\s*\[([\s\S]*?)\];/.exec(urlSlugs);
  assert.ok(block, "could not find ReservedFirstSegments in UrlSlugs.cs");
  return [...block[1].matchAll(/"([^"]+)"/g)].map((match) => match[1]);
}

/**
 * Every literal first segment the public app routes.
 *
 * A folder named `[x]` is a dynamic segment and claims no word. A folder in brackets-and-parens
 * `(group)` adds no segment at all, so its children are first-level routes too. A folder starting
 * with `_` is private and is not routed.
 */
function staticFirstSegments(dir = appDir) {
  const words = [];
  for (const entry of readdirSync(dir)) {
    if (!statSync(join(dir, entry)).isDirectory()) continue;
    if (entry.startsWith("_") || entry.startsWith("[")) continue;
    if (entry.startsWith("(") && entry.endsWith(")")) {
      words.push(...staticFirstSegments(join(dir, entry)));
      continue;
    }
    words.push(entry);
  }
  return words;
}

const reserved = reservedWords();
const routes = staticFirstSegments();

test("both lists are readable, so the rest of this file means something", () => {
  assert.ok(reserved.length > 15, `only read ${reserved.length} reserved words`);
  assert.ok(routes.length > 10, `only found ${routes.length} first-level routes`);
  for (const expected of ["areas", "blog", "search", "categories"]) {
    assert.ok(routes.includes(expected), `expected a /${expected} route`);
  }
});

test("every first-level route of the public site is a reserved slug", () => {
  const unreserved = routes.filter((word) => !reserved.includes(word)).sort();

  assert.deepEqual(
    unreserved,
    [],
    "these are folders in apps/main-website/src/app but not in UrlSlugs.ReservedFirstSegments, " +
      "so a city, area or category could be given one of these slugs and its page would be " +
      "unreachable:\n  " + unreserved.join("\n  "),
  );
});

test("the reserved list is sorted and has no duplicates, so a word can be found in it", () => {
  // It is read by a person adding a route, not only by code.
  assert.deepEqual(reserved, [...reserved].sort(), "ReservedFirstSegments must stay sorted");
  assert.equal(new Set(reserved).size, reserved.length, "ReservedFirstSegments has a duplicate");
});

test("the catch-all resolver agrees that a reserved word is not a page", () => {
  /* Belt and braces, and cheap. A reserved word is unreachable through Next.js anyway, but the
     resolver answering NotFound for one keeps the registry's claim and the resolver's behaviour
     saying the same thing — rather than the API cheerfully resolving `/blog` as a locality while
     the website serves the blog. */
  const resolver = readFileSync(
    join(repoRoot, "backend", "BusinessDirectory.Api", "Listings", "UrlResolver.cs"),
    "utf8",
  );
  assert.match(
    resolver.replace(/\/\*[\s\S]*?\*\//g, " "),
    /UrlSlugs\.IsReserved\(/,
    "UrlResolver must refuse a reserved first segment",
  );
});

test("the words the framework serves are reserved even though no folder exists for them", () => {
  /* These have no route folder, so the one-way check above cannot see them, and each one is a real
     collision: a locality slugged `robots.txt` would own a URL Next.js already answers. */
  for (const word of ["_next", "favicon.ico", "robots.txt", "sitemap.xml"]) {
    assert.ok(reserved.includes(word), `${word} must be reserved; the framework serves it`);
  }
});
