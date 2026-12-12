import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { blankNonCode } from "./check-sql-columns.test.mjs";

/**
 * A positional `reader.GetX(n)` asks the column at position `n` for a type it can actually give.
 *
 * <b>The bug this exists for.</b> `AdminListingEndpoints.LoadDetail` ended with
 * <code>PublicUrl.ForListing(reader.GetString(11), reader.GetString(12), category, slug)</code>.
 * In `DetailSelect`, columns 11 and 12 are `li.location.Lat` and `li.location.Long` — `float` in
 * SQL Server, `System.Double` in .NET — so `GetString` threw
 * <code>InvalidCastException: Unable to cast object of type 'System.Double' to type
 * 'System.String'</code> on every row. The city and locality slugs, which is what that call wanted,
 * are columns 13 and 14 and were already in locals two lines above. The call had been correct
 * before the city-first URL cutover changed `ForListing`'s parameters (7ffde85).
 *
 * `LoadDetail` is what every listing-detail read and every moderation decision ends with, so the
 * blast radius was: `GET /api/v1/super-admin/listings/{id}` and `GET /api/v1/admin/listings/{id}`
 * both 500 — the staff screens showed "Something went wrong. Please try again." — and approve,
 * reject, suspend, reinstate, create and edit all threw *before* their `COMMIT`, so each rolled
 * back and no moderation decision could be made at all.
 *
 * <b>Why nothing caught it.</b> The same reason as `check-sql-columns.test.mjs`: nothing in CI
 * executes this SQL against a real schema, the .NET tests run without a database on purpose, and a
 * wrong *type* at a right *index* is not a compile error — `GetString(int)` type-checks against any
 * column. `check-sql-columns` compares identifiers and is blind to types. This compares the
 * accessor against the column's declared type, which is the other half of the same idea and needs
 * no database either.
 *
 * <b>What it does not cover, stated rather than implied.</b> `The_checker_reports_what_it_could_not
 * _check` prints the list. The known gaps:
 *
 *   - <b>Only a named `const string` holding one SELECT, read in the same file.</b> That is the
 *     `DetailSelect` shape. SQL built inline at the call site is not followed, because tying a
 *     literal to the reads of its reader reliably needs more parsing than this is worth.
 *   - <b>Only expressions whose type is decidable from the migrations:</b> `alias.column`,
 *     `alias.column.Lat`/`.Long` on a `geography`, and `COUNT`/`COUNT_BIG`. An expression that is
 *     anything else is reported as unchecked, never guessed at.
 *   - <b>A view's columns are not followed.</b> A select list reading from one is skipped.
 *   - <b>It reads the migrations, not the database.</b> A column somebody altered by hand is
 *     invisible to it, exactly as in `check-sql-columns.test.mjs`.
 *
 * This bounds one mistake. It does not replace running the thing — which is what actually found
 * this one.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const migrationsDir = join(root, "database", "sqlserver", "migrations");
const apiDir = join(root, "backend", "BusinessDirectory.Api");

// ---------------------------------------------------------------------------------------------
// 1. Column types, from the migrations.
// ---------------------------------------------------------------------------------------------

/** Splits on commas that are not inside parentheses. */
function splitTopLevel(text) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (ch === "," && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((p) => p.trim()).filter((p) => p !== "");
}

function matchingParen(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return i;
  }
  return -1;
}

/** Things that start a table-level constraint rather than a column. */
const NOT_A_COLUMN = new Set(["constraint", "primary", "unique", "foreign", "check", "index", "period"]);

/**
 * `table.column` -> declared SQL type, lower-cased and without its length.
 *
 * Only `CREATE TABLE` and `ALTER TABLE ... ADD` are read, which is every way a column is born in
 * this project's migrations. A later `ALTER COLUMN` would change a type without this noticing;
 * nothing does one today, and `the_type_map_agrees_with_the_schema_it_came_from` would not catch it,
 * so it is listed as a gap above rather than pretended away.
 */
