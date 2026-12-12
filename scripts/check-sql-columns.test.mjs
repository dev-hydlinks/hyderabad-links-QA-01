import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Every `alias.column` in the API's SQL names a column the migrations actually create.
 *
 * <b>The bug this exists for.</b> `OwnerSubscriptionEndpoints.ReadEntitlement` selected `u.phone`
 * from `dbo.users`. That table has no `phone` column -- it has `phone_e164`, since S0002, and the
 * other twenty-nine queries in the API spell it that way. SQL Server refused the batch with
 * `Invalid column name 'phone'`, so `GET /api/v1/me/listings/{id}/subscription` and
 * `POST .../subscription/order` both answered 500: the owner could not see the price and could not
 * start a payment. It was introduced on 2026-11-30, first exercised on 2026-12-04 and found on
 * 2026-12-05 by reading the deployed API's log.
 *
 * <b>Why nothing caught it.</b> Nothing in CI executes that SQL against a real schema. The .NET
 * integration tests run without a database on purpose, so a wrong column name is invisible to them;
 * `SchemaContract` declares a schema *version*, not a column list; and the database check that
 * would have touched a payment reports SKIP because no payment has ever been recorded. A wrong
 * identifier inside a string literal is not a compile error in any language involved. Comparing the
 * strings against the migrations is the only check that can run without a database, so it is this
 * one.
 *
 * <b>What it does not cover, stated rather than implied.</b> The scan reports its own coverage, and
 * `The_checker_reports_what_it_could_not_check` prints the list. The known gaps:
 *
 *   - <b>Unqualified columns.</b> `SELECT name FROM dbo.listings JOIN dbo.businesses` could belong
 *     to either table, so only `alias.column` is checked. The API writes nearly everything
 *     qualified, which is what makes this worth doing.
 *   - <b>A query split across concatenated literals.</b> Where the SQL is built as
 *     `@"..." + filter + @"..."`, the aliases are bound in one piece and used in another. Adjacent
 *     literals are stitched back together where they are joined by `+`; anything built by a
 *     function call or a loop is not, and its aliases come out unbound and skipped.
 *   - <b>Derived tables, CTEs and `OUTER APPLY` results.</b> Their columns are whatever the
 *     subquery selected. Those aliases are skipped, not guessed at.
 *   - <b>Views are checked only where their select list parses.</b> A view whose output names
 *     cannot be read off its definition is skipped whole, rather than half-read.
 *   - <b>Temp tables, table variables, `sys.*` and `INFORMATION_SCHEMA.*`</b> are not the
 *     migrations' to define and are skipped.
 *   - <b>It reads the migrations, not the database.</b> It cannot see a column somebody added by
 *     hand, and it deliberately connects to nothing.
 *
 * A column name that is right here can still be wrong in the database. This bounds the mistake; it
 * does not replace running the thing.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const migrationsDir = join(root, "database", "sqlserver", "migrations");
const apiDir = join(root, "backend", "BusinessDirectory.Api");

// ---------------------------------------------------------------------------------------------
// 1. The scanner. Comments and string literals become spaces, so nothing inside either is ever
//    read as code -- and because they become spaces rather than disappearing, every offset and
//    every line number in what is left still points at the real file.
// ---------------------------------------------------------------------------------------------

/**
 * T-SQL with comments and string literals blanked out.
 *
 * This is the part the previous attempt at this check got wrong twice over, and both mistakes
 * produced false positives rather than silence:
 *
 *   - stripping comments with a regex *before* scanning strings turns `'--'` inside a literal into
 *     the start of a comment and swallows the rest of the line;
 *   - splitting a CREATE TABLE body on every comma reaches commas inside `DEFAULT 'a,b'` and inside
 *     a comment, which cuts one column definition into two and invents a column named after
 *     whatever followed the comma.
 *
 * One left-to-right pass cannot make either mistake: a `--` inside a string is just two characters
 * of the string, and a `'` inside a comment is just a character of the comment. Block comments
 * nest, as they do in T-SQL. `[bracketed identifiers]` are left intact, because they are
 * identifiers rather than text.
 */
