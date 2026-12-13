/**
 * A batched command reads every result set it asks for.
 *
 * `ReadSnapshotAsync` in `PublicResolveEndpoints` sends four `SELECT`s as one command and walks the
 * four result sets with `NextResultAsync`. That replaced four separate commands on four separate
 * pooled connections, and it is worth 0.44 s on the first render of every public page — measured, on
 * 2026-12-06: `/api/v1/public/resolve?path=hyderabad` answered in 0.583 s before and 0.148 s after,
 * which is the same as a single-query endpoint on the same host (0.147 s), because it now is one.
 *
 * **The hazard it introduces, and why a source check.** Four queries in one string are read
 * positionally. Someone adding a fifth `SELECT` to the batch — a perfectly reasonable thing to do
 * next, since each one added is now free — and not adding the `NextResultAsync` for it gets no
 * error of any kind: the extra rows are simply never read, the reader is disposed, and the snapshot
 * silently loses whatever that set was for. Nothing fails. The build passes, the tests pass, and the
 * resolver answers `notFound` for paths that exist.
 *
 * SqlClient cannot help here — an unread result set is not an error — and the .NET tests cannot,
 * because they are deliberately hermetic (CLAUDE.md) and this needs a database. So it is a scan:
 * count the statement-initial `SELECT`s in the batch, count the `NextResultAsync` calls in the
 * method that runs it, and require reads to equal sets minus one (the first set needs no advance).
 *
 * Mutation-checked both ways: deleting one `NextResultAsync` block fails it, and adding a fifth
 * `SELECT` to the batch without a reader fails it.
 *
 * It says nothing about *order*, which it cannot see — every column in that batch is a slug string,
 * so a swapped pair would read clean. Order is held by the numbered comments in the SQL, the
 * matching numbered comments at each read, and the seven-path comparison against the previous
 * implementation recorded in the audit.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const apiRoot = join(repoRoot, "backend", "BusinessDirectory.Api");

function csharpFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry !== "bin" && entry !== "obj") csharpFiles(full, out);
    } else if (entry.endsWith(".cs")) {
      out.push(full);
    }
  }
  return out;
}

/**
 * The source with comments and ordinary strings blanked out, offsets preserved.
 *
 * Verbatim literals are kept, because they are what is being read. Everything else becomes spaces
 * so that brace counting is not thrown by a `{` in a comment or a message.
 */
function blankNonCode(source) {
  const out = source.split("");
  const blank = (from, to) => {
    for (let i = from; i < to && i < out.length; i += 1) {
      if (out[i] !== "\n") out[i] = " ";
    }
  };

  for (let i = 0; i < source.length; i += 1) {
    if (source.startsWith("@\"", i)) {
      // A verbatim literal: skip over it untouched. `""` is an escaped quote inside one.
      let j = i + 2;
      while (j < source.length) {
        if (source[j] === '"') {
          if (source[j + 1] === '"') j += 2;
          else break;
        } else j += 1;
      }
      i = j;
    } else if (source.startsWith("//", i)) {
      const end = source.indexOf("\n", i);
      const stop = end === -1 ? source.length : end;
      blank(i, stop);
      i = stop;
    } else if (source.startsWith("/*", i)) {
      const end = source.indexOf("*/", i + 2);
      const stop = end === -1 ? source.length : end + 2;
      blank(i, stop);
      i = stop - 1;
    } else if (source[i] === '"') {
      let j = i + 1;
      while (j < source.length && source[j] !== '"') {
        if (source[j] === "\\") j += 1;
        j += 1;
      }
      blank(i, Math.min(j + 1, source.length));
      i = j;
    }
  }
  return out.join("");
}

/** Every verbatim literal in the file, with where it starts and ends. */
function verbatimLiterals(source) {
  const found = [];
  for (let i = 0; i < source.length; i += 1) {
    if (!source.startsWith('@"', i)) continue;
    let j = i + 2;
    while (j < source.length) {
      if (source[j] === '"') {
        if (source[j + 1] === '"') j += 2;
        else break;
      } else j += 1;
    }
    found.push({ start: i, end: j + 1, text: source.slice(i + 2, j).replace(/""/g, '"') });
    i = j;
  }
  return found;
}

