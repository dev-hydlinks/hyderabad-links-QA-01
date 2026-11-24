#!/usr/bin/env node
// Migration safety check. Run locally with `npm run check:migrations` and in CI.
//
// It checks database/sqlserver/migrations, the live path. database/migrations holds the original
// PostgreSQL migrations, kept as history (decision D41) and never run again, so there is nothing to
// enforce about them any more.
//
// Rules enforced:
//  1. Files are named S0001__short_description.sql, with an optional ".notx" before the extension
//     for a migration that has to run outside a transaction (see MigrationRunner).
//  2. Version numbers start at 1, have no gaps and no duplicates. A version is also allowed to be
//     missing from this folder when a script of that number sits in ../manual, which holds the
//     scripts DbUp must never run -- S0027, the finalising half of the identity split, is applied
//     by hand after a deployment is verified, so it reserves its number without being here.
//  3. No file is empty.
//  4. Destructive statements (DROP TABLE/COLUMN/SCHEMA/DATABASE/TYPE, TRUNCATE, DELETE without WHERE,
//     ALTER COLUMN ... TYPE) are rejected unless the file contains an approval comment:
//         -- approved-destructive: <reason or ticket>
//     That comment is how a human approval is recorded in code review.
//  5. From S0026 onward, DROP CONSTRAINT with a hard-coded name is rejected. The production
//     database's schema was applied by hand and adopted with `npm run db:baseline`, so its primary
//     keys, foreign keys, unique keys and defaults carry server-generated names
//     (`PK__favourit__E123B678E7D5A97B`) rather than the ones these scripts declare. A migration
//     that names a constraint it did not create works on a clean database and fails there, which is
//     the worst way for a migration to be wrong: it passes every test and breaks in production.
//     Find the constraint in `sys` by what it is, then drop it through QUOTENAME -- S0013, S0017
//     and S0026 all show the pattern. The floor is S0026 because earlier migrations are already
//     applied and cannot be changed.
//  6. From S0030 onward, destructive statements are also looked for INSIDE string literals, because
//     rule 5 requires constraint drops to be built as a string and run through sp_executesql -- and
//     rule 4 reads the SQL with its literals stripped out, so exactly the form rule 5 mandates was
//     the one form rule 4 could not see. A DROP hidden in a literal demanded no approval marker,
//     and CI reads that same marker to decide whether a pending migration may be applied
//     unattended, so a destructive migration written in the required style was classified additive.
//     This pass also covers the verbs rule 4 never listed: DROP CONSTRAINT, DROP INDEX, DROP VIEW,
//     DROP TRIGGER/FUNCTION/PROCEDURE, sp_rename and any ALTER COLUMN. It is conservative by
//     design: a statement it cannot place is treated as destructive, and the cost of a false
//     positive is one reviewed comment line. The floor is S0030 because that is the first migration
//     not yet applied anywhere -- S0010 to S0029 carry such statements and are already in
//     production journals, where editing them would change nothing (DbUp journals by name) while
//     making the history harder to read.

import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const FILE_PATTERN = /^S(\d{4})__([a-z0-9_]+)(\.notx)?\.sql$/;
const APPROVAL_PATTERN = /^[ \t]*--[ \t]*approved-destructive:[ \t]*\S+/im; // reason must be on the same line

/** Remove comments and string literals so words inside them are not mistaken for SQL. */
export function stripSql(sql) {
  let out = "";
  let i = 0;
  while (i < sql.length) {
    const two = sql.slice(i, i + 2);
    if (two === "--") {
      while (i < sql.length && sql[i] !== "\n") i++;
    } else if (two === "/*") {
      const end = sql.indexOf("*/", i + 2);
      i = end === -1 ? sql.length : end + 2;
    } else if (sql[i] === "'") {
      i++;
      while (i < sql.length) {
        if (sql[i] === "'" && sql[i + 1] === "'") i += 2; // escaped quote
        else if (sql[i] === "'") { i++; break; }
        else i++;
      }
      out += "''";
    } else {
      out += sql[i++];
    }
  }
  return out;
}

/**
 * Remove comments but keep string literals, for the rule 6 pass.
 *
 * Rule 4 uses stripSql, which blanks literals so prose inside them is not read as SQL. Rule 6 needs
 * the opposite: the literal body is where a dynamic statement lives. Comments still have to go, or
 * a migration explaining what it does not do ("no DROP TABLE here") would be flagged for saying so.
 */