export function blankNonCode(sql) {
  const out = new Array(sql.length);
  let i = 0;

  const keep = (n = 1) => {
    for (let k = 0; k < n && i < sql.length; k++, i++) out[i] = sql[i];
  };
  const blank = (n = 1) => {
    for (let k = 0; k < n && i < sql.length; k++, i++) out[i] = sql[i] === "\n" ? "\n" : " ";
  };

  while (i < sql.length) {
    const two = sql.slice(i, i + 2);

    if (two === "--") {
      while (i < sql.length && sql[i] !== "\n") blank();
      continue;
    }

    if (two === "/*") {
      let depth = 0;
      while (i < sql.length) {
        if (sql.slice(i, i + 2) === "/*") { depth++; blank(2); continue; }
        if (sql.slice(i, i + 2) === "*/") { depth--; blank(2); if (depth === 0) break; continue; }
        blank();
      }
      continue;
    }

    if (sql[i] === "'") {
      blank();                                  // the opening quote
      while (i < sql.length) {
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") { blank(2); continue; }   // '' is an escaped quote, not the end
          blank();                                           // the closing quote
          break;
        }
        blank();
      }
      continue;
    }

    if (sql[i] === "[") {
      keep();                                   // identifiers stay: they are names, not text
      while (i < sql.length) {
        if (sql[i] === "]") {
          if (sql[i + 1] === "]") { keep(2); continue; }
          keep();
          break;
        }
        keep();
      }
      continue;
    }

    keep();
  }

  return out.join("");
}

/** The index of the `)` matching the `(` at <paramref name="open"/>. -1 when there is none. */
function matchingParen(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return i;
  }
  return -1;
}

/** Split on commas that are not inside parentheses. The input must already be blanked. */
function splitTopLevel(text) {
  const parts = [];
  let depth = 0;
  let current = "";
  for (const ch of text) {
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    if (ch === "," && depth === 0) { parts.push(current); current = ""; } else current += ch;
  }
  parts.push(current);
  return parts;
}

const firstWord = (text) => text.trim().match(/^\[?([A-Za-z_]\w*)\]?/)?.[1]?.toLowerCase() ?? null;

/** Words that begin a table constraint or an index rather than a column. */
const NOT_A_COLUMN = new Set([
  "constraint", "primary", "unique", "check", "foreign", "key", "index", "with", "period", "exec",
]);

// ---------------------------------------------------------------------------------------------
// 2. The schema, read from the migrations in the order DbUp applies them.
// ---------------------------------------------------------------------------------------------

/**
 * `{ tables, views, unparsedViews }`, where tables and views map a lower-case name to its set of
 * lower-case column names. A view whose select list could not be read is in `unparsedViews` and
 * absent from `views`, so it is skipped rather than half-known.
 */
export function readSchema(dir = migrationsDir) {
  const tables = new Map();
  const views = new Map();
  const unparsedViews = new Map();
  /** name -> { file, body } of the *last* definition, which is the one a database ends up with. */
  const viewBodies = new Map();

  const addColumn = (table, column) => {
    if (!tables.has(table)) tables.set(table, new Set());
    tables.get(table).add(column);
  };

  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    const sql = blankNonCode(readFileSync(join(dir, file), "utf8"));

    // CREATE TABLE dbo.name ( ... )
    for (const m of sql.matchAll(/CREATE\s+TABLE\s+(?:dbo\.)?(\w+)\s*(?=\()/gi)) {
      const open = m.index + m[0].length;
      const close = matchingParen(sql, open);
      if (close < 0) continue;
      for (const part of splitTopLevel(sql.slice(open + 1, close))) {
        const word = firstWord(part);
        if (word && !NOT_A_COLUMN.has(word)) addColumn(m[1].toLowerCase(), word);
      }
    }

    // ALTER TABLE dbo.name ADD col type [, col type ...]
    for (const m of sql.matchAll(/ALTER\s+TABLE\s+(?:dbo\.)?(\w+)\s+ADD\s+([^;]*);/gi)) {
      for (const part of splitTopLevel(m[2])) {
        const word = firstWord(part);
        if (word && !NOT_A_COLUMN.has(word)) addColumn(m[1].toLowerCase(), word);
      }
    }

    // ALTER TABLE dbo.name DROP COLUMN col [, col ...] -- nothing does this today, and the schema
    // would be wrong from here on if one ever did and this did not follow it.
    for (const m of sql.matchAll(/ALTER\s+TABLE\s+(?:dbo\.)?(\w+)\s+DROP\s+COLUMN\s+([^;]*);/gi)) {
      const columns = tables.get(m[1].toLowerCase());
      if (!columns) continue;
      for (const part of splitTopLevel(m[2])) {
        const word = firstWord(part);
        if (word) columns.delete(word);
      }
    }

    // CREATE [OR ALTER] VIEW dbo.name AS [WITH ...] SELECT <list> FROM ...
    // A later definition replaces an earlier one, exactly as CREATE OR ALTER does.
    for (const m of sql.matchAll(/CREATE\s+(?:OR\s+ALTER\s+)?VIEW\s+(?:dbo\.)?(\w+)\b/gi)) {
      const name = m[1].toLowerCase();
      const rest = sql.slice(m.index + m[0].length);
      const columns = viewColumns(rest);
      views.delete(name);
      unparsedViews.delete(name);
      if (columns) views.set(name, columns);
      else unparsedViews.set(name, file);
      viewBodies.set(name, { file, body: rest.slice(0, statementEnd(rest)) });
    }
  }

  return { tables, views, unparsedViews, viewBodies };
}

