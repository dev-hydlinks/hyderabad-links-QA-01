import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, statSync, readFileSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * No DML statement uses a bare `OUTPUT` clause against a table that has a trigger.
 *
 * SQL Server refuses it outright:
 *
 *     The target table 'dbo.listings' of the DML statement cannot have any enabled triggers if
 *     the statement contains an OUTPUT clause without INTO clause.
 *
 * Four statements did exactly that, and each one broke a feature completely rather than
 * intermittently:
 *
 *     StagedListings.GetOrCreatePlaceholderAsync   "Add your business" -> every attempt
 *     StagedListings.CreateAsync                   editing a live listing
 *     TaxonomyWriter.InsertLocalityAsync           an admin adding an area
 *     TaxonomyWriter.InsertCategoryAsync           an admin adding a category
 *
 * <b>Why nothing caught it.</b> The .NET suite deliberately needs no database, so a statement that
 * only SQL Server can reject is invisible to it. The statements compile, the C# is correct, and the
 * SQL is valid against the same table without a trigger. The owner saw
 * "Something went wrong. Please try again." because the 500 carried no `detail` for the website to
 * read. The only way to catch this class without a database is to read the source, which is what
 * this does.
 *
 * The fix in each case is `OUTPUT INSERTED.<col> INTO @table (<col>)` followed by a `SELECT` from
 * that table variable, which is allowed on a triggered table and returns the same scalar.
 *
 * <b>TRIGGERED is derived from the migrations, not assumed.</b> A new trigger added without
 * updating this list would make the check silently narrower, so the second test fails when the
 * migrations create a trigger on a table this list does not name.
 */

const here = dirname(fileURLToPath(import.meta.url));
const apiRoot = join(here, "..", "backend", "BusinessDirectory.Api");
const migrationsDir = join(here, "..", "database", "sqlserver", "migrations");

/** Tables carrying a trigger, per `database/sqlserver/migrations`. */
const TRIGGERED = ["dbo.listings", "dbo.localities", "dbo.categories", "dbo.audit_logs"];

function csFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    if (entry === "bin" || entry === "obj") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...csFiles(full));
    else if (entry.endsWith(".cs")) out.push(full);
  }
  return out;
}

/**
 * Statements with a bare `OUTPUT`, paired with the table they target.
 *
 * The target is searched for in the preceding few lines because these are multi-line verbatim
 * strings: `INSERT INTO dbo.listings` and the `OUTPUT` sit on different lines.
 */
function bareOutputTargets() {
  const found = [];
  for (const file of csFiles(apiRoot)) {
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((line, index) => {
      if (!/OUTPUT\s+INSERTED\./i.test(line)) return;
      if (/\bINTO\b/i.test(line)) return;   // the safe form
      const preceding = lines.slice(Math.max(0, index - 8), index + 1).join(" ");
      const match = preceding.match(/(?:INSERT\s+INTO|UPDATE|MERGE(?:\s+INTO)?)\s+(dbo\.[a-z_]+)/i);
      found.push({
        where: `${relative(apiRoot, file)}:${index + 1}`,
        target: match ? match[1].toLowerCase() : null,
      });
    });
  }
  return found;
}

test("no bare OUTPUT clause targets a table that has a trigger", () => {
  const offenders = bareOutputTargets()
    .filter((hit) => hit.target !== null && TRIGGERED.includes(hit.target))
    .map((hit) => `${hit.where} -> ${hit.target}`)
    .sort();

  assert.deepEqual(
    offenders,
    [],
    "SQL Server rejects these outright, so the feature fails every time. Use " +
      "`OUTPUT INSERTED.<col> INTO @t (<col>)` and SELECT from @t:\n  " + offenders.join("\n  "),
  );
});

test("every table the migrations put a trigger on is in TRIGGERED", () => {
  const declared = new Set();
  for (const file of readdirSync(migrationsDir)) {
    if (!file.endsWith(".sql")) continue;
    const sql = readFileSync(join(migrationsDir, file), "utf8");
    for (const match of sql.matchAll(/CREATE\s+(?:OR\s+ALTER\s+)?TRIGGER\s+\S+\s+ON\s+(dbo\.)?([a-z_]+)/gi)) {
      declared.add(`dbo.${match[2].toLowerCase()}`);
    }
  }

  const missing = [...declared].filter((table) => !TRIGGERED.includes(table)).sort();
  assert.deepEqual(
    missing,
    [],
    `a migration adds a trigger to these, so a bare OUTPUT against them would be refused at ` +
      `runtime and this check would not notice. Add them to TRIGGERED:\n  ${missing.join("\n  ")}`,
  );
});

test("the four statements that failed now use the INTO form", () => {
  // Named individually: a regression that reverted one of them would otherwise only show up as the
  // first test passing with a smaller list.
  for (const [file, count] of [
    [join("Listings", "StagedListings.cs"), 2],
    [join("Listings", "TaxonomyWriter.cs"), 2],
  ]) {
    const source = readFileSync(join(apiRoot, file), "utf8");
    const into = [...source.matchAll(/OUTPUT\s+INSERTED\.\w+\s+INTO\s+@\w+/gi)].length;
    assert.equal(
      into,
      count,
      `${file} must keep its ${count} OUTPUT ... INTO statements; found ${into}`,
    );
  }
});