export function readColumnTypes(dir = migrationsDir) {
  const types = new Map();
  const put = (table, column, type) => types.set(`${table.toLowerCase()}.${column.toLowerCase()}`, type);

  const typeOf = (definition) => {
    // "name varchar(40) NOT NULL" -> "varchar"; "location geography" -> "geography"
    const match = definition.trim().match(/^\[?\w+\]?\s+\[?([A-Za-z_]\w*)\]?/);
    return match ? match[1].toLowerCase() : null;
  };
  const nameOf = (definition) => definition.trim().match(/^\[?([A-Za-z_]\w*)\]?/)?.[1]?.toLowerCase() ?? null;

  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    const sql = blankNonCode(readFileSync(join(dir, file), "utf8"));

    for (const m of sql.matchAll(/CREATE\s+TABLE\s+(?:dbo\.)?(\w+)\s*(?=\()/gi)) {
      const open = m.index + m[0].length;
      const close = matchingParen(sql, open);
      if (close < 0) continue;
      for (const part of splitTopLevel(sql.slice(open + 1, close))) {
        const name = nameOf(part);
        if (name && !NOT_A_COLUMN.has(name)) put(m[1], name, typeOf(part));
      }
    }

    for (const m of sql.matchAll(/ALTER\s+TABLE\s+(?:dbo\.)?(\w+)\s+ADD\s+([^;]*);/gi)) {
      for (const part of splitTopLevel(m[2])) {
        const name = nameOf(part);
        if (name && !NOT_A_COLUMN.has(name) && !/^(constraint|default)$/i.test(name)) {
          put(m[1], name, typeOf(part));
        }
      }
    }
  }

  return types;
}

/** Which .NET accessors a SQL type may be read with. */
const ACCESSORS_FOR_TYPE = {
  char: ["GetString"],
  nchar: ["GetString"],
  varchar: ["GetString"],
  nvarchar: ["GetString"],
  text: ["GetString"],
  ntext: ["GetString"],
  bigint: ["GetInt64"],
  int: ["GetInt32"],
  smallint: ["GetInt16"],
  tinyint: ["GetByte"],
  bit: ["GetBoolean"],
  float: ["GetDouble"],
  real: ["GetFloat"],
  decimal: ["GetDecimal"],
  numeric: ["GetDecimal"],
  money: ["GetDecimal"],
  datetimeoffset: ["GetFieldValue<DateTimeOffset>", "GetDateTimeOffset"],
  datetime2: ["GetDateTime", "GetFieldValue<DateTime>"],
  date: ["GetDateTime", "GetFieldValue<DateTime>"],
  uniqueidentifier: ["GetGuid", "GetFieldValue<Guid>"],
  varbinary: ["GetFieldValue<byte[]>"],
  binary: ["GetFieldValue<byte[]>"],
};

// ---------------------------------------------------------------------------------------------
// 2. The select list of a named SQL constant, by position.
// ---------------------------------------------------------------------------------------------

/**
 * The expressions of the outermost SELECT in `sql`, in order.
 *
 * Takes the *last* top-level `SELECT`, so a `WITH ... AS (SELECT ...) SELECT ...` yields the
 * outer list — the one the reader's positions refer to. Returns null when the shape is not one it
 * can read, which is reported rather than guessed at.
 */