/** Where a statement ends: the first `;` outside any parentheses, or the end of the text. */
function statementEnd(text) {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")") depth--;
    else if (text[i] === ";" && depth === 0) return i;
  }
  return text.length;
}

/**
 * The output column names of a view, or null when they cannot be read off the definition.
 *
 * The outermost SELECT is the first one at parenthesis depth 0, which is what skips both a `WITH`
 * clause's CTEs and any subquery: each of those sits inside brackets. Each item of its select list
 * is named by a trailing `AS alias`, or by the last identifier of a plain `a.b` or `b` reference.
 * Anything else -- a `*`, or an expression nobody named -- means the view is not parseable, and it
 * is then skipped whole rather than checked against a partial list.
 */
function outermostSelectList(text) {
  let depth = 0;
  let selectAt = -1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (depth === 0 && /select/i.test(text.slice(i, i + 6)) && !/\w/.test(text[i - 1] ?? " ")
             && !/\w/.test(text[i + 6] ?? " ")) {
      selectAt = i + 6;
      break;
    }
  }
  if (selectAt < 0) return null;

  depth = 0;
  let fromAt = -1;
  for (let i = selectAt; i < text.length; i++) {
    const ch = text[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (depth === 0 && /from/i.test(text.slice(i, i + 4)) && !/\w/.test(text[i - 1] ?? " ")
             && !/\w/.test(text[i + 4] ?? " ")) {
      fromAt = i;
      break;
    }
  }
  if (fromAt < 0) return null;

  return { list: text.slice(selectAt, fromAt), fromAt };
}

function namesFromSelectList(list) {
  const names = new Set();
  for (const item of splitTopLevel(list)) {
    const text = item.trim().replace(/\s+/g, " ");
    if (text === "") return null;

    const named = text.match(/\bAS\s+\[?([A-Za-z_]\w*)\]?$/i);
    if (named) { names.add(named[1].toLowerCase()); continue; }

    const plain = text.match(/^\[?[A-Za-z_]\w*\]?(?:\.\[?([A-Za-z_]\w*)\]?)?$/);
    if (plain) { names.add((plain[1] ?? text.replace(/[[\]]/g, "")).toLowerCase()); continue; }

    return null;   // a `*`, or an expression with no name: do not guess
  }

  return names.size > 0 ? names : null;
}

function viewColumns(afterName) {
  const outermost = outermostSelectList(afterName);
  return outermost ? namesFromSelectList(outermost.list) : null;
}

/**
 * The output column names of every CTE in one statement, lower-cased, keyed by CTE name. A CTE
 * whose select list cannot be read maps to null, and its references stay skipped.
 *
 * <b>The bug this exists for.</b> `SuperAdminSubscriptionEndpoints.ReadPage` builds
 * `WITH rows AS (...), page AS (SELECT * FROM rows ...) SELECT ... p.parent_category_slug FROM
 * ... LEFT JOIN page p`. Commit 7ffde85 replaced the parent category with the city in the public
 * URL: it changed what `rows` selects and which indices the reader reads, but not the outer select
 * list. SQL Server refused the batch with `Invalid column name 'parent_category_slug'`, so
 * `GET /api/v1/super-admin/subscriptions` answered 500 every time and the whole Subscription
 * management screen read "Something went wrong" -- which is also the screen that grants a plan, so
 * nobody could grant one. Found on 2026-12-12 by reproducing the query against QA.
 *
 * The checker could not see it: `p` is a CTE alias, and CTE aliases were bound to null and skipped.
 * Reading the select list is enough to bind them, and `SELECT *` over another CTE inherits that
 * one's names -- without which `page` stays unreadable and this particular bug stays invisible.
 */
