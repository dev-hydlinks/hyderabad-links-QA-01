import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Every kind of edit to a listing that is on the site goes back to a moderator (Phase 2).
 *
 * Whole-listing staging (S0034) made that true of the details form and of nothing else. The
 * thirteen section handlers — photos, opening hours, questions, About content, offerings,
 * languages, Good to know, links — write their own tables and never touched `dbo.listings`. A
 * staged copy is created as a `draft`, and the moderator's pending-change queue selects
 * `pending_review`. So an owner who opened a pending change, corrected their opening hours and
 * went away left a copy that was saved, was in nobody's queue, would never reach the site, and
 * said nothing about it on any screen.
 *
 * `StagedWrites.QueueSql`, run by the endpoint filter after any successful section write, closes
 * it. Two things can quietly undo that, and neither is a compile error:
 *
 * 1. **A fourteenth endpoint.** A new write route on the listings group without the filter is a
 *    section an owner can change without anybody reviewing it. The first test below is the reason
 *    the rule is a filter rather than a line in each handler, held to its word.
 * 2. **Drift between the statement and its database check.** `staged_edit_requeue.sql` is the only
 *    evidence this works against real rows — a unit test can assert the *text* of the SQL and
 *    nothing about its behaviour. If the C# changes and the check does not, the check keeps passing
 *    while proving something about a statement nothing runs.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const read = (...parts) => readFileSync(join(root, ...parts), "utf8");

const endpoints = join(root, "backend", "BusinessDirectory.Api", "Endpoints");
const stagedWrites = read("backend", "BusinessDirectory.Api", "Listings", "StagedWrites.cs");
const check = read("database", "sqlserver", "checks", "staged_edit_requeue.sql");

const FILTER = "RefuseWritesToPublishedListings";

/**
 * Write routes on the owner's listings group that deliberately do **not** send an edit to review,
 * each with the reason. Anything else found without the filter fails the test.
 */
const EXEMPT = {
  'MapPut("/{id:long}"': "the details form: it writes the status itself, through ListingReadiness",
  'MapPost("/{id:long}/submit"': "submitting is the act of queueing it",
  'MapPost("/{id:long}/pending-changes"': "makes the staged copy; there is nothing to queue yet",
  'MapDelete("/{id:long}/pending-changes"': "throws the staged copy away",
  'MapDelete("/{id:long}"': "deletes the listing",
  'MapPost("/{id:long}/alerts/{alertId:long}/acknowledge"':
    "an alert is a message to the owner, not part of the public page",
  'MapGroup("/{id:long}/subscription"':
    "money, not content: it carries RefuseStagedListings instead, because a staged copy cannot hold a plan",
};

/** The markup with its commentary removed, so a test never matches an explanation. */
const code = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*(\/\/|\/\/\/)[^\n]*$/gm, "");

