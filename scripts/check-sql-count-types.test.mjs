import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * A counted column is read back as the type SQL Server actually returns for it.
 *
 * <b>The bug this exists for.</b> `PageEligibilityReader` selected
 * `COUNT(DISTINCT f.id) AS listing_count` and read it with `reader.GetInt64(3)`. SQL Server's
 * `COUNT` returns <b>int</b> — with or without `DISTINCT` — and only `COUNT_BIG` returns
 * <b>bigint</b>. Npgsql used to widen an integer on request; `Microsoft.Data.SqlClient` does not,
 * so `GetInt64` on an `int` column throws
 * `InvalidCastException: Unable to cast object of type 'System.Int32' to type 'System.Int64'` on
 * the very first row.
 *
 * <b>What it cost, which is why this check is worth its length.</b> Both callers of that method are
 * the whole of the site's indexing decision, so `/api/v1/public/sitemap` and
 * `/api/v1/public/page-eligibility` answered 500 on every request. Neither failure was visible: the
 * website degrades rather than erroring on both, so the deployed QA site served a sitemap holding
 * eleven fixed pages and not one listing, locality or category — and `noindex, follow` on every
 * city-first page, because a missing verdict was read as "do not index". Every page rendered
 * perfectly throughout.
 *
 * <b>Why nothing else catches it.</b> This is the same trap as conversion bug 4 in
 * `docs/PROJECT_STATUS.md` ("`COUNT(*)` returns `int`, not `bigint`, so every reader that called
 * `GetInt64` threw"), hit again five weeks later. It is not a compile error — the ordinal is an
 * integer literal and the method exists — and the .NET integration tests deliberately run without
 * a database, so no test executes the SQL. `scripts/check-sql-columns.test.mjs` checks that a
 * column *name* exists; nothing checked that a column's *type* matched how it is read.
 *
 * <b>What it checks, exactly.</b> For each SQL string literal in the API: parse the outermost
 * `SELECT` list, note which positions are a bare `COUNT(` or `COUNT_BIG(` aggregate, then read the
 * positional `GetInt32(n)` / `GetInt64(n)` calls that follow in the same C# member and compare.
 * `COUNT` must be `GetInt32`, `COUNT_BIG` must be `GetInt64`.
 *
 * <b>What it deliberately does not check, stated rather than implied.</b> The scan reports its own
 * coverage, and `The_checker_reports_what_it_could_not_check` prints the count.
 *
 *   - A select list it cannot split unambiguously — a nested `SELECT` in a position, a `CASE` with
 *     a comma inside it that the depth counter cannot resolve, SQL built by concatenation or in a
 *     loop — is skipped whole rather than half-read.
 *   - A reader that is not a positional literal (`GetFieldValue<T>(i)`, an ordinal held in a
 *     variable, a helper taking a base offset) is skipped: the position cannot be established
 *     without following the code.
 *   - It cannot see `SUM`, which returns the type of its argument, or a count produced by a view.
 *     Those are real gaps and are not guessed at.
 *
 * A column read correctly here can still be wrong in the database. This bounds one specific
 * mistake, cheaply and without a connection; it does not replace running the thing.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const apiDir = join(root, "backend", "BusinessDirectory.Api");

/** Every `.cs` file under the API. */
function csharpFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry !== "bin" && entry !== "obj") out.push(...csharpFiles(full));
    } else if (entry.endsWith(".cs")) {
      out.push(full);
    }
  }
  return out;
}

/**
 * The verbatim string literals (`@"..."`) in a file, each with the offset it started at.
 *
 * Only `@"..."` forms, because that is how every multi-line query in this API is written. A `""`
 * inside one is an escaped quote and does not end it.
 */
function verbatimLiterals(text) {
  const out = [];
  let i = 0;
  while (i < text.length) {
    const start = text.indexOf('@"', i);
    if (start === -1) break;
    let j = start + 2;
    while (j < text.length) {
      if (text[j] === '"') {
        if (text[j + 1] === '"') {
          j += 2;
          continue;
        }
        break;
      }
      j += 1;
    }
    out.push({ start, text: text.slice(start + 2, j).split('""').join('"') });
    i = j + 1;
  }
  return out;
}