export function selectList(sql) {
  const blanked = blankNonCode(sql);
  let selectAt = -1;
  for (const m of blanked.matchAll(/\bSELECT\b/gi)) {
    // Only a SELECT at paren depth 0 is the outer one.
    let depth = 0;
    for (let i = 0; i < m.index; i++) {
      if (blanked[i] === "(") depth++;
      else if (blanked[i] === ")") depth--;
    }
    if (depth === 0) selectAt = m.index;
  }
  if (selectAt < 0) return null;

  let from = -1;
  for (const m of blanked.matchAll(/\bFROM\b/gi)) {
    if (m.index < selectAt) continue;
    let depth = 0;
    for (let i = selectAt; i < m.index; i++) {
      if (blanked[i] === "(") depth++;
      else if (blanked[i] === ")") depth--;
    }
    if (depth === 0) {
      from = m.index;
      break;
    }
  }
  if (from < 0) return null;

  // The real text, not the blanked copy: offsets are identical, and the expressions are wanted.
  let list = sql.slice(selectAt + "SELECT".length, from);
  list = list.replace(/^\s*TOP\s*\(\s*@?\w+\s*\)/i, "").replace(/^\s*DISTINCT\b/i, "");
  // The blanked copy decides the splits, so a comma inside a comment cannot invent a column.
  const blankedList = blankNonCode(list);
  const bounds = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < blankedList.length; i++) {
    const ch = blankedList[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (ch === "," && depth === 0) {
      bounds.push([start, i]);
      start = i + 1;
    }
  }
  bounds.push([start, blankedList.length]);
  return bounds
    .map(([a, b]) => stripComments(list.slice(a, b)).trim())
    .filter((piece) => piece !== "");
}

/** Drops `--` and `/* *‍/` comments from one expression. */
function stripComments(piece) {
  const blanked = blankNonCode(piece);
  let out = "";
  for (let i = 0; i < piece.length; i++) out += blanked[i] === " " && piece[i] !== " " ? " " : piece[i];
  return out.replace(/\s+/g, " ");
}

/**
 * The SQL type of one select-list expression, or null when it cannot be decided.
 *
 * `aliases` maps a query alias to a table name, read from the FROM and JOIN clauses.
 */
export function typeOfExpression(expression, aliases, columnTypes) {
  const bare = expression.replace(/\s+AS\s+\[?\w+\]?\s*$/i, "").trim();

  // alias.column.Lat / .Long on a geography column.
  const spatial = bare.match(/^(\w+)\.(\w+)\.(Lat|Long|STX|STY)$/i);
  if (spatial) {
    const table = aliases.get(spatial[1].toLowerCase());
    const type = table && columnTypes.get(`${table}.${spatial[2].toLowerCase()}`);
    return type === "geography" || type === "geometry" ? "float" : null;
  }

  const plain = bare.match(/^(\w+)\.(\w+)$/);
  if (plain) {
    const table = aliases.get(plain[1].toLowerCase());
    if (!table) return null;
    return columnTypes.get(`${table}.${plain[2].toLowerCase()}`) ?? null;
  }

  if (/^COUNT_BIG\s*\(/i.test(bare)) return "bigint";
  if (/^COUNT\s*\(/i.test(bare)) return "int";

  return null;
}

/** alias -> table, from every `dbo.table alias` and `dbo.table AS alias` in the query. */
export function aliasesIn(sql) {
  const blanked = blankNonCode(sql);
  const aliases = new Map();
  for (const m of blanked.matchAll(/\b(?:FROM|JOIN)\s+dbo\.(\w+)\s+(?:AS\s+)?(\w+)\b/gi)) {
    if (!/^(on|where|group|order|inner|left|right|full|cross|outer|join|with|having|union)$/i.test(m[2])) {
      aliases.set(m[2].toLowerCase(), m[1].toLowerCase());
    }
  }
  return aliases;
}

// ---------------------------------------------------------------------------------------------
// 3. The scan.
// ---------------------------------------------------------------------------------------------

function csharpFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    if (entry === "obj" || entry === "bin") continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...csharpFiles(path));
    else if (entry.endsWith(".cs")) out.push(path);
  }
  return out;
}

