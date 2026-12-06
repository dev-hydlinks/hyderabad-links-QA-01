import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * An INSERT a unique index can refuse has to handle being refused.
 *
 * <b>The defect this exists for.</b> `POST /api/v1/me/taxonomy-suggestions` records "my area is not
 * listed". S0032 puts a unique index on `(kind, normalised)` filtered to pending rows, deliberately,
 * so that two owners describing the same missing area produce one queue item rather than two. The
 * handler read the table first to find a request already waiting, and then inserted.
 *
 * Check-then-insert is not a guarantee. Two requests a few milliseconds apart both read "nothing
 * there" and both write; the index refuses the second. Nothing caught that refusal, so the second
 * owner's perfectly reasonable question ended as an unhandled `SqlException` and a 500. The comment
 * above the read said the index "would refuse the insert anyway" as though that were the protection
 * — it was the exposure, because a refusal nobody handles is a crash.
 *
 * <b>Why a source scan.</b> The race needs two concurrent writers against a real database. The
 * .NET integration tests run without a database on purpose (CI has none), and the transactional
 * checks in `database/sqlserver/checks/` are single-connection — `taxonomy_suggestions_smoke.sql`
 * assertion 2 proves the *database* refuses the duplicate, which is the half that was never in
 * doubt. What is checkable here is that the API's write is wrapped in the handler for that refusal,
 * which is the half that was missing.
 *
 * Mutation-checked: removing the `catch` clause, or the `IsUniqueViolation` filter on it, fails
 * this test.
 */

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..");
const source = readFileSync(
  join(repoRoot, "backend", "BusinessDirectory.Api", "Endpoints", "OwnerSuggestionEndpoints.cs"),
  "utf8",
);

test("the suggestion INSERT is guarded against the uniqueness refusal it can provoke", () => {
  assert.match(
    source,
    /INSERT INTO dbo\.taxonomy_suggestions/,
    "this check is about that INSERT; if it has moved, move the check with it",
  );

  assert.match(
    source,
    /catch \(SqlException \w+\) when \(SqlErrors\.IsUniqueViolation\(\w+\)\)/,
    "the INSERT can be refused by S0032's filtered unique index when two owners ask for the same " +
      "name at once. Without this catch that refusal is an unhandled SqlException and a 500.",
  );
});

test("the refusal is recovered from rather than reported as a failure", () => {
  /* The loser's correct answer is the winner's row: the same answer the read a few lines above
     would have given a moment later. Answering 500, or inventing an id, would both be wrong. */
  const catchBody = source.slice(source.indexOf("IsUniqueViolation"));

  assert.match(
    catchBody,
    /FindPendingAsync/,
    "after a uniqueness refusal the handler must re-read the request that won, so the second owner " +
      "is told their question is already in the queue",
  );

  assert.match(
    catchBody,
    /AlreadyRequested: true/,
    "the recovered answer is the same one the pre-insert read gives: already requested, not an error",
  );
});

test("one query answers 'is this already waiting?', for both callers", () => {
  /* The check before the insert and the recovery after a refusal must ask the same question the
     same way. Two copies of that SELECT is how they drift apart. */
  const selects = source.match(/SELECT TOP \(1\) id FROM dbo\.taxonomy_suggestions/g) ?? [];

  assert.equal(
    selects.length,
    1,
    "the pending-request lookup belongs in one helper (FindPendingAsync) called twice, not written " +
      `twice. Found ${selects.length} copies.`,
  );
});