/**
 * Where the statement's own SELECT list begins, or null if there is no SELECT outside brackets.
 *
 * <b>This is the part that has to be right, and getting it wrong made the first draft of this check
 * useless.</b> Taking the first `SELECT` in the text finds the one inside the leading CTE — these
 * queries are written `WITH filed AS (SELECT li.id, lc.category_id FROM ...), complete AS (...)
 * SELECT c.level, ... COUNT(DISTINCT f.id) ...` — so the scan read `filed`'s two plain columns,
 * found no aggregate, and passed the very query it was written for. Mutation-checking it against
 * the real defect is what exposed that; the test at the bottom of this file now pins it.
 *
 * A CTE body is inside brackets, so the statement's own SELECT is the first one at bracket depth
 * zero. A `(SELECT COUNT_BIG(*) ...)` subquery in the select list is at depth one and is correctly
 * not mistaken for the start of the list.
 */
function outerSelectStart(sql) {
  let depth = 0;
  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    if (ch === "(") {
      depth += 1;
      continue;
    }
    if (ch === ")") {
      depth -= 1;
      continue;
    }
    if (depth !== 0) continue;
    // A keyword boundary before it, so `...SELECT` inside an identifier is not matched.
    if (!/select/i.test(sql.slice(i, i + 6))) continue;
    if (i > 0 && /[\w@#$]/.test(sql[i - 1])) continue;
    const after = /^SELECT\s+(?:TOP\s*\([^)]*\)\s*|DISTINCT\s+)?/i.exec(sql.slice(i));
    if (!after) continue;
    return i + after[0].length;
  }
  return null;
}

/**
 * Splits a SELECT list on its top-level commas.
 *
 * Returns null when the list cannot be split with confidence — an unbalanced bracket, or a nested
 * `SELECT` that makes a position's own type something this scan cannot reason about. Null means
 * "skipped", never "fine".
 */
function selectList(sql) {
  const start = outerSelectStart(sql);
  if (start === null) return null;

  const items = [];
  let depth = 0;
  let current = "";
  let i = start;
  for (; i < sql.length; i += 1) {
    const ch = sql[i];
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      if (depth === 0) return null; // the list ended inside an enclosing bracket: not ours to read
      depth -= 1;
    } else if (ch === "," && depth === 0) {
      items.push(current);
      current = "";
      continue;
    } else if (depth === 0 && /\s/.test(ch)) {
      // A top-level FROM ends the list.
      const rest = sql.slice(i);
      if (/^\s+FROM[\s(]/i.test(rest)) break;
    }
    current += ch;
  }
  if (depth !== 0) return null;
  items.push(current);
  return items.map((item) => item.trim()).filter((item) => item !== "");
}