export function cteColumns(code) {
  const defined = new Map();
  /* `(?:\bWITH|,)` rather than `\b(?:WITH|,)`: a CTE list is written `), name AS (`, and there is
     no word boundary between `)` and `,`, so the older spelling matched the first CTE and never
     any of the ones after it. That is why `page` went unread. */
  const pattern = /(?:\bWITH|,)\s*(\w+)\s+AS\s*\(/gi;

  for (let m = pattern.exec(code); m !== null; m = pattern.exec(code)) {
    const name = m[1].toLowerCase();
    const open = m.index + m[0].length - 1;        // the "(" the match ends on
    const close = matchingParen(code, open);
    if (close < 0) { defined.set(name, null); break; }

    defined.set(name, cteBodyColumns(code.slice(open + 1, close), defined));
    pattern.lastIndex = close;                     // the next CTE starts after this body
  }

  return defined;
}

/** One CTE body's output names, or null when they cannot be read without guessing. */
function cteBodyColumns(body, defined) {
  const outermost = outermostSelectList(body);
  if (!outermost) return null;

  const named = namesFromSelectList(outermost.list);
  if (named) return named;

  /* `SELECT *` names nothing of its own, so it is whatever it selected from. Only a single source
     is resolved: a join's output is both sides' columns, and guessing at that is how a checker
     starts inventing columns instead of finding them. */
  if (!/^\s*(?:\w+\.)?\*\s*$/.test(outermost.list)) return null;

  const source = /\bFROM\s+(?:dbo\.)?(\w+)/i.exec(body.slice(outermost.fromAt));
  if (!source) return null;
  return defined.get(source[1].toLowerCase()) ?? null;
}

// ---------------------------------------------------------------------------------------------
// 3. The SQL in the C#.
// ---------------------------------------------------------------------------------------------

function csharpFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir).sort()) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry !== "obj" && entry !== "bin") out.push(...csharpFiles(full));
    } else if (entry.endsWith(".cs")) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Every verbatim string (`@"..."`) in a C# file, with the line it starts on.
 *
 * Adjacent literals joined by `+` are returned as one, because that is how the longer queries are
 * built: `@"SELECT ... FROM dbo.x a " + filter + @" WHERE a.y = 1"`. Stitching them keeps the
 * aliases and the references that use them in the same piece of text. What travels in the middle is
 * replaced by a space rather than guessed at, so nothing a C# expression contains is read as SQL.
 */
export function verbatimStrings(source) {
  const found = [];
  for (let i = 0; i < source.length - 1; i++) {
    if (source[i] !== "@" || source[i + 1] !== '"') continue;

    const line = source.slice(0, i).split("\n").length;
    let text = "";
    let j = i + 2;
    for (; j < source.length; j++) {
      if (source[j] === '"') {
        if (source[j + 1] === '"') { text += '"'; j++; continue; }
        break;
      }
      text += source[j];
    }
    found.push({ text, line, start: i, end: j });
    i = j;
  }

  // Join runs that the source itself joins with +.
  const joined = [];
  for (const piece of found) {
    const previous = joined[joined.length - 1];
    const between = previous ? source.slice(previous.end + 1, piece.start) : null;
    if (previous && /^\s*\+[^"]*\+\s*$/.test(between)) {
      previous.text += " " + piece.text;
      previous.end = piece.end;
    } else if (previous && /^\s*\+\s*$/.test(between)) {
      previous.text += piece.text;
      previous.end = piece.end;
    } else {
      joined.push({ ...piece });
    }
  }

  return joined;
}

/** Words that can follow a table name but are not an alias for it. */
const NOT_AN_ALIAS = new Set([
  "on", "where", "set", "group", "order", "having", "union", "join", "left", "right", "inner",
  "outer", "cross", "apply", "as", "values", "select", "with", "option", "output", "into", "and",
  "or", "when", "then", "else", "end", "for", "from", "except", "intersect", "offset", "fetch",
]);

/** Schema prefixes whose columns the migrations do not define. */
const FOREIGN_SCHEMAS = new Set(["dbo", "sys", "information_schema", "inserted", "deleted"]);

/**
 * Checks one SQL literal. Returns `{ findings, checked, skipped }`:
 * a finding is a reference to a column its table does not have, `checked` counts the references
 * that were resolved to a known table or view, and `skipped` names the aliases that could not be.
 */
export function checkLiteral(sql, schema) {
  const code = blankNonCode(sql);
  const { tables, views, unparsedViews } = schema;
  const ctes = cteColumns(code);
  /* A CTE is a relation like any other once its select list has been read, so it resolves here
     beside the tables and the views. One whose list could not be read maps to null and behaves as
     it always did: unknown, and skipped rather than guessed at. */
  const known = (name) => tables.get(name) ?? views.get(name) ?? ctes.get(name) ?? null;

  /** alias -> the lower-case name it refers to, or null when it refers to something unknowable. */
  const bindings = new Map();
  const bind = (alias, target) => {
    const key = alias.toLowerCase();
    // A name bound twice to different things in one statement cannot be resolved safely.
    if (bindings.has(key) && bindings.get(key) !== target) bindings.set(key, null);
    else bindings.set(key, target);
  };

  // FROM / JOIN / UPDATE / INSERT INTO / DELETE ... a real table or view, with or without an alias.
  for (const m of code.matchAll(
    /\b(?:FROM|JOIN|UPDATE|INSERT\s+INTO|MERGE(?:\s+INTO)?)\s+(?:dbo\.)?(\w+)(?:\s+(?:AS\s+)?(\w+))?/gi,
  )) {
    const target = m[1].toLowerCase();
    if (!known(target)) {
      // A CTE, a temp table, something in another schema, or a view this cannot read: whatever
      // name follows it is unresolvable, and so is the target's own name used as a prefix.
      bind(target, null);
      if (m[2] && !NOT_AN_ALIAS.has(m[2].toLowerCase())) bind(m[2], null);
      continue;
    }
    bind(target, target);
    if (m[2] && !NOT_AN_ALIAS.has(m[2].toLowerCase())) bind(m[2], target);
  }

  // A derived table, an OUTER APPLY or a CTE gives its alias columns from a subquery, not a table.
  for (const m of code.matchAll(/\)\s*(?:AS\s+)?(\w+)/gi)) {
    if (!NOT_AN_ALIAS.has(m[1].toLowerCase())) bind(m[1], null);
  }
  for (const [name, columns] of ctes) {
    bind(name, columns ? name : null);
  }

  const findings = [];
  const skipped = new Set();
  let checked = 0;

  for (const m of code.matchAll(/(?<![\w.\]])([A-Za-z_]\w*)\.([A-Za-z_]\w*)\b/g)) {
    const alias = m[1].toLowerCase();
    const column = m[2].toLowerCase();

    if (FOREIGN_SCHEMAS.has(alias)) continue;

    if (!bindings.has(alias)) { skipped.add(`${alias} (never bound to a table)`); continue; }

    const target = bindings.get(alias);
    if (target === null) {
      skipped.add(
        unparsedViews.has(alias)
          ? `${alias} (view whose columns cannot be read from its definition)`
          : `${alias} (a CTE, derived table, APPLY result or non-dbo object)`,
      );
      continue;
    }

    const columns = known(target);
    if (!columns) { skipped.add(`${alias} -> ${target} (not created by any migration)`); continue; }

    checked++;
    if (!columns.has(column)) {
      findings.push({
        reference: `${m[1]}.${m[2]}`,
        target,
        kind: tables.has(target) ? "table" : views.has(target) ? "view" : "CTE",
      });
    }
  }

  return { findings, checked, skipped };
}