/** SQL with its own comments removed, so a `;` or `SELECT` in prose is not counted. */
function stripSqlComments(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\n]*/g, " ");
}

/**
 * How many statements in this SQL return a result set.
 *
 * A statement starts at the beginning or after a `;` outside brackets and outside a quoted string.
 * `UNION ALL SELECT` is therefore not counted: it follows neither, and it is one result set with
 * the `SELECT` before it.
 *
 * **A statement may begin `WITH`.** It was not counted at all until the page-eligibility and
 * highlights batches arrived, because no batch had used a common table expression and a statement
 * starting with a keyword other than `SELECT` was taken to return nothing. That was a hole, not a
 * simplification: `WITH x AS (...) SELECT ... FROM x` returns a result set exactly like a bare
 * `SELECT`, so a CTE statement added to a batch without its `NextResultAsync` was the one shape
 * this file is for and the one shape it could not see. The CTE list is entirely parenthesised, so
 * the statement's real verb is the first keyword after it at bracket depth zero: `SELECT` counts,
 * and `WITH ... UPDATE` or `WITH ... DELETE` -- which are valid T-SQL -- do not.
 */
export function resultSetCount(sql) {
  const text = stripSqlComments(sql);
  const VERBS = /^(select|insert|update|delete|merge)\b/i;
  let depth = 0;
  let inString = false;
  let statementStart = true;
  /* Set when a statement began `WITH`: the next depth-zero verb then decides that statement,
     rather than the `WITH` itself. Cleared as soon as a verb is found, so a later `SELECT` inside
     the same statement -- a `UNION`, or a subquery that happens to sit at depth zero after a
     closing bracket -- cannot count a second time. */
  let awaitingVerb = false;
  let count = 0;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inString) {
      if (ch === "'") inString = ch === "'" && text[i + 1] === "'" ? (i += 1, true) : false;
      continue;
    }
    if (ch === "'") {
      inString = true;
      statementStart = false;
      continue;
    }
    if (ch === "(") depth += 1;
    else if (ch === ")") depth -= 1;
    else if (ch === ";" && depth === 0) {
      statementStart = true;
      awaitingVerb = false;
      continue;
    }

    if (/\s/.test(ch)) continue;

    if (statementStart && depth === 0) {
      statementStart = false;
      if (/^with\b/i.test(text.slice(i))) {
        awaitingVerb = true;
        i += 3;
        continue;
      }
      if (VERBS.test(text.slice(i))) {
        if (/^select\b/i.test(text.slice(i))) count += 1;
        continue;
      }
      continue;
    }

    if (awaitingVerb && depth === 0) {
      const rest = text.slice(i);
      const verb = rest.match(VERBS);
      if (verb) {
        awaitingVerb = false;
        if (/^select\b/i.test(rest)) count += 1;
        i += verb[0].length - 1;
      }
    }
  }
  return count;
}

/**
 * The block that encloses a position: from the innermost unclosed `{` before it to its match.
 *
 * Brace counting on source whose comments and plain strings have been blanked, which is why that
 * pass exists. For the shapes here that block is the method body running the command.
 */
function enclosingBlock(blanked, position) {
  let depth = 0;
  let open = -1;
  for (let i = position; i >= 0; i -= 1) {
    if (blanked[i] === "}") depth += 1;
    else if (blanked[i] === "{") {
      if (depth === 0) {
        open = i;
        break;
      }
      depth -= 1;
    }
  }
  if (open === -1) return null;

  depth = 0;
  for (let i = open; i < blanked.length; i += 1) {
    if (blanked[i] === "{") depth += 1;
    else if (blanked[i] === "}") {
      depth -= 1;
      if (depth === 0) return { start: open, end: i };
    }
  }
  return null;
}

