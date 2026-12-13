import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The homepage's shelf window is the same query in the C# and in the database check.
 *
 * <b>Why the copy exists.</b> `PublicHighlightsEndpoints.GetHighlights` fills every named shelf
 * with one `ROW_NUMBER` window instead of one query per shelf. That window is the part that could
 * be wrong — drop the `PARTITION BY` and the top eight listings across the whole site fill the
 * first shelf and leave the rest empty — and it cannot be exercised by a unit test, because it is
 * a string handed to SQL Server. `database/sqlserver/checks/homepage_shelf_window.sql` seeds two
 * shelves, runs the window and asserts the partitioning; to do that it has to hold a copy of the
 * query, reduced to the columns that decide the answer.
 *
 * <b>Why that copy needs a guard.</b> A copy that drifts is worse than no copy: the check goes on
 * passing, so the window looks tested while the thing actually running in production is something
 * else. Nothing in the build connects the two files — one is C#, one is T-SQL run by hand — so this
 * file is the only thing that notices. It reads both and fails if the partition, the ordering, the
 * row limit, the shelf size or the joins stop matching.
 *
 * It deliberately does <b>not</b> demand the whole query match. The check leaves out the card
 * columns and the `@city` filter, which is the reduction that makes it readable; what it keeps is
 * what the window's correctness depends on.
 */

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..");
const read = (...parts) => readFileSync(join(repoRoot, ...parts), "utf8");

const endpoints = read(
  "backend",
  "BusinessDirectory.Api",
  "Endpoints",
  "PublicHighlightsEndpoints.cs",
);
const check = read("database", "sqlserver", "checks", "homepage_shelf_window.sql");

/** SQL comments and line breaks are formatting, not meaning: both files are free to indent. */
const normalise = (sql) =>
  sql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\n]*/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/**
 * The one statement under test, cut out of the file around it.
 *
 * <b>Why scoping matters.</b> This endpoint serves three other shelves from the same file, and they
 * share most of this query's text — `li.status = 'active'` appears in all of them. A file-wide
 * search for a predicate therefore proves nothing about the shelved query: drop the filter from
 * this statement alone and the Featured query's copy still satisfies the search. That was a real
 * hole in an earlier version of this file, found by mutating the endpoint and watching these tests
 * pass. Everything below is read from the statement itself.
 *
 * Both markers run to the next semicolon, which is the statement's end in both files; neither
 * query contains one.
 */
function shelvedStatement(source, marker, where) {
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `could not find "${marker}" in ${where}`);
  const end = source.indexOf(";", start);
  assert.notEqual(end, -1, `"${marker}" in ${where} is not terminated by a semicolon`);
  return source.slice(start, end + 1);
}

/** The `ROW_NUMBER() OVER (...)` clause, which is the whole subject of this file. */
function windowClause(source, where) {
  const match = /ROW_NUMBER\(\)\s*OVER\s*\(([\s\S]*?)\)\s*AS rn/.exec(source);
  assert.ok(match, `could not find the ROW_NUMBER window in ${where}`);
  return normalise(match[1]);
}

/**
 * The `FROM`/`JOIN` block: which rows are even eligible for a shelf.
 *
 * The endpoint keeps its joins in the `CardJoins` constant and the check inlines them, so each is
 * read from where it actually lives. Anchoring the endpoint on the constant matters: a bare search
 * for `FROM dbo.listings` finds the Featured query first and runs on past it.
 */
function joinBlock(source, where) {
  const constant = /private const string CardJoins = @"([\s\S]*?)";/.exec(source);
  const sql = constant ? constant[1] : source;
  const match = /(FROM dbo\.listings li[\s\S]*?)(?:\n\s*WHERE|$)/.exec(sql);
  assert.ok(match, `could not find the FROM/JOIN block in ${where}`);
  return normalise(match[1]);
}

const endpointShelved = shelvedStatement(
  endpoints,
  "WITH shelved AS (",
  "PublicHighlightsEndpoints.cs",
);
const checkShelved = shelvedStatement(check, "INTO #shelved", "homepage_shelf_window.sql");

const endpointWindow = windowClause(endpointShelved, "PublicHighlightsEndpoints.cs");
const checkWindow = windowClause(checkShelved, "homepage_shelf_window.sql");

test("both files are readable, so the rest of this file means something", () => {
  /* Every assertion below is a comparison between two extracted strings. If an extraction silently
     returned nothing, they would all compare "" to "" and pass. */
  assert.ok(endpointWindow.length > 40, `extracted only "${endpointWindow}" from the endpoint`);
  assert.ok(checkWindow.length > 40, `extracted only "${checkWindow}" from the check`);
  assert.ok(endpointShelved.length > 300, `the endpoint's shelved statement read as ${endpointShelved.length} characters`);
  assert.ok(checkShelved.length > 300, `the check's shelved statement read as ${checkShelved.length} characters`);
});