export function stripComments(sql) {
  let out = "";
  let i = 0;
  while (i < sql.length) {
    const two = sql.slice(i, i + 2);
    if (two === "--") {
      while (i < sql.length && sql[i] !== "\n") i++;
    } else if (two === "/*") {
      const end = sql.indexOf("*/", i + 2);
      i = end === -1 ? sql.length : end + 2;
    } else if (sql[i] === "'") {
      /* Copy the literal through, quotes and all, so its contents reach the rules. */
      out += sql[i++];
      while (i < sql.length) {
        if (sql[i] === "'" && sql[i + 1] === "'") { out += "''"; i += 2; }
        else if (sql[i] === "'") { out += sql[i++]; break; }
        else out += sql[i++];
      }
    } else {
      out += sql[i++];
    }
  }
  return out;
}

/** Rule 5 applies from this version on. Earlier migrations are already applied and cannot change. */
export const DYNAMIC_DROP_FLOOR = 26;

/**
 * The constraint names a file drops literally, e.g. `DROP CONSTRAINT favourites_pkey`.
 *
 * A drop built through QUOTENAME is the approved form and does not match, because what follows
 * DROP CONSTRAINT there is a `'` (inside the string being built) rather than an identifier.
 * Pass the stripped SQL: comments and string literals must already be gone, or the pattern inside
 * the dynamic SQL would be read as real code.
 */