/** Every finding across the API, plus how much was and was not checked. */
function scanApi(schema) {
  const findings = [];
  const skipped = new Map();
  let checked = 0;
  let literals = 0;

  for (const file of csharpFiles(apiDir)) {
    const source = readFileSync(file, "utf8");
    for (const { text, line } of verbatimStrings(source)) {
      // Only strings that are actually a query. A prose comment mentioning a table is not one.
      if (!/\b(?:FROM|JOIN|INSERT\s+INTO|UPDATE|MERGE)\s+(?:dbo\.)?\w+/i.test(blankNonCode(text))) continue;

      const result = checkLiteral(text, schema);
      literals++;
      checked += result.checked;
      for (const reason of result.skipped) {
        skipped.set(reason, (skipped.get(reason) ?? 0) + 1);
      }
      for (const finding of result.findings) {
        findings.push({ ...finding, file: relative(root, file), line });
      }
    }
  }

  /* The views are read as well, and only their *last* definition: `CREATE OR ALTER VIEW` replaces
     the whole thing, so an earlier version of a view is history and checking it against today's
     schema would report every column it has since lost. A view that reads a column another view no
     longer produces fails exactly like a handler's query does -- a view is not schema-bound, so
     redefining what it depends on succeeds and only selecting from it afterwards fails. */
  for (const [name, { file, body }] of schema.viewBodies) {
    const result = checkLiteral(body, schema);
    literals++;
    checked += result.checked;
    for (const reason of result.skipped) {
      skipped.set(reason, (skipped.get(reason) ?? 0) + 1);
    }
    for (const finding of result.findings) {
      findings.push({
        ...finding,
        file: relative(root, join(migrationsDir, file)),
        line: `dbo.${name}`,
      });
    }
  }

  return { findings, checked, literals, skipped };
}

const schema = readSchema();
const scan = scanApi(schema);


// ---------------------------------------------------------------------------------------------
// 4. References known to be wrong, so that new ones still fail the build.
// ---------------------------------------------------------------------------------------------

/**
 * References that are genuinely wrong today, recorded so that <b>new</b> ones still fail the build.
 *
 * <b>Empty, and the defect it was opened for is fixed.</b> `S0020__listing_faqs_and_content.sql`
 * added `p.faq_limit` and `p.content_section_limit` to `dbo.listing_entitlements`;
 * `S0029__verified_limits_and_unlimited_links.sql` re-stated the view and kept them, saying so in a
 * comment; `S0034__listing_staging.sql` re-stated it again -- from S0009's text, to resolve a
 * staged listing to its parent -- and left both out. `CREATE OR ALTER VIEW` replaces the whole
 * definition, so from S0034 onwards the view stopped producing them, and six readers went on
 * selecting them: `OwnerListingContentEndpoints`, `SuperAdminListingContentEndpoints`,
 * `dbo.listing_visible_faqs` and `dbo.listing_visible_content`.
 *
 * `S0041__awards_managed_by_and_language_allowance.sql` re-states the view once more -- it has to,
 * to add `award_limit` and `language_limit` -- and puts both columns back while keeping S0034's
 * `COALESCE(li.staged_for_listing_id, li.id)` join, so neither half of the history is lost. The six
 * entries that used to be here are gone with it.
 *
 * It was the same shape of fault as `users.phone`, found the same way, and it is the reason this
 * check is worth having rather than a hypothetical one. The list stays, empty: an entry belongs
 * here only while a reference is knowingly wrong, and the test below fails if one stops being
 * found, so it cannot outlive the bug it describes.
 */