test("the window clause is identical in the endpoint and the check", () => {
  /* One equality covers the partition column, the ordering column, the direction and the
     tie-break. Any of those changing in one file and not the other is drift. */
  assert.equal(
    checkWindow,
    endpointWindow,
    "the shelf window has drifted:\n" +
      `  endpoint: ROW_NUMBER() OVER (${endpointWindow})\n` +
      `  check:    ROW_NUMBER() OVER (${checkWindow})\n` +
      "update database/sqlserver/checks/homepage_shelf_window.sql to match, and re-run " +
      "`npm run db:check -- shelf`",
  );
});

test("the window partitions by shelf and orders newest-featured first", () => {
  /* Named separately from the equality above so that a failure says which property went, rather
     than only that two strings differ. These are the two things the check's seed data is built to
     detect: ten listings per shelf, and a featured_at order that disagrees with insert order. */
  assert.equal(endpointWindow, "PARTITION BY li.homepage_group_id ORDER BY li.featured_at DESC, li.name");
});

test("the row limit is the same comparison in both files", () => {
  /* `rn <= @take` and `rn < @take` differ by one card per shelf, which no payload diff in QA would
     have shown, because QA has no shelves. */
  const limitOf = (source, where) => {
    const match = /WHERE rn\s*(<=?|=)\s*(@\w+)/.exec(source);
    assert.ok(match, `could not find the row limit in ${where}`);
    return `${match[1]} ${match[2]}`;
  };

  assert.equal(
    limitOf(checkShelved, "homepage_shelf_window.sql"),
    limitOf(endpointShelved, "PublicHighlightsEndpoints.cs"),
    "the endpoint and the check disagree about how many cards a shelf holds",
  );
});

test("the check's @take is the endpoint's ShelfSize", () => {
  /* The limit being spelled the same is not enough: the check binds the parameter itself, so it
     could say `rn <= @take` with @take set to something the endpoint never uses and assert a shelf
     size that does not exist. */
  const shelfSize = /private const int ShelfSize = (\d+);/.exec(endpoints);
  assert.ok(shelfSize, "could not find ShelfSize in PublicHighlightsEndpoints.cs");

  const take = /DECLARE @take int = (\d+);/.exec(check);
  assert.ok(take, "could not find the @take declaration in homepage_shelf_window.sql");

  assert.equal(
    take[1],
    shelfSize[1],
    `the check seeds a shelf of ${take[1]} but the endpoint serves ${shelfSize[1]}`,
  );
});

test("the endpoint still binds ShelfSize to the parameter the window uses", () => {
  /* Otherwise the constant above is checked against a parameter nothing fills. */
  assert.match(endpoints, /command\.Parameters\.AddWithValue\("take", ShelfSize\)/);
});

test("both files restrict shelves to active, featured, shelved listings", () => {
  /* Three predicates, each of which the check has a seeded row for: a suspended listing that would
     sort first, and listings off the shelf entirely. A predicate dropped from the endpoint and not
     the check would leak a suspended business onto the homepage while the check kept passing. */
  const predicates = [
    "li.status = 'active'",
    "li.featured_at IS NOT NULL",
    "li.homepage_group_id IS NOT NULL",
  ];

  const endpointSql = normalise(endpointShelved);
  const checkSql = normalise(checkShelved);

  for (const predicate of predicates) {
    assert.ok(
      endpointSql.includes(predicate),
      `PublicHighlightsEndpoints.cs no longer filters on ${predicate}`,
    );
    assert.ok(
      checkSql.includes(predicate),
      `homepage_shelf_window.sql no longer filters on ${predicate}`,
    );
  }
});

test("the shelved query gets its joins from CardJoins", () => {
  /* The join comparison below reads the endpoint's side out of the `CardJoins` constant, because
     that is where it lives. If this statement stopped interpolating it and spelled its joins out,
     that comparison would be checking the check against a constant nothing uses. */
  assert.match(endpointShelved, /\{CardJoins\}/);
});

test("the check joins exactly what a card joins", () => {
  /* The joins decide eligibility, not just columns: `listing_categories ... is_primary = 1` is
     inner on purpose, so a listing with no primary category is off the shelf. If the endpoint
     gained or lost a join, the check would be seeding rows for a different population. */
  assert.equal(
    joinBlock(check, "homepage_shelf_window.sql"),
    joinBlock(endpoints, "PublicHighlightsEndpoints.cs"),
    "the check's joins no longer match CardJoins in PublicHighlightsEndpoints.cs",
  );
});

test("the check names the endpoint it copies, so the next reader can find it", () => {
  /* The guard only helps somebody who knows it exists. */
  assert.match(check, /PublicHighlightsEndpoints\.GetHighlights/);
  assert.match(check, /scripts\/check-homepage-shelf-window\.test\.mjs/);
});