/** `private const string Name =\n  @"...";` — the one shape this follows. */
function namedSelectConstants(source) {
  const found = [];
  for (const m of source.matchAll(/\bconst\s+string\s+(\w+)\s*=\s*\n?\s*@"/g)) {
    const open = m.index + m[0].length;
    let i = open;
    let body = "";
    while (i < source.length) {
      if (source[i] === '"') {
        if (source[i + 1] === '"') {
          body += '"';
          i += 2;
          continue;
        }
        break;
      }
      body += source[i];
      i++;
    }
    if (/^\s*(SELECT|WITH)\b/i.test(body)) found.push({ name: m[1], sql: body });
  }
  return found;
}

/**
 * C# with its comments blanked out, offsets and line numbers preserved.
 *
 * <b>Needed, and the first version of this check went green-then-red without it.</b> The fix for
 * the defect this file exists for carries a comment quoting the broken call —
 * `reader.GetString(11)` — and the scanner read that prose as code and reported the defect as still
 * present. A checker that cannot tell an explanation from the thing it explains would make writing
 * down *why* a bug happened the thing that keeps the check red.
 *
 * String literals are deliberately left intact: no positional read lives inside one, and blanking
 * them would mean deciding where a verbatim `@"..."` ends, which is work this does not need.
 * Comments are blanked to spaces rather than removed, so every offset still points at the real
 * file.
 */
export function blankCsharpComments(source) {
  const out = new Array(source.length);
  let i = 0;
  const keep = (n = 1) => {
    for (let k = 0; k < n && i < source.length; k++, i++) out[i] = source[i];
  };
  const blank = (n = 1) => {
    for (let k = 0; k < n && i < source.length; k++, i++) out[i] = source[i] === "\n" ? "\n" : " ";
  };

  while (i < source.length) {
    const two = source.slice(i, i + 2);
    if (two === "//") {
      while (i < source.length && source[i] !== "\n") blank();
      continue;
    }
    if (two === "/*") {
      blank(2);
      while (i < source.length && source.slice(i, i + 2) !== "*/") blank();
      blank(2);
      continue;
    }
    keep();
  }
  return out.join("");
}

/**
 * The body of the method enclosing `index`.
 *
 * <b>Why the scan is scoped to one method.</b> Without this, every positional read anywhere in the
 * file was attributed to the file's one named constant, and most files hold several readers over
 * SQL built inline — `AdminListingEndpoints` alone produced six complaints that were all correct
 * code read against the wrong query. A check that cries wolf is worse than no check, so a read is
 * only compared against a constant when it is inside the method that builds a command from that
 * constant.
 *
 * The method is found by walking back to the nearest signature at class-member indentation and
 * brace-matching forward from its opening brace. Returns null when either step fails, which is
 * reported as unchecked rather than guessed at.
 */
function enclosingMethod(source, index) {
  const before = source.slice(0, index);
  const signature = [...before.matchAll(/\n    (?:private|internal|public|protected)[^\n;]*\n?[^\n;]*\{/g)].pop();
  const start = signature ? before.lastIndexOf("\n    " + signature[0].trimStart().slice(0, 10)) : -1;
  const open = source.indexOf("{", start < 0 ? 0 : start);
  if (start < 0 || open < 0 || open > index) return null;

  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}" && --depth === 0) {
      return i > index ? { start: open, end: i, text: source.slice(open, i) } : null;
    }
  }
  return null;
}

/** Where a named constant is turned into a command: `new SqlCommand(Name` / `CreateCommand(Name`. */
function commandSites(source, name) {
  const sites = [];
  const pattern = new RegExp(`(?:new\\s+SqlCommand|CreateCommand)\\(\\s*${name}\\b`, "g");
  for (const m of source.matchAll(pattern)) sites.push(m.index);
  return sites;
}

/** Every positional read in the source: `reader.GetString(11)`, `r.GetFieldValue<DateTimeOffset>(3)`. */
function positionalReads(source) {
  const reads = [];
  const pattern = /\b(\w+)\.(Get\w+(?:<[^>()]+>)?)\(\s*(\d+)\s*\)/g;
  for (const m of source.matchAll(pattern)) {
    if (m[2] === "GetOrdinal" || m[2] === "GetName" || m[2] === "GetDataTypeName" || m[2] === "GetFieldType") {
      continue;
    }
    reads.push({ receiver: m[1], accessor: m[2].replace(/\s+/g, ""), ordinal: Number(m[3]), index: m.index });
  }
  return reads;
}