const KNOWN_BROKEN = [];

const asKey = (f) => `${f.file}  ${f.reference}`;
const KNOWN_KEYS = new Set(KNOWN_BROKEN.map(asKey));

// ---------------------------------------------------------------------------------------------
// 5. The tests.
// ---------------------------------------------------------------------------------------------

test("the scanner keeps commas and quotes out of the code it hands on", () => {
  // A comma inside a string literal is not a column separator.
  assert.equal(
    blankNonCode("a, DEFAULT 'x,y', b").replace(/\s+/g, " "),
    "a, DEFAULT , b".replace(/\s+/g, " "),
  );

  // A comma inside a line comment is not one either, and the newline survives so line numbers hold.
  const commented = blankNonCode("a int,  -- one, two, three\nb int");
  assert.equal(splitTopLevel(commented).length, 2);
  assert.equal(commented.split("\n").length, 2);

  // A `--` inside a string does not start a comment: everything after it is still code.
  assert.match(blankNonCode("WHERE note = '-- not a comment' AND id = 1"), /AND\s+id\s*=\s*1/);

  // A quote inside a comment does not start a string.
  assert.match(blankNonCode("/* it's fine */ SELECT 1"), /SELECT\s+1/);

  // Block comments nest, as they do in T-SQL.
  assert.match(blankNonCode("/* outer /* inner */ still a comment */ SELECT 2"), /SELECT\s+2/);

  // An escaped quote does not end the string early.
  assert.match(blankNonCode("SET a = 'it''s', b = 2"), /,\s*b\s*=\s*2/);

  // Nothing changes length, so every offset and line number still points at the real file.
  const sample = "a, 'b,c' -- d,e\n/* f,g */ h";
  assert.equal(blankNonCode(sample).length, sample.length);
});

test("no bracketed identifier in the migrations hides a comma", () => {
  // The scanner leaves [brackets] intact because they are names rather than text. That is only
  // safe while no bracketed name contains a comma, which would then be split on. Said out loud
  // rather than assumed.
  for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith(".sql"))) {
    const sql = readFileSync(join(migrationsDir, file), "utf8");
    for (const m of sql.matchAll(/\[([^\]\n]*)\]/g)) {
      assert.doesNotMatch(m[1], /,/, `${file}: the bracketed identifier [${m[1]}] contains a comma`);
    }
  }
});

test("the migrations parse into a schema that looks like the one described", () => {
  const { tables, views } = schema;

  // Enough tables and views that a parse failure cannot pass as an empty result.
  assert.ok(tables.size >= 40, `only ${tables.size} tables were parsed`);
  assert.ok(views.size >= 3, `only ${views.size} views were parsed`);

  // The column at the centre of the bug, and the one that was written instead.
  assert.ok(tables.get("users").has("phone_e164"), "dbo.users must have phone_e164 (S0002)");
  assert.ok(!tables.get("users").has("phone"), "dbo.users must NOT have a column called phone");

  // A column added by a later ALTER TABLE, so the schema is cumulative and not just S0001.
  assert.ok(tables.get("listings").has("staged_for_listing_id"), "S0034's column must be picked up");
  assert.ok(tables.get("admin_users").has("must_change_password"), "S0028's column must be picked up");

  // A view's output names, including one that only exists as an alias.
  assert.ok(views.get("listing_entitlements").has("effective_plan_slug"));
  assert.ok(views.get("listing_entitlements").has("paid_until"));
  assert.ok(!views.get("listing_entitlements").has("expires_at"), "the view renames this one");

  // A table's own CHECK and PRIMARY KEY lines are not columns.
  for (const [name, columns] of tables) {
    for (const word of NOT_A_COLUMN) {
      assert.ok(!columns.has(word), `dbo.${name} was given a column called "${word}"`);
    }
  }
});

test("the checker finds a wrong column, and accepts the right one", () => {
  // The exact shape of the query that failed in QA, with the bug in it.
  const broken = `
      SELECT e.effective_plan_slug, li.status, b.name, u.name, u.email, u.phone
        FROM dbo.listings li
        JOIN dbo.listing_entitlements e ON e.listing_id = li.id
        JOIN dbo.businesses b ON b.id = li.business_id
        JOIN dbo.business_members bm ON bm.business_id = b.id
        JOIN dbo.users u ON u.id = bm.user_id
       WHERE li.id = @id`;

  const found = checkLiteral(broken, schema).findings;
  assert.equal(found.length, 1, `expected exactly one finding, got ${JSON.stringify(found)}`);
  assert.equal(found[0].reference, "u.phone");
  assert.equal(found[0].target, "users");

  // The same query spelled correctly is clean, and really was checked rather than skipped.
  const fixed = checkLiteral(broken.replace("u.phone", "u.phone_e164"), schema);
  assert.deepEqual(fixed.findings, []);
  assert.ok(fixed.checked >= 10, `only ${fixed.checked} references were resolved`);
});