test("every write route on a listing's sections sends the edit back to review", () => {
  const files = readdirSync(endpoints).filter((n) => n.startsWith("Owner") && n.endsWith(".cs"));
  assert.ok(files.length >= 10, `Expected the owner endpoint files; found ${files.length}.`);

  const unguarded = [];

  for (const name of files) {
    const source = code(readFileSync(join(endpoints, name), "utf8"));

    /* Each mapping call with its chained calls, up to the statement's end. A route group counts
       too: the filter on a group covers every route in it, which is the point of the overload. */
    for (const [statement] of source.matchAll(
      /\bMap(?:Post|Put|Patch|Delete|Group)\([^;]*;/g,
    )) {
      /* The listing id has to be the first segment. StagedWrites reads the `id` route value of
         /me/listings/{id}/..., so "/requests/{id:long}/withdraw" on the services group is a
         different id entirely and nothing here applies to it. */
      if (!/\(\s*"\/\{id:long\}/.test(statement)) continue;

      const head = statement.slice(0, statement.indexOf(",") + 1).replace(/,$/, "");
      const exempt = Object.keys(EXEMPT).find((key) => statement.includes(key));
      if (exempt) continue;

      if (!statement.includes(FILTER)) {
        unguarded.push(`${name}: ${head.trim()}`);
      }
    }
  }

  assert.deepEqual(
    unguarded,
    [],
    "A write route on a listing with no RefuseWritesToPublishedListings: an owner can change this " +
      "section of a live listing without a moderator ever seeing it. Add the filter, or add the " +
      `route to EXEMPT in this file with the reason.\n  ${unguarded.join("\n  ")}`,
  );
});

test("the section groups that must carry the filter still do", () => {
  /* The positive half of the test above, so that deleting a route does not read as a pass. These
     are the six sections a staged copy holds, besides the categories the details form writes. */
  const expected = [
    ["OwnerMediaEndpoints.cs", "media"],
    ["OwnerOpeningHoursEndpoints.cs", "hours"],
    ["OwnerListingContentEndpoints.cs", "faqs"],
    ["OwnerListingContentEndpoints.cs", "content"],
    ["OwnerAttributeEndpoints.cs", "attributes"],
    ["OwnerLinkEndpoints.cs", "links"],
  ];

  for (const [file, section] of expected) {
    const source = code(readFileSync(join(endpoints, file), "utf8"));
    const guarded = [...source.matchAll(/\bMap(?:Post|Put|Patch|Delete|Group)\([^;]*;/g)].some(
      ([statement]) => statement.includes(section) && statement.includes(FILTER),
    );
    assert.ok(guarded, `${file}: the ${section} routes no longer carry ${FILTER}.`);
  }
});

// ------------------------------------------------------------------ the statement and its check

/** Whitespace collapsed, and the listing id parameter named the same on both sides. */
const normalise = (sql) =>
  sql
    .replace(/\s+/g, " ")
    .replace(/\bid = @\w+/g, "id = @id")
    .trim();

/** The verbatim string assigned to `QueueSql`, without its C# quoting. */
function queueSqlFromCSharp() {
  const start = stagedWrites.indexOf("public const string QueueSql");
  assert.notEqual(start, -1, "StagedWrites.QueueSql is gone.");
  const open = stagedWrites.indexOf('@"', start);
  const close = stagedWrites.indexOf('";', open);
  assert.ok(open !== -1 && close > open, "Could not read the QueueSql verbatim string.");
  return stagedWrites.slice(open + 2, close).replace(/""/g, '"');
}

test("the database check runs the statement the API runs", () => {
  const sql = normalise(queueSqlFromCSharp());

  /* Compared as the UPDATE alone. The C# wraps it with its own DECLARE and a trailing SELECT; the
     check declares @prior once at the top and reads it into a variable, because it asserts on the
     value rather than returning it. The UPDATE is the part that decides which rows are touched,
     and that is the part that must not drift. */
  const update = sql.slice(sql.indexOf("UPDATE dbo.listings"), sql.indexOf(";", sql.indexOf("UPDATE dbo.listings")));
  assert.ok(update.includes("WHERE id = @id"), "The statement no longer looks like an UPDATE.");

  const inCheck = normalise(check);
  assert.ok(
    inCheck.includes(update),
    "staged_edit_requeue.sql does not contain the statement StagedWrites.QueueSql runs, so it is " +
      "proving something about SQL nothing executes. Copy the statement across.\n\n" +
      `Expected to find:\n${update}`,
  );
});

test("every condition the API applies is one the check exercises", () => {
  /* The comparison above pins the first copy. The check repeats the UPDATE for each case it
     refuses -- no address, too short, not staged -- and those repeats are where a condition could
     be dropped while the first copy still matches. */
  const conditions = normalise(queueSqlFromCSharp())
    .split(/\bAND\b/)
    .slice(1)
    .map((part) => part.replace(/;.*$/, "").trim())
    .filter(Boolean);

  assert.ok(
    conditions.length >= 6,
    `Expected the WHERE conditions; parsed ${conditions.length}. The parser has stopped working.`,
  );

  /* Each requeue statement in the check, taken whole. Counting occurrences across the file would
     be wrong: the check also asserts the moderator's queue query, which legitimately contains
     `staged_for_listing_id IS NOT NULL` without being a copy of this statement. And the setup
     writes -- making the copy rejected, blanking its address -- are not copies of it either. */
  const inCheck = normalise(check);
  const statements = [];
  const opening = /UPDATE dbo\.listings SET status = 'pending_review'/g;
  for (const match of inCheck.matchAll(opening)) {
    const end = inCheck.indexOf(";", match.index);
    statements.push(inCheck.slice(match.index, end === -1 ? undefined : end));
  }

  assert.ok(
    statements.length >= 4,
    `The check runs the statement ${statements.length} times; it needs one per case it refuses.`,
  );

  statements.forEach((statement, index) => {
    for (const condition of conditions) {
      assert.ok(
        statement.includes(condition),
        `Requeue statement ${index + 1} of ${statements.length} in staged_edit_requeue.sql is ` +
          `missing "${condition}", so it is not the statement the API runs.`,
      );
    }
  });
});

// ------------------------------------------------------------------ what the owner is told

const editor = read("apps", "main-website", "src", "components", "account", "ListingEditor.tsx");
const editPage = read(
  "apps", "main-website", "src", "app", "account", "listings", "[id]", "edit", "page.tsx",
);

test("the editor is told when it is editing a copy of a live listing", () => {
  /* The page already works out `isCopy` for its own banner. Passing it down is what lets the
     buttons and the sentence under them stop contradicting the API. */
  assert.match(
    code(editPage),
    /sendsToReview=\{isCopy\}/,
    "The edit page no longer tells ListingEditor that this copy goes to review.",
  );
});

test("one button, not two, when every change goes to review", () => {
  const source = code(editor);

  assert.match(
    source,
    /sendsToReview \? null : \(/,
    "Save changes is drawn unconditionally again: on a copy of a live listing it offers a choice " +
      "between saving and sending that does not exist.",
  );
  assert.match(source, /Save and send for review/, "The combined button's label is gone.");
});

test("the editor does not promise that saving keeps work to yourself", () => {
  const source = code(editor);
  const claim = "Save keeps your work without sending it to us";

  assert.ok(
    source.includes(claim),
    "The sentence for an ordinary draft is gone; that case has not changed.",
  );

  /* It must be the false branch of the condition, never the only text. This is the sentence the
     bug hid behind: it was true of a draft and false of a staged copy, and the screen said it to
     both. */
  const at = source.indexOf(claim);
  const conditional = source.lastIndexOf("sendsToReview", at);
  assert.ok(
    conditional !== -1 && at - conditional < 600,
    "The promise that saving does not send anything is no longer conditional on which kind of " +
      "listing is being edited.",
  );
});