function scan() {
  const columnTypes = readColumnTypes();
  const checked = [];
  const wrong = [];
  const unchecked = [];

  for (const file of csharpFiles(apiDir)) {
    const relativePath = relative(root, file);
    const source = readFileSync(file, "utf8");
    // Comments blanked for everything that looks for *code*; the constants are read from the real
    // source, because a verbatim SQL string holds `--` comments of its own.
    const code = blankCsharpComments(source);
    const constants = namedSelectConstants(source);
    if (constants.length === 0) continue;
    if (constants.length > 1) {
      unchecked.push(`${relativePath}: ${constants.length} named SELECT constants, so a read cannot be tied to one`);
      continue;
    }

    const { name, sql } = constants[0];
    const list = selectList(sql);
    if (!list) {
      unchecked.push(`${relativePath}: ${name}'s select list could not be read`);
      continue;
    }

    const sites = commandSites(code, name);
    if (sites.length === 0) {
      unchecked.push(`${relativePath}: ${name} is never handed to a command in this file`);
      continue;
    }

    /* Only the methods that build a command from this constant, so a reader over other SQL in the
       same file is left alone. Overlapping bodies are de-duplicated by their opening brace. */
    const bodies = new Map();
    for (const site of sites) {
      const method = enclosingMethod(code, site);
      if (!method) {
        unchecked.push(`${relativePath}: could not find the method using ${name} at offset ${site}`);
        continue;
      }
      bodies.set(method.start, method);
    }

    const aliases = aliasesIn(sql);
    const reads = [...bodies.values()].flatMap((body) => positionalReads(body.text));
    for (const read of reads) {
      const expression = list[read.ordinal];
      if (expression === undefined) {
        // Out of range against this constant: almost certainly a reader over different SQL.
        unchecked.push(`${relativePath}: ${read.accessor}(${read.ordinal}) is past ${name}'s ${list.length} columns`);
        continue;
      }
      const type = typeOfExpression(expression, aliases, columnTypes);
      if (!type) {
        unchecked.push(`${relativePath}: column ${read.ordinal} of ${name} is \`${expression}\`, whose type is not decidable here`);
        continue;
      }
      const allowed = ACCESSORS_FOR_TYPE[type];
      if (!allowed) {
        unchecked.push(`${relativePath}: no accessor rule for SQL type \`${type}\` (column ${read.ordinal} of ${name})`);
        continue;
      }
      const entry = {
        file: relativePath,
        constant: name,
        ordinal: read.ordinal,
        expression,
        type,
        accessor: read.accessor,
        allowed,
      };
      checked.push(entry);
      if (read.accessor !== "IsDBNull" && !allowed.includes(read.accessor)) wrong.push(entry);
    }
  }

  return { checked, wrong, unchecked };
}

const columnTypes = readColumnTypes();
const result = scan();

// ---------------------------------------------------------------------------------------------
// 4. The tests.
// ---------------------------------------------------------------------------------------------

test("the migrations parse into column types that look like the schema they came from", () => {
  assert.ok(columnTypes.size > 200, `only ${columnTypes.size} typed columns were read from the migrations`);
  assert.equal(columnTypes.get("listings.location"), "geography");
  assert.equal(columnTypes.get("listings.slug"), "nvarchar");
  assert.equal(columnTypes.get("listings.id"), "bigint");
  assert.equal(columnTypes.get("listings.created_at"), "datetimeoffset");
  assert.equal(columnTypes.get("cities.slug"), "nvarchar");
});