test("the fix that is in the working tree is the one the schema agrees with", () => {
  /* The query that answered 500 in QA, read from the file rather than reconstructed. The fix is one
     identifier -- u.phone -> u.phone_e164 -- and this is what stops it being undone by somebody
     copying the old spelling from the log, the status file or this comment. */
  const file = join(apiDir, "Endpoints", "OwnerSubscriptionEndpoints.cs");
  const source = readFileSync(file, "utf8");

  const entitlement = verbatimStrings(source).find((literal) => /\bFROM\s+dbo\.listings\b/i.test(literal.text)
    && /\bJOIN\s+dbo\.users\s+u\b/i.test(literal.text));
  assert.ok(entitlement, "could not find the entitlement query in OwnerSubscriptionEndpoints.cs");

  const code = blankNonCode(entitlement.text);
  assert.match(code, /\bu\.phone_e164\b/, "the owner's phone must be read as u.phone_e164 (S0002)");
  assert.doesNotMatch(code, /\bu\.phone\b(?!_)/, "u.phone is the column name that produced the 500");

  // And the checker really resolved it, rather than skipping the alias and calling that a pass.
  const result = checkLiteral(entitlement.text, schema);
  assert.deepEqual(result.findings, []);
  assert.ok(result.checked >= 10, `only ${result.checked} references in that query were resolved`);
  assert.ok(schema.tables.get("users").has("phone_e164"));
});

test("the checker sees through a CTE, and catches the reference that broke the grant screen", () => {
  /* The shape of ReadPage: a CTE that names its columns, a second CTE that inherits them through
     `SELECT *`, and an outer select that reads the second one by alias. Before CTE aliases were
     bound, `p` resolved to nothing and every column on it was skipped -- so this query passed the
     check and answered 500 in QA. */
  const broken = `
      WITH rows AS (
          SELECT li.id, li.slug, pc.slug AS category_slug, ci.slug AS city_slug,
                 lo.slug AS locality_slug
            FROM dbo.listings li
            JOIN dbo.localities lo ON lo.id = li.locality_id
            JOIN dbo.cities ci ON ci.id = lo.city_id
            LEFT JOIN dbo.categories pc ON pc.id = li.id
      ),
      page AS (
          SELECT * FROM rows ORDER BY id OFFSET 0 ROWS FETCH NEXT 25 ROWS ONLY
      )
      SELECT p.id, p.slug, p.category_slug, p.parent_category_slug
        FROM (SELECT 1 AS one) AS always_one_row
        LEFT JOIN page p ON 1 = 1`;

  const found = checkLiteral(broken, schema).findings;
  assert.equal(found.length, 1, `expected exactly one finding, got ${JSON.stringify(found)}`);
  assert.equal(found[0].reference, "p.parent_category_slug");
  assert.equal(found[0].target, "page");
  assert.equal(found[0].kind, "CTE");

  // The spelling the fix uses is clean, and was resolved rather than skipped.
  const fixed = checkLiteral(broken.replace("p.parent_category_slug", "p.city_slug"), schema);
  assert.deepEqual(fixed.findings, []);
  assert.ok(fixed.checked >= 10, `only ${fixed.checked} references were resolved`);
});

test("a CTE whose columns cannot be read is still skipped rather than guessed at", () => {
  /* The other half: widening the parser must not make it start inventing. A `SELECT *` over a join
     has no single source to inherit from, so the alias stays unresolved and nothing is reported --
     silence, not a false positive. */
  const joined = `
      WITH both AS (
          SELECT * FROM dbo.listings li JOIN dbo.businesses b ON b.id = li.business_id
      )
      SELECT x.whatever_this_is FROM both x`;

  const result = checkLiteral(joined, schema);
  assert.deepEqual(result.findings, []);
  assert.ok(
    [...result.skipped].some((reason) => reason.startsWith("x (")),
    `the alias over an unreadable CTE should be skipped, got ${JSON.stringify([...result.skipped])}`,
  );
});

