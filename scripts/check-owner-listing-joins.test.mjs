import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The owner's listing query must not require a category.
 *
 * A placeholder — the row "Add your business" creates before the owner has typed anything — writes
 * only into `dbo.listings`. It has no row in `listing_categories` at all. `OwnedListingSelect`
 * joined that table inner, so the listing the API had *just created* was invisible to the query
 * that reads it back: `LoadOwned` returned null, `StartNewListing` returned `Results.Ok(null)`, and
 * that is a 200 with an empty body. The website could not parse it and the owner was told the
 * server's reply was incomplete.
 *
 * The listing was created every single time. Only the reply was missing — which is why pressing
 * Start repeatedly never produced duplicates (a filtered unique index enforces one placeholder per
 * owner) and why nothing appeared in the API's error log: there was no error to log.
 *
 * The same joins kept placeholders out of My Listings, a few lines below a comment promising that
 * a placeholder *is* listed, so an owner who started a business had no way back to it.
 *
 * `pcparent` matters for a second reason: a primary category at the top tier has a NULL
 * `parent_id`, and an inner join dropped those listings too.
 *
 * <b>Why a source check.</b> This can only fail against a real database, and the .NET suite is
 * hermetic by design — `TestEnvironment.cs` sets an unusable connection string so nothing connects.
 * A query that is valid SQL and returns the wrong number of rows is invisible to it. Reading the
 * text is what can run in CI. A behavioural check belongs in `database/sqlserver/checks/`, which is
 * run by hand against a chosen target.
 */

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(
  join(here, "..", "backend", "BusinessDirectory.Api", "Endpoints", "OwnerListingEndpoints.cs"),
  "utf8",
);

/** The query body, from the constant to the end of its verbatim string. */
function ownedListingSelect() {
  const start = source.indexOf("private const string OwnedListingSelect");
  assert.notEqual(start, -1, "OwnedListingSelect has been renamed — update this check");
  const end = source.indexOf('";', start);
  assert.notEqual(end, -1, "could not find the end of OwnedListingSelect");
  return source.slice(start, end);
}

/** Tables a listing may legitimately have no row in. */
const OPTIONAL = ["dbo.listing_categories", "dbo.categories"];

for (const table of OPTIONAL) {
  test(`OwnedListingSelect joins ${table} with LEFT`, () => {
    const query = ownedListingSelect();

    // Every join onto this table, with whatever precedes JOIN on the same line.
    const joins = [...query.matchAll(new RegExp(`(\\w*)\\s*JOIN\\s+${table.replace(".", "\\.")}\\b`, "gi"))];
    assert.ok(joins.length > 0, `OwnedListingSelect no longer joins ${table} — update this check`);

    const inner = joins.filter((m) => m[1].toUpperCase() !== "LEFT");
    assert.equal(
      inner.length,
      0,
      `${inner.length} inner join(s) onto ${table}. A listing with no category yet — which is ` +
        `every listing at the moment it is created — would vanish from this query, and the ` +
        `endpoint would answer 200 with an empty body`,
    );
  });
}

test("the DTO lets the category and the public URL be absent", () => {
  // If the query can return no category, the shape it is read into has to say so, or the reader
  // throws on the NULL instead of the query dropping the row. Same bug, one layer out.
  for (const field of ["string? CategorySlug", "string? CategoryName", "string? Url"]) {
    assert.ok(
      source.includes(field),
      `OwnerListingDto must declare \`${field}\`: a listing without a category has neither`,
    );
  }
});

test("the reader does not assume the category columns are present", () => {
  const reader = source.slice(source.indexOf("private static OwnerListingDto Read("));
  const body = reader.slice(0, reader.indexOf("\n    }"));

  assert.doesNotMatch(
    body,
    /var category = r\.GetString\(/,
    "the category must be read as nullable, or a placeholder throws where it used to vanish",
  );
  assert.match(
    body,
    /PublicUrl\.ForListing\([^)]*\)(?!!)/,
    "ForListing already answers null for a listing with no category; the ! that overrode that " +
      "must stay gone",
  );
});