test("the select list of DetailSelect is read by position, correctly", () => {
  const source = readFileSync(join(apiDir, "Endpoints", "AdminListingEndpoints.cs"), "utf8");
  const [constant] = namedSelectConstants(source);
  assert.equal(constant.name, "DetailSelect");

  const list = selectList(constant.sql);
  /* 30 since S0046 added the financial-history flag on the end, so the Delete button can ask the
     right confirmation; 29 before that, when S0041 added `li.managed_by` for the same reason -- the
     super-admin form had nothing to show but a blank. The count is asserted rather than derived on
     purpose: this result set is read by index, a column inserted in the middle shifts every read
     after it, and that has already happened once here (see below). A new column goes last, and
     this number goes up by one with it. */
  assert.equal(list.length, 30, `DetailSelect should select 30 columns, read ${list.length}`);
  assert.equal(list[11], "li.location.Lat");
  assert.equal(list[12], "li.location.Long");
  assert.equal(list[13], "ci.slug");
  assert.equal(list[14], "lo.slug");
  assert.equal(list[16], "pc.slug");
  assert.equal(list[28], "li.managed_by");
  // The flag, last, and an expression rather than a column: whether anything financial points here.
  assert.match(list[29], /EXISTS \(SELECT 1 FROM dbo\.subscriptions/);
});

test("the checker calls the defect a defect, and the fix a fix", () => {
  const source = readFileSync(join(apiDir, "Endpoints", "AdminListingEndpoints.cs"), "utf8");
  const [constant] = namedSelectConstants(source);
  const list = selectList(constant.sql);
  const aliases = aliasesIn(constant.sql);

  // The defect: GetString over li.location.Lat, which is float.
  assert.equal(typeOfExpression(list[11], aliases, columnTypes), "float");
  assert.ok(!ACCESSORS_FOR_TYPE.float.includes("GetString"), "GetString must not be allowed for float");

  // The fix: the city and locality slugs are strings, two columns further on.
  assert.equal(typeOfExpression(list[13], aliases, columnTypes), "nvarchar");
  assert.equal(typeOfExpression(list[14], aliases, columnTypes), "nvarchar");
  assert.ok(ACCESSORS_FOR_TYPE.nvarchar.includes("GetString"));
});

test("LoadDetail builds the public URL from the city and locality slugs, not the coordinates", () => {
  const source = blankCsharpComments(
    readFileSync(join(apiDir, "Endpoints", "AdminListingEndpoints.cs"), "utf8"),
  );
  assert.match(
    source,
    /PublicUrl\.ForListing\(\s*city,\s*locality,\s*category,\s*slug\s*\)/,
    "LoadDetail must pass the city and locality slugs it already read, by name",
  );
  assert.doesNotMatch(
    source,
    /PublicUrl\.ForListing\(\s*reader\.Get\w+\(\s*\d+\s*\)/,
    "the URL's city and locality must not be read positionally again: that is how this broke",
  );
});

test("every positional read this can check asks for a type the column can give", () => {
  const complaints = result.wrong.map(
    (w) =>
      `${w.file}: column ${w.ordinal} of ${w.constant} is \`${w.expression}\` (${w.type}), ` +
      `read with ${w.accessor}; allowed: ${w.allowed.join(", ")}`,
  );
  assert.deepEqual(complaints, [], `positional reads ask for the wrong type:\n  ${complaints.join("\n  ")}`);
});

test("the checker actually checked something, so a green result means something", () => {
  assert.ok(
    result.checked.length >= 20,
    `only ${result.checked.length} positional reads were type-checked; the scan has probably stopped finding them`,
  );
});

test("the checker reports what it could not check", () => {
  // Printed, not asserted on: the list is a coverage statement, and it grows as the API does.
  console.log(
    `  type-checked ${result.checked.length} positional reads; ` +
      `${result.unchecked.length} were not checkable:`,
  );
  for (const line of result.unchecked.slice(0, 40)) console.log(`    - ${line}`);
  if (result.unchecked.length > 40) console.log(`    … and ${result.unchecked.length - 40} more`);
  assert.ok(true);
});