/** Every batched command in the API, with the result sets it returns and the advances read. */
function batches() {
  const found = [];
  for (const file of csharpFiles(apiRoot)) {
    const source = readFileSync(file, "utf8");
    if (!source.includes("@\"")) continue;
    const blanked = blankNonCode(source);

    for (const literal of verbatimLiterals(source)) {
      const sets = resultSetCount(literal.text);
      if (sets < 2) continue;

      /* Counted on the blanked source, not the original: this method's own comment explains what
         `NextResultAsync` is for, and prose naming a call is not a call. Counting the raw text read
         that comment as a fourth advance and reported the correct code as wrong. */
      const block = enclosingBlock(blanked, literal.start);
      const body = block ? blanked.slice(block.start, block.end) : blanked;
      const advances = (body.match(/\bNextResultAsync\b/g) ?? []).length;
      const line = source.slice(0, literal.start).split("\n").length;

      found.push({ at: `${relative(repoRoot, file)}:${line}`, sets, advances });
    }
  }
  return found;
}

test("the SQL batch scanner counts statements, not every SELECT", () => {
  // One statement with a subquery and a UNION: one result set.
  assert.equal(
    resultSetCount(`SELECT a FROM t WHERE id IN (SELECT id FROM u)
                    UNION ALL
                    SELECT a FROM v`),
    1,
  );
  /* A CTE statement returns a result set, and this assertion used to say it returned none.
     Corrected rather than worked around when the page-eligibility and highlights batches started
     using CTEs: the old answer would have let a CTE statement be added to a batch with no
     `NextResultAsync` reading it, which is the exact defect this file exists to catch. */
  assert.equal(resultSetCount("WITH x AS (SELECT 1 AS n) SELECT n FROM x"), 1);
  // Two CTE statements in one batch: two result sets.
  assert.equal(
    resultSetCount("WITH a AS (SELECT 1 AS n) SELECT n FROM a; WITH b AS (SELECT 2 AS n) SELECT n FROM b"),
    2,
  );
  // A CTE list with several definitions is still one statement.
  assert.equal(
    resultSetCount("WITH a AS (SELECT 1 AS n), b AS (SELECT n FROM a) SELECT n FROM b"),
    1,
  );
  // `WITH ... UPDATE` is valid T-SQL and returns nothing.
  assert.equal(resultSetCount("WITH a AS (SELECT id FROM t) UPDATE t SET x = 1 FROM a"), 0);
  // A CTE statement mixed with a plain one, in either order.
  assert.equal(resultSetCount("SELECT 1; WITH a AS (SELECT 1 AS n) SELECT n FROM a"), 2);
  // A UNION inside a CTE statement is still one result set.
  assert.equal(
    resultSetCount("WITH a AS (SELECT 1 AS n UNION SELECT 2) SELECT n FROM a UNION ALL SELECT 9"),
    1,
  );
  // Three statements, three result sets, trailing semicolon and all.
  assert.equal(resultSetCount("SELECT 1; SELECT 2; SELECT 3;"), 3);
  // A semicolon in a string literal does not start a statement.
  assert.equal(resultSetCount("SELECT 1 WHERE s = 'a;b'"), 1);
  // A SELECT named only in a comment is not a statement.
  assert.equal(resultSetCount("SELECT 1; -- then SELECT 2\n/* and SELECT 3 */"), 1);
  // An UPDATE batched with a SELECT returns one result set, not two.
  assert.equal(resultSetCount("UPDATE t SET a = 1; SELECT a FROM t"), 1);
});

test("every batched command reads all of its result sets", () => {
  const wrong = batches().filter((b) => b.advances !== b.sets - 1);

  assert.deepEqual(
    wrong.map((b) => `${b.at}: ${b.sets} result sets but ${b.advances} NextResultAsync`),
    [],
    "an unread result set is not an error at runtime — the rows are silently dropped and the " +
      "caller gets an incomplete answer. Read each set, or take the statement out of the batch.",
  );
});

test("the resolver snapshot is still the batch this was written for", () => {
  /* Named deliberately. If the batch is ever split back into separate commands the check above
     passes vacuously, so the thing it guards is asserted to exist — and if it is removed on
     purpose, this test is the place that says so. */
  const found = batches().find((b) => b.at.startsWith("backend/BusinessDirectory.Api/Endpoints/PublicResolveEndpoints.cs"));

  assert.ok(
    found,
    "PublicResolveEndpoints no longer batches its reference-data reads. If that was deliberate, " +
      "say why here; if not, it has regressed to four round trips per public page render.",
  );
  assert.equal(found.sets, 4, "the snapshot is cities, localities, categories and slug history");
  assert.equal(found.advances, 3, "three advances to walk four result sets");
});