export function literalDropConstraints(code) {
  const names = [];
  const pattern = /\bDROP\s+CONSTRAINT\s+(?:IF\s+EXISTS\s+)?([A-Za-z_@#][A-Za-z0-9_@#$]*|\[[^\]]+\])/gi;
  let m;
  while ((m = pattern.exec(code)) !== null) names.push(m[1]);
  return [...new Set(names)];
}

const DESTRUCTIVE_RULES = [
  { name: "DROP TABLE", test: (s) => /\bDROP\s+TABLE\b/i.test(s) },
  { name: "DROP COLUMN", test: (s) => /\bDROP\s+COLUMN\b/i.test(s) },
  { name: "DROP SCHEMA", test: (s) => /\bDROP\s+SCHEMA\b/i.test(s) },
  { name: "DROP DATABASE", test: (s) => /\bDROP\s+DATABASE\b/i.test(s) },
  { name: "DROP TYPE", test: (s) => /\bDROP\s+TYPE\b/i.test(s) },
  { name: "TRUNCATE", test: (s) => /\bTRUNCATE\b/i.test(s) },
  { name: "ALTER COLUMN ... TYPE", test: (s) => /\bALTER\s+COLUMN\b[^;]*\bTYPE\b/i.test(s) },
  {
    name: "DELETE without WHERE",
    test: (s) => s.split(";").some((stmt) => /\bDELETE\s+FROM\b/i.test(stmt) && !/\bWHERE\b/i.test(stmt)),
  },
];

/**
 * Rule 6 applies from this version on: the first migration not applied to any database.
 *
 * Deliberately not 1. S0010 to S0029 contain drops of exactly the kind rule 6 looks for and carry
 * no marker; they are recorded in production's journal, so re-reading them cannot make them safer,
 * and adding a comment to an applied migration only makes the history misleading. S0030 is where
 * the rule can still change an outcome.
 */
export const HIDDEN_DESTRUCTIVE_FLOOR = 30;

/**
 * The verbs rule 4 never listed. Each loses data or breaks something that depends on it, and none
 * was detectable at all before -- a literal `DROP CONSTRAINT` passed the checker as readily as one
 * built in a string.
 */
const EXTRA_DESTRUCTIVE_RULES = [
  { name: "DROP CONSTRAINT", test: (s) => /\bDROP\s+CONSTRAINT\b/i.test(s) },
  { name: "DROP INDEX", test: (s) => /\bDROP\s+INDEX\b/i.test(s) },
  { name: "DROP VIEW", test: (s) => /\bDROP\s+VIEW\b/i.test(s) },
  { name: "DROP TRIGGER", test: (s) => /\bDROP\s+TRIGGER\b/i.test(s) },
  { name: "DROP FUNCTION", test: (s) => /\bDROP\s+FUNCTION\b/i.test(s) },
  { name: "DROP PROCEDURE", test: (s) => /\bDROP\s+(PROCEDURE|PROC)\b/i.test(s) },
  { name: "DROP DEFAULT", test: (s) => /\bDROP\s+DEFAULT\b/i.test(s) },
  /* A rename is a drop as far as anything reading the old name is concerned. */
  { name: "sp_rename", test: (s) => /\bsp_rename\b/i.test(s) },
  /* Rule 4 only caught "ALTER COLUMN ... TYPE". Narrowing a column, or making it NOT NULL, loses
     just as much without the word TYPE anywhere in it. */
  { name: "ALTER COLUMN", test: (s) => /\bALTER\s+COLUMN\b/i.test(s) },
];

/** Rule 6 looks for everything rule 4 does, plus the verbs above. */
export const HIDDEN_DESTRUCTIVE_RULES = [...DESTRUCTIVE_RULES, ...EXTRA_DESTRUCTIVE_RULES];

/** Returns a list of human-readable problems. Empty list means the migrations pass. */
export function checkMigrations(dir) {
  const problems = [];
  if (!existsSync(dir)) return [`Migrations directory not found: ${dir}`];

  const sqlFiles = readdirSync(dir).filter((f) => f.toLowerCase().endsWith(".sql")).sort();
  const versions = [];

  for (const file of sqlFiles) {
    const match = FILE_PATTERN.exec(file);
    if (!match) {
      problems.push(`${file}: name must look like S0001__short_description.sql (lowercase letters, digits, underscores), optionally S0001__name.notx.sql.`);
      continue;
    }
    versions.push(Number(match[1]));

    const raw = readFileSync(path.join(dir, file), "utf8");
    const code = stripSql(raw);
    if (code.trim() === "") {
      problems.push(`${file}: file contains no SQL.`);
      continue;
    }

    const hits = DESTRUCTIVE_RULES.filter((r) => r.test(code)).map((r) => r.name);
    if (hits.length > 0 && !APPROVAL_PATTERN.test(raw)) {
      problems.push(
        `${file}: destructive statement(s) found (${hits.join(", ")}). ` +
          `Add a line "-- approved-destructive: <reason>" only after explicit approval.`,
      );
    }

    /* Rule 6. Same approval marker as rule 4, because the question it answers is the same one:
       may CI apply this unattended? The message says where the statement was found, since the whole
       problem is that it is somewhere rule 4 does not look. */
    if (Number(match[1]) >= HIDDEN_DESTRUCTIVE_FLOOR && !APPROVAL_PATTERN.test(raw)) {
      const withLiterals = stripComments(raw);
      const hidden = HIDDEN_DESTRUCTIVE_RULES.filter((r) => r.test(withLiterals)).map((r) => r.name);
      if (hidden.length > 0) {
        problems.push(
          `${file}: destructive statement(s) found (${hidden.join(", ")}), including inside dynamic SQL or ` +
            `string literals. Add a line "-- approved-destructive: <reason>" only after explicit approval. ` +
            `CI reads that marker to decide whether a pending migration may be applied unattended.`,
        );
      }
    }

    if (Number(match[1]) >= DYNAMIC_DROP_FLOOR) {
      const named = literalDropConstraints(code);
      if (named.length > 0) {
        problems.push(
          `${file}: DROP CONSTRAINT names a constraint directly (${named.join(", ")}). ` +
            `Production's constraint names are server-generated, so find it in sys by what it is ` +
            `and drop it through QUOTENAME (see S0026 for the pattern).`,
        );
      }
    }
  }

  /* Numbers reserved by ../manual. Those scripts are deliberately outside this folder (DbUp would
     run them otherwise), but they still own their version, and a later migration must not reuse it
     or the two would be impossible to tell apart in the journal and in conversation. */
  const reserved = new Set();
  const manualDir = path.join(dir, "..", "manual");
  if (existsSync(manualDir)) {
    for (const file of readdirSync(manualDir)) {
      /* The double underscore is what distinguishes a migration of its own, like
         S0027__customer_identity_finalise.sql, from a script belonging to one that is already in
         the migrations folder, like S0026_down.sql -- that one shares S0026's number on purpose,
         because it is S0026's rollback. */
      const match = /^S(\d{4})__/.exec(file);
      if (!match) continue;
      const version = Number(match[1]);
      reserved.add(version);
      if (versions.includes(version)) {
        problems.push(`${file}: version S${match[1]} is also used in the migrations folder.`);
      }
    }
  }

  const seen = new Set();
  for (const v of versions) {
    if (seen.has(v)) problems.push(`Duplicate migration version ${String(v).padStart(4, "0")}.`);
    seen.add(v);
  }
  // Contiguous once the manual folder's reserved numbers are counted alongside this folder's.
  const all = [...new Set([...seen, ...reserved])].sort((a, b) => a - b);
  all.forEach((v, idx) => {
    if (v !== idx + 1) {
      problems.push(`Version gap or bad start: expected S${String(idx + 1).padStart(4, "0")} but found S${String(v).padStart(4, "0")}.`);
    }
  });
  return [...new Set(problems)];
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const dir = process.argv[2]
    ? path.resolve(process.argv[2])
    : path.join(here, "..", "database", "sqlserver", "migrations");
  const problems = checkMigrations(dir);
  if (problems.length > 0) {
    console.error("Migration check FAILED:\n" + problems.map((p) => ` - ${p}`).join("\n"));
    process.exit(1);
  }
  console.log(`Migration check passed (${dir}).`);
}
