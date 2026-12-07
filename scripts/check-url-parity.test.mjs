import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The website and the API agree about the shape of every public URL.
 *
 * Two codebases describe one URL scheme. The API puts a `url` on every listing it returns and
 * fills the sitemap (`Listings/PublicUrl.cs`); the website writes the links, the canonical tags
 * and the breadcrumbs (`lib/urls.ts`). Nothing forces them to match, and the way this goes wrong is
 * silent: a link pointing at a path no route answers is a 404 that nothing logs and no test sees.
 *
 * It has gone wrong before, twice, and both are on the record in this repository. The staff site
 * spent its whole life asking to revalidate `/{city}/{locality}/{category}`, a shape the public
 * site had no route for, so that refresh never once worked -- `check-revalidate-paths.test.mjs` is
 * the test written about it. And the homepage kept its own copy of the category-path expression,
 * lost its interpolations, and pointed every chip on the busiest page on the site at `//`.
 *
 * <b>How the two are compared.</b> Not by running them -- one is C# -- but by reducing each
 * template to the *roles* of what it interpolates. `$"/{citySlug}/{localitySlug}"` and
 * `` `/${city}/${localitySlug}` `` both reduce to `/{city}/{locality}`, so the names may differ
 * while the shape may not. That is the property worth holding: a swapped pair of segments, a
 * dropped one or an added one all change the shape, and all of them are 404s.
 */

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..");
/* Comments go first, on both sides. Both files explain the scheme at length and quote the very
   function names this reads for -- `urls.ts` names `categoryPath()` in its own history note -- and
   an unstripped reader found that sentence, started matching there, and reported `cityPath`'s shape
   as `categoryPath`'s. A reader that can match prose is a test that can pass for the wrong
   reason. */
const stripComments = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^\s*\/\/.*$/gm, "");

const csharpSource = readFileSync(
  join(repoRoot, "backend", "BusinessDirectory.Api", "Listings", "PublicUrl.cs"),
  "utf8",
);
const typescriptSource = readFileSync(
  join(repoRoot, "apps", "main-website", "src", "lib", "urls.ts"),
  "utf8",
);

const csharp = stripComments(csharpSource);
const typescript = stripComments(typescriptSource);

/* The two halves of each file: the canonical builders, and the legacy ones kept for the redirect
   map. Split rather than searched whole, because `ForListing` and `listingPath` each exist on both
   sides of the cutover and a reader that took the first match would compare the wrong pair. */
const splitAt = (source, marker) => {
  const index = source.indexOf(marker);
  assert.ok(index > 0, `could not find ${marker}`);
  return [source.slice(0, index), source.slice(index)];
};
const [csCanonical, csLegacy] = splitAt(csharp, "class Legacy");
const [tsCanonical, tsLegacy] = splitAt(typescript, "export const legacy");

/**
 * What an interpolated identifier is *about*, so the two languages' names can differ.
 *
 * Deliberately exhaustive rather than defaulting: an identifier this does not know throws, so a new
 * segment cannot be introduced on one side and quietly compared as something else.
 */
function roleOf(identifier) {
  const name = identifier.trim();
  if (/^(city|citySlug)$/.test(name)) return "city";
  if (/^(locality|localitySlug|area)$/.test(name)) return "locality";
  if (/^(category|categorySlug|parentCategorySlug|parentSlug)$/.test(name)) return "category";
  if (/^(listing|listingSlug|slug)$/.test(name)) return "listing";
  if (name === "ReservedFirstSegment") return "areas-literal";
  throw new Error(`check-url-parity does not know what "${name}" is; add it to roleOf`);
}

/** `$"/{citySlug}/{localitySlug}"` -> `/{city}/{locality}`. */
function shapeOfCSharp(body) {
  const template = /\$"([^"]+)"/.exec(body);
  assert.ok(template, `no interpolated string in: ${body}`);
  return template[1].replace(/\{([^}]+)\}/g, (_, inner) => {
    const role = roleOf(inner);
    return role === "areas-literal" ? "areas" : `{${role}}`;
  });
}

