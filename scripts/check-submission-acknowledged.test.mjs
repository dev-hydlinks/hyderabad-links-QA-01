import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Every owner route that puts a listing into the review queue says so.
 *
 * <b>The defect this exists for.</b> `Update` and `Submit` both send the owner's "it is waiting to
 * be reviewed" acknowledgement, and `Create` did not — so whether an owner heard anything depended
 * on which way they had reached the form.
 *
 * Both ways are live. The dashboard's single *Submit for review* button calls `createListing` when
 * there is no listing id yet and `updateListing` when there is
 * (`apps/main-website/src/app/account/actions.ts`). An owner adding a second business and
 * submitting it therefore heard nothing, while the same action on a placeholder row sent two
 * emails. That is exactly the asymmetry `ListingSubmissionNotifications` was written to avoid: its
 * own comment records that sending only from `/submit` "would have made the common path the silent
 * one". The reasoning was right and one path was missed.
 *
 * <b>Why a source scan.</b> The notification is written after the request's transaction commits and
 * swallows its own failures by design, so it cannot be asserted by a route-level test; the .NET
 * integration tests run without a database; and the transactional checks in
 * `database/sqlserver/checks/` test the schema, not which handler calls what. What is checkable is
 * the pairing itself — a handler that queues a listing and a handler that acknowledges it must be
 * the same handler — and that is the thing that was wrong.
 *
 * <b>What it does not claim.</b> Not that the email arrives. `notification_kinds_s0039.sql` covers
 * the rows, and delivery is proved only by a real send; see `docs/QA_STATUS.md` section 21i.
 *
 * Mutation-checked: removing the `SendSubmittedAsync` call from any one of the three handlers fails
 * this test and names it.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const file = join(
  root,
  "backend",
  "BusinessDirectory.Api",
  "Endpoints",
  "OwnerListingEndpoints.cs",
);

/**
 * The method bodies of a C# file, as `{ name, text }`, found by brace counting. The same crude,
 * sufficient approach as `check-placeholder-status-order.test.mjs`: this file is one static class of
 * plain handler methods.
 */
function methods(text) {
  const out = [];
  const signature =
    /(?:private|public|internal)\s+(?:static\s+)?async\s+Task<[^>]*>\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/g;
  let match;
  while ((match = signature.exec(text)) !== null) {
    const open = text.indexOf("{", match.index);
    if (open === -1) continue;
    let depth = 0;
    let end = open;
    for (let j = open; j < text.length; j += 1) {
      if (text[j] === "{") depth += 1;
      else if (text[j] === "}") {
        depth -= 1;
        if (depth === 0) {
          end = j;
          break;
        }
      }
    }
    out.push({ name: match[1], text: text.slice(open, end) });
  }
  return out;
}

/**
 * The owner handlers that can leave a listing in `pending_review`.
 *
 * Named rather than detected. Detection would have to recognise three different spellings — the
 * literal `'pending_review'`, the `@status` parameter `Update` binds, and the `initialStatus`
 * `Create` passes to `ListingWriter.InsertListing` — and a rule that silently matches nothing is
 * worse than a list somebody has to maintain. If a fourth route starts queueing listings, add it
 * here; the first assertion below is what stops this list quietly going stale.
 */
const QUEUEING_HANDLERS = ["Create", "Update", "Submit"];

test("the handlers this check names are all still present", () => {
  const found = methods(readFileSync(file, "utf8")).map((m) => m.name);
  const missing = QUEUEING_HANDLERS.filter((name) => !found.includes(name));

  assert.deepEqual(
    missing,
    [],
    `OwnerListingEndpoints no longer has: ${missing.join(", ")}. Re-read this check rather than ` +
      "deleting it: a renamed or removed handler means the rule needs restating, not dropping.",
  );
});

test("every owner route that queues a listing acknowledges the submission", () => {
  const bodies = new Map(methods(readFileSync(file, "utf8")).map((m) => [m.name, m.text]));

  const silent = QUEUEING_HANDLERS.filter(
    (name) => !/ListingSubmissionNotifications\.SendSubmittedAsync\s*\(/.test(bodies.get(name)),
  );

  assert.deepEqual(
    silent,
    [],
    `These handlers put a listing into the review queue and tell the owner nothing: ` +
      `${silent.join(", ")}. The dashboard reaches Create and Update from the same button, so a ` +
      "gap here means the acknowledgement depends on which path the owner happened to take.",
  );
});

test("the acknowledgement is sent after the commit, never inside the transaction", () => {
  /* The whole reason this is safe to call at all. A notification row written inside the owner's
     transaction would make a `notifications.kind` the database has not heard of — S0039 unapplied —
     cost somebody their listing. */
  const bodies = new Map(methods(readFileSync(file, "utf8")).map((m) => [m.name, m.text]));
  const wrong = [];

  for (const name of QUEUEING_HANDLERS) {
    const body = bodies.get(name);
    const commit = body.indexOf("tx.CommitAsync");
    const send = body.indexOf("ListingSubmissionNotifications.SendSubmittedAsync");
    if (commit === -1 || send === -1 || send < commit) wrong.push(name);
  }

  assert.deepEqual(
    wrong,
    [],
    `SendSubmittedAsync must come after tx.CommitAsync in: ${wrong.join(", ")}. Inside the ` +
      "transaction, an unrecognised notification kind would roll back the owner's own work.",
  );
});
