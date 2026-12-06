import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * A listing stops being a placeholder <i>before</i> its status stops being `draft`.
 *
 * <b>The bug this exists for.</b> `S0034` adds a CHECK constraint to `dbo.listings`:
 *
 * ```sql
 * CONSTRAINT listings_placeholder_is_a_draft CHECK (
 *     is_placeholder = 0 OR (status = 'draft' AND staged_for_listing_id IS NULL))
 * ```
 *
 * A placeholder is the row *Add a business* creates before the owner has typed anything, and the
 * first real save is what clears the flag. In `OwnerListingEndpoints.Update` that clearing happened
 * **after** the statement that writes the new status — so an owner who filled in a brand-new
 * business and pressed *Submit for review* in the same save had `status = 'pending_review'` written
 * while the row was still flagged a placeholder. SQL Server refused the UPDATE, the whole request
 * became a 500, and the statement that would have made it legal was the next one along, which never
 * ran. The standalone `POST /api/v1/me/listings/{id}/submit` had the same defect and never cleared
 * the flag at all.
 *
 * Observed on the deployed QA API on 2026-12-04 at 16:40:01, 16:40:36 and 16:40:39 UTC — three
 * attempts in thirty-eight seconds, which is what an owner retrying looks like. It blocks the
 * primary owner journey: add a business, fill it in, submit it.
 *
 * <b>Why a source scan rather than a test that runs the SQL.</b> The .NET integration tests run
 * without a database on purpose, so nothing in CI executes this statement pair; and the
 * transactional checks in `database/sqlserver/checks/` need a real connection, which CI has not
 * got. What is left is the ordering itself, which is static, local to one method, and exactly the
 * thing that was wrong. The invariant is worth stating in code because it is invisible at the call
 * site: both statements are correct on their own, and only their order is a bug.
 *
 * <b>What it checks.</b> In each listing-status method of `OwnerListingEndpoints.cs`, the
 * `ClearPlaceholderAsync` call must appear before any statement that writes `status` on
 * `dbo.listings`. It does not check that the clearing is present where no status is written — a
 * method that writes no status cannot violate the constraint.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
/* Every file that writes `dbo.listings.status`. `SuperAdminListingEndpoints` was added after its
   `Archive` handler was found to carry the same defect: it set `status = 'archived'` on a row that
   might still be flagged as a placeholder, which the database refuses. It is unreachable through
   the staff UI today, which is exactly why it needed a check rather than a note -- nothing would
   have told anyone when it became reachable. */
const files = [
  join(root, "backend", "BusinessDirectory.Api", "Endpoints", "OwnerListingEndpoints.cs"),
  join(root, "backend", "BusinessDirectory.Api", "Endpoints", "SuperAdminListingEndpoints.cs"),
];

/**
 * The method bodies of a C# file, as `{ name, text }`, found by brace counting.
 *
 * Crude and sufficient: this file is one static class of handlers, each a plain method.
 */
function methods(text) {
  const out = [];
  const signature =
    /(?:private|public|internal)\s+(?:static\s+)?async\s+Task<[^>]*>\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/g;
  let match;
  while ((match = signature.exec(text)) !== null) {
    // Walk to the opening brace of the body, then to its matching close.
    let i = text.indexOf("{", match.index);
    if (i === -1) continue;
    let depth = 0;
    let end = i;
    for (let j = i; j < text.length; j += 1) {
      if (text[j] === "{") depth += 1;
      else if (text[j] === "}") {
        depth -= 1;
        if (depth === 0) {
          end = j;
          break;
        }
      }
    }
    out.push({ name: match[1], text: text.slice(i, end), start: i });
  }
  return out;
}

/** Offset of the first write to `status` on `dbo.listings`, or -1. */
function firstStatusWrite(body) {
  /* Both spellings this file uses: a parameterised `SET status = @status` and the literal
     `SET status = 'pending_review'`. `SET status` alone would also match the enquiry and review
     handlers, which live in other files, so the table name is required nearby. */
  const pattern = /UPDATE\s+dbo\.listings[\s\S]{0,400}?SET\s+status\s*=/gi;
  const match = pattern.exec(body);
  return match ? match.index : -1;
}