/** `count`, `count_big`, or null for a position this scan has no opinion about. */
function aggregateKind(item) {
  // A nested SELECT in this position produces whatever it selected; not ours to judge.
  if (/\bSELECT\b/i.test(item)) {
    return /^\(\s*SELECT\s+COUNT_BIG\s*\(/i.test(item)
      ? "count_big"
      : /^\(\s*SELECT\s+COUNT\s*\(/i.test(item)
        ? "count"
        : null;
  }
  if (/^COUNT_BIG\s*\(/i.test(item)) return "count_big";
  if (/^COUNT\s*\(/i.test(item)) return "count";
  return null;
}

/**
 * The C# member (method body) containing an offset, as source text.
 *
 * Found by walking braces outward from the offset. Crude, and enough: the readers for a query are
 * always in the same method as the command that defines it in this codebase.
 */
function enclosingBlock(text, offset) {
  let depth = 0;
  let end = offset;
  for (let i = offset; i < text.length; i += 1) {
    if (text[i] === "{") depth += 1;
    else if (text[i] === "}") {
      if (depth === 0) {
        end = i;
        break;
      }
      depth -= 1;
    }
    end = i;
  }
  return text.slice(offset, end);
}

const EXPECTED = { count: "GetInt32", count_big: "GetInt64" };

test("a counted column is read as the type SQL Server returns for it", () => {
  const wrong = [];
  let positionsChecked = 0;

  for (const file of csharpFiles(apiDir)) {
    const rel = relative(root, file).split("\\").join("/");
    const text = readFileSync(file, "utf8");

    for (const literal of verbatimLiterals(text)) {
      if (!/\bSELECT\b/i.test(literal.text) || !/\bCOUNT(_BIG)?\s*\(/i.test(literal.text)) continue;
      const items = selectList(literal.text);
      if (!items) continue;

      const block = enclosingBlock(text, literal.start);
      for (const [index, item] of items.entries()) {
        const kind = aggregateKind(item);
        if (!kind) continue;

        /* The reader for this ordinal, if it is written as a positional literal. Both forms are
           looked for so a mismatch is reported rather than missed. */
        const int32 = new RegExp(`GetInt32\\(\\s*${index}\\s*\\)`).test(block);
        const int64 = new RegExp(`GetInt64\\(\\s*${index}\\s*\\)`).test(block);
        if (!int32 && !int64) continue; // read some other way, or not in this block

        positionsChecked += 1;
        const used = int64 ? "GetInt64" : "GetInt32";
        if (used !== EXPECTED[kind]) {
          const line = text.slice(0, literal.start).split("\n").length;
          wrong.push(
            `${rel}:${line} ordinal ${index} is ${kind.toUpperCase()}(...) ` +
              `(SQL ${kind === "count" ? "int" : "bigint"}) but is read with ${used}`,
          );
        }
      }
    }
  }

  assert.ok(
    positionsChecked > 0,
    "no counted column positions were checked at all, so this proved nothing",
  );
  assert.deepEqual(
    wrong,
    [],
    "SQL Server's COUNT returns int and COUNT_BIG returns bigint, and SqlClient does not widen " +
      "either on request — so each of these throws InvalidCastException on the first row:\n  " +
      wrong.join("\n  "),
  );
});

test("the checker reports what it could not check", () => {
  /* Printed rather than asserted on: the number moves whenever a query is added, and a check that
     fails on its own coverage changing would be noise. It is here so a reader can see that the scan
     covers something, and how much. */
  let literals = 0;
  let withCounts = 0;
  let splittable = 0;
  for (const file of csharpFiles(apiDir)) {
    for (const literal of verbatimLiterals(readFileSync(file, "utf8"))) {
      literals += 1;
      if (!/\bSELECT\b/i.test(literal.text) || !/\bCOUNT(_BIG)?\s*\(/i.test(literal.text)) continue;
      withCounts += 1;
      if (selectList(literal.text)) splittable += 1;
    }
  }
  console.log(
    `      SQL literals ${literals}; with a COUNT ${withCounts}; select list splittable ${splittable}`,
  );
  assert.ok(withCounts > 0);
});

test("the scanner actually catches the bug it was written for", () => {
  /* Mutation-checked in place: the real defect, as it was written, and the two correct forms. A
     scanner that passes everything is worse than none, and this project has twice had a check that
     passed while doing nothing. */
  const broken = selectList(
    "SELECT c.level, c.slug, (SELECT COUNT_BIG(*) FROM dbo.categories ch WHERE ch.parent_id = c.id) AS child_count, COUNT(DISTINCT f.id) AS listing_count, COUNT(DISTINCT cm.id) AS complete_count FROM dbo.categories c",
  );
  assert.deepEqual(broken?.map(aggregateKind), [null, null, "count_big", "count", "count"]);
  assert.equal(EXPECTED.count, "GetInt32");
  assert.equal(EXPECTED.count_big, "GetInt64");

  // A plain COUNT(*) in the first position, and COUNT_BIG(*) OVER () which is still a bigint.
  assert.deepEqual(selectList("SELECT COUNT(*) FROM dbo.listings")?.map(aggregateKind), ["count"]);
  assert.deepEqual(
    selectList("SELECT id, COUNT_BIG(*) OVER () AS total FROM owners")?.map(aggregateKind),
    [null, "count_big"],
  );

  // A list that cannot be split with confidence is skipped, not guessed at.
  assert.equal(selectList("UPDATE dbo.listings SET status = @status WHERE id = @id"), null);

  /* The CTE case, which is the one the first draft of this check got wrong and passed anyway.
     `PageEligibilityReader`'s real query is shaped exactly like this: two CTEs, then the statement's
     own SELECT with the counts in it. Reading the *first* SELECT in the text finds `filed`'s two
     plain columns and no aggregate at all, so the scan reported nothing and the live 500 stayed
     live. The list taken must be the outer one. */
  const withCte = selectList(
    "WITH filed AS (SELECT li.id, lc.category_id FROM dbo.listings li WHERE li.status = 'active')," +
      " complete AS (SELECT f.id FROM filed f)" +
      " SELECT c.level, c.slug," +
      " (SELECT COUNT_BIG(*) FROM dbo.categories ch WHERE ch.parent_id = c.id) AS child_count," +
      " COUNT(DISTINCT f.id) AS listing_count, COUNT(DISTINCT cm.id) AS complete_count" +
      " FROM dbo.categories c GROUP BY c.id",
  );
  assert.deepEqual(
    withCte?.map(aggregateKind),
    [null, null, "count_big", "count", "count"],
    "the outer SELECT list must be the one read, not the first CTE's",
  );
  // And the ordinals have to line up, because that is what is compared against the reader.
  assert.equal(withCte?.length, 5);
});