test("the subscriptions query in the working tree resolves against its own CTE", () => {
  /* Read from the file rather than reconstructed, for the same reason as the query above it: this
     is what stops `parent_category_slug` coming back from the log or from a comment. */
  const file = join(apiDir, "Endpoints", "SuperAdminSubscriptionEndpoints.cs");
  const source = readFileSync(file, "utf8");

  const page = verbatimStrings(source).find((literal) => /\bWITH\s+rows\s+AS\s*\(/i.test(literal.text));
  assert.ok(page, "could not find the subscriptions page query in SuperAdminSubscriptionEndpoints.cs");

  const code = blankNonCode(page.text);
  assert.doesNotMatch(code, /\bp\.parent_category_slug\b/, "this is the reference that answered 500");

  const columns = cteColumns(code);
  assert.ok(columns.get("rows"), "the rows CTE should be readable");
  assert.ok(columns.get("page"), "the page CTE should inherit rows' columns through SELECT *");
  for (const column of ["slug", "category_slug", "city_slug", "bought_at", "locality_slug"]) {
    assert.ok(columns.get("page").has(column), `the page CTE should carry ${column}`);
  }

  const result = checkLiteral(page.text, schema);
  assert.deepEqual(result.findings, []);
  assert.ok(result.checked >= 20, `only ${result.checked} references in that query were resolved`);
});

test("a comma inside a comment or a string cannot invent a column", () => {
  // The false positives the earlier attempt produced. `evil` must not become a column of
  // dbo.listings, so a query selecting it must still be reported.
  const migration = `
      CREATE TABLE dbo.commas_demo (
          id bigint NOT NULL,
          -- a comment with, commas, in it
          label nvarchar(50) NOT NULL DEFAULT 'a,evil',
          /* another, with commas */
          CONSTRAINT commas_demo_pk PRIMARY KEY (id)
      );`;

  const columns = new Set();
  const sql = blankNonCode(migration);
  const m = /CREATE\s+TABLE\s+dbo\.(\w+)\s*(?=\()/i.exec(sql);
  for (const part of splitTopLevel(sql.slice(m.index + m[0].length + 1, matchingParen(sql, m.index + m[0].length)))) {
    const word = firstWord(part);
    if (word && !NOT_A_COLUMN.has(word)) columns.add(word);
  }

  assert.deepEqual([...columns].sort(), ["id", "label"]);
});

test("every alias.column in the API names a column that exists", () => {
  const unexpected = scan.findings.filter((f) => !KNOWN_KEYS.has(asKey(f)));
  const lines = unexpected.map(
    (f) => `  ${f.file}:${f.line}  ${f.reference}  -- dbo.${f.target} (${f.kind}) has no such column`,
  );

  assert.deepEqual(
    unexpected,
    [],
    `${unexpected.length} SQL reference(s) name a column no migration creates:\n${lines.join("\n")}\n`
    + `If one of these is deliberate, say why in KNOWN_BROKEN rather than widening the parser.`,
  );
});

test("every recorded defect is still a defect, and is still the only one", () => {
  /* The other half of KNOWN_BROKEN. Without this, fixing a reference would leave a stale entry
     behind and the check would go on excusing something that had become correct -- which is how an
     allow-list quietly turns into a blindfold. When this fails, delete the entry it names.

     The list is empty now, so what this asserts is that it should stay empty: `scan.findings`
     must be 0, and any new bad reference fails here as well as in the test above. */
  const found = new Set(scan.findings.map(asKey));

  for (const entry of KNOWN_BROKEN) {
    assert.ok(
      found.has(asKey(entry)),
      `${asKey(entry)} is no longer a bad reference. If the view now produces that column again, `
      + `remove this entry from KNOWN_BROKEN.`,
    );
  }

  assert.equal(
    scan.findings.length,
    KNOWN_BROKEN.length,
    "the recorded defects should account for every finding",
  );
});

test("the checker reports what it could not check", () => {
  // Coverage, not a pass/fail: if this number collapses the scan has stopped looking at anything
  // and the test above would pass while proving nothing.
  assert.ok(scan.literals >= 100, `only ${scan.literals} SQL literals were found`);
  assert.ok(scan.checked >= 1000, `only ${scan.checked} column references were resolved and checked`);

  const skipped = [...scan.skipped.entries()].sort((a, b) => b[1] - a[1]);
  const unparsed = [...schema.unparsedViews.entries()];

  console.log(
    `check-sql-columns: ${scan.checked} alias.column references checked across ${scan.literals} `
    + `SQL literals, against ${schema.tables.size} tables and ${schema.views.size} views.`,
  );
  if (unparsed.length > 0) {
    console.log(`  views whose columns could not be read (and are therefore not checked):`);
    for (const [name, file] of unparsed) console.log(`    dbo.${name} (${file})`);
  }
  if (skipped.length > 0) {
    console.log(`  aliases skipped, by reason (occurrences across literals):`);
    for (const [reason, count] of skipped.slice(0, 25)) console.log(`    ${count}x  ${reason}`);
    if (skipped.length > 25) console.log(`    ... and ${skipped.length - 25} more`);
  }
});