/** Offset of the first `ClearPlaceholderAsync` call, or -1. */
function firstClearPlaceholder(body) {
  const match = /ClearPlaceholderAsync\s*\(/.exec(body);
  return match ? match.index : -1;
}

test("a listing stops being a placeholder before its status leaves 'draft'", () => {
  const offenders = [];
  let methodsWithStatusWrites = 0;

  for (const file of files) {
  const text = readFileSync(file, "utf8");

  for (const method of methods(text)) {
    const statusAt = firstStatusWrite(method.text);
    if (statusAt === -1) continue;
    methodsWithStatusWrites += 1;

    const clearAt = firstClearPlaceholder(method.text);
    if (clearAt === -1) {
      /* A status write with no clearing at all, which is correct in exactly one place.

         `DeleteOwned` writes `status = 'archived'`, but only on the branch it takes when the
         listing has a subscription or a payment behind it, and a placeholder can have neither: it
         is a row the owner has never saved, so nothing has ever been bought for it. A placeholder
         therefore always takes the other branch, which deletes the row outright. The flag is not
         cleared because the row does not survive.

         Named individually rather than matched by a pattern, so a second status write arriving in
         this file has to be considered rather than quietly excused. */
      if (method.name === "DeleteOwned") continue;
      offenders.push(
        `${method.name} writes dbo.listings.status but never calls ClearPlaceholderAsync, ` +
          "so queueing a placeholder violates listings_placeholder_is_a_draft and answers 500",
      );
      continue;
    }

    if (clearAt > statusAt) {
      const line = text.slice(0, method.start + clearAt).split("\n").length;
      offenders.push(
        `${method.name} clears the placeholder flag at line ${line}, after it writes the status. ` +
          "The row is briefly a placeholder that is not a draft, which the database refuses",
      );
    }
  }
  }

  assert.ok(
    methodsWithStatusWrites >= 3,
    `expected the owner save, submit and super-admin archive handlers to write a status; found ${methodsWithStatusWrites}. ` +
      "If the handlers moved, this check is looking in the wrong place and proving nothing.",
  );
  assert.deepEqual(offenders, [], offenders.join("\n  "));
});

test("the scanner actually catches the bug it was written for", () => {
  /* Mutation-checked in place: the defect as it was written, and the fixed order. A check that
     passes on the broken form is worse than none -- and the first draft of a sibling check in this
     repository did exactly that, which is why this test is here. */
  const broken = `{
      await using (var requeue = new SqlCommand(
          @"UPDATE dbo.listings
            SET status = @status,
                updated_at = SYSDATETIMEOFFSET()
            WHERE id = @id", conn, tx))
      {
          await requeue.ExecuteNonQueryAsync(ct);
      }
      await StagedListings.ClearPlaceholderAsync(conn, tx, id, ct);
  }`;
  assert.ok(firstStatusWrite(broken) > -1, "the status write must be found at all");
  assert.ok(firstClearPlaceholder(broken) > firstStatusWrite(broken), "this is the broken order");

  const fixed = `{
      await StagedListings.ClearPlaceholderAsync(conn, tx, id, ct);
      await using (var requeue = new SqlCommand(
          @"UPDATE dbo.listings
            SET status = @status
            WHERE id = @id", conn, tx))
      {
          await requeue.ExecuteNonQueryAsync(ct);
      }
  }`;
  assert.ok(firstClearPlaceholder(fixed) < firstStatusWrite(fixed), "this is the correct order");

  // A method that writes no listing status is not this check's business.
  assert.equal(firstStatusWrite('{ await using var c = new SqlCommand("SELECT 1", conn); }'), -1);
});

test("the constraint this protects is still the one in the migration", () => {
  /* If `S0034` is ever amended so that a placeholder may hold a non-draft status, the ordering
     above stops being load-bearing and this check should be deleted rather than left to pass for a
     reason that no longer exists. Reading the migration is how that gets noticed. */
  const migration = readFileSync(
    join(root, "database", "sqlserver", "migrations", "S0034__listing_staging.sql"),
    "utf8",
  );
  assert.match(
    migration,
    /listings_placeholder_is_a_draft[\s\S]{0,400}?is_placeholder\s*=\s*0\s*OR\s*\(\s*status\s*=\s*'draft'/i,
    "S0034 no longer says a placeholder must be a draft; re-read whether this check still applies",
  );
});