/** `` `/${city}/${localitySlug}` `` -> `/{city}/{locality}`. */
function shapeOfTypeScript(body) {
  const template = /`([^`]+)`/.exec(body);
  assert.ok(template, `no template literal in: ${body}`);
  return template[1].replace(/\$\{([^}]+)\}/g, (_, inner) => `{${roleOf(inner)}}`);
}

/** The one expression a named builder returns, as written. */
function bodyOf(source, pattern, what) {
  const match = pattern.exec(source);
  assert.ok(match, `could not find ${what}`);
  return match[1];
}

/* An expression-bodied C# method: `ForCity(string citySlug) => $"/{citySlug}";`. `[^;]+` is safe
   because every one of these is a single expression, ternaries included. */
const csIn = (source, name) =>
  shapeOfCSharp(
    bodyOf(source, new RegExp(`\\b${name}\\(\\s*[^)]*\\)\\s*=>\\s*([^;]+);`), `${name} in PublicUrl.cs`),
  );

/* A TypeScript builder, whether declared `export function name(...)` or as a method on the
   `legacy` object. Both end `: string {` then `return <one expression>;`. */
const tsIn = (source, name) =>
  shapeOfTypeScript(
    bodyOf(
      source,
      new RegExp(`\\b${name}\\(\\s*[^)]*\\)\\s*:\\s*string\\s*\\{\\s*return\\s+([^;]+);`),
      `${name} in urls.ts`,
    ),
  );

const cs = (name) => csIn(csCanonical, name);
const ts = (name) => tsIn(tsCanonical, name);

test("the readers find a shape for every builder, so the rest of this file means something", () => {
  // Guards the guard: a regex that silently matched nothing would make every assertion below pass.
  assert.equal(cs("ForCity"), "/{city}");
  assert.equal(ts("cityPath"), "/{city}");
});

test("the canonical shapes are the same on both sides", () => {
  const pairs = [
    ["ForCity", "cityPath"],
    ["ForCityCategory", "categoryPath"],
    ["ForLocality", "localityPath"],
    ["ForLocalityCategory", "localityCategoryPath"],
    ["ForListing", "listingPath"],
  ];

  for (const [apiName, webName] of pairs) {
    assert.equal(
      ts(webName),
      cs(apiName),
      `urls.ts ${webName}() and PublicUrl.cs ${apiName}() disagree about the URL shape`,
    );
  }
});

test("the shapes are the ones decisions D61 and D82 settled on", () => {
  /* Pinned, not just compared. Two sides agreeing on the wrong thing is still wrong.

     A landing page's address says where it is -- city first, then the area or the kind of business
     (D61). A *business* address does not carry the city (D82): it is the page that has to rank,
     and its three segments are what somebody searches -- what the business does, where it is,
     which business. The city in front of it repeated what the area already said, on every listing
     URL in the directory. */
  assert.equal(cs("ForCity"), "/{city}");
  assert.equal(cs("ForCityCategory"), "/{city}/{category}");
  assert.equal(cs("ForLocality"), "/{city}/{locality}");
  assert.equal(cs("ForLocalityCategory"), "/{city}/{locality}/{category}");
  assert.equal(cs("ForListing"), "/{category}/{locality}/{listing}");

  // And no business address has a city segment left in it, which is the whole of D82.
  assert.ok(
    !cs("ForListing").includes("{city}"),
    "a business address must not carry a city segment",
  );
  assert.ok(
    !ts("listingPath").includes("{city}"),
    "a business address must not carry a city segment",
  );
});

test("a locality page and a taxonomy page are the same depth, which is why the registry exists", () => {
  /* Not an accident to be tidied up. Both are one segment under the city, and nothing in the path
     says which is which -- so a locality slugged "restaurants" and the subcategory of that name
     cannot both exist. `dbo.url_slugs` (S0038) has `PRIMARY KEY (scope, slug)` for exactly this,
     and refuses the second one at write time rather than letting the site serve whichever query
     happened to run first. */
  const depth = (shape) => shape.split("/").filter((segment) => segment !== "").length;

  assert.equal(depth(cs("ForLocality")), depth(cs("ForCityCategory")));
  assert.equal(depth(ts("localityPath")), depth(ts("categoryPath")));

  /* The shapes differ in their *roles* and must: the two pages are different pages. What collides
     is the address, and only the registry can tell them apart -- nothing in the URL can. */
  assert.notEqual(cs("ForLocality"), cs("ForCityCategory"));
});

test("the legacy shapes still exist on both sides, so the redirect map can be proved", () => {
  /* Dead-looking and not dead. The cutover redirect is deterministic -- the old path and the new
     one are both functions of the same row -- so `url-map` builds both for every active listing,
     locality and category and checks the first 308s to the second. Deleting either side would
     leave the migration asserted rather than proved. */
  assert.equal(csIn(csLegacy, "ForTopCategory"), "/{category}");
  assert.equal(csIn(csLegacy, "ForCategory"), "/{category}/{category}");
  assert.equal(csIn(csLegacy, "ForListing"), "/{category}/{category}/{listing}");
  assert.equal(csIn(csLegacy, "ForArea"), "/areas/{locality}");
  assert.equal(csIn(csLegacy, "ForAreaCategory"), "/areas/{locality}/{category}");

  /* The city-first business address, which this directory published between the two cutovers and
     which is therefore the shape that is actually indexed and linked. `url-map` proves it 308s to
     the new one, and `UrlTombstones` retires it alongside the new one when a listing is deleted. */
  assert.equal(csIn(csLegacy, "ForCityListing"), "/{city}/{locality}/{category}/{listing}");

  // And the website's own copies, which `/api/revalidate` reads the old shape from.
  assert.equal(tsIn(tsLegacy, "areaPath"), "/areas/{locality}");
  assert.equal(tsIn(tsLegacy, "areaCategoryPath"), "/areas/{locality}/{category}");
  assert.equal(tsIn(tsLegacy, "categoryPath"), "/{category}/{category}");
  assert.equal(tsIn(tsLegacy, "topCategoryPath"), "/{category}");
  assert.equal(tsIn(tsLegacy, "listingPath"), "/{category}/{category}/{listing}");
  assert.equal(tsIn(tsLegacy, "cityListingPath"), "/{city}/{locality}/{category}/{listing}");
});

test("the reserved first segment is one word in one place", () => {
  /* `/areas` is reserved on both sides: the A–Z index is a real page that must never redirect, and
     `/areas/{locality}` lives on as a permanent redirect. A city or locality slugged "areas" would
     shadow one of them, which is why `UrlSlugs.ReservedFirstSegments` refuses it. */
  assert.match(csharp, /ReservedFirstSegment = "areas"/);
  assert.match(typescript, /areasIndex: "\/areas"/);
});
