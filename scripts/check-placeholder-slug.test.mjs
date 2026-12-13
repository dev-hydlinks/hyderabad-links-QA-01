import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * A listing's slug is the business name by the time the listing stops being a placeholder.
 *
 * <b>The bug this exists for.</b> Pressing *Add your business* creates a real row before the owner
 * has typed anything, and `slug` is NOT NULL and unique directory-wide (S0015), so that row is
 * given `new-<user>-<seconds>`. The first real save wrote the name and cleared the placeholder
 * flag — and never replaced the slug. `ListingWriter.UpdateListing` deliberately does not touch a
 * slug (D63: an owner must not invalidate a link they have printed on a board) and
 * `RenameByStaffAsync` is staff-only, so nothing in the owner's journey ever minted the real one.
 *
 * A listing named "Anuraagam" therefore went live at
 * `/event-organisers/beeramguda/new-97-219347101` instead of `/event-organisers/beeramguda/anuraagam`.
 * "Rithik automotives" was the same fault at `/…/new-94-218565486`; it was corrected one row at a
 * time with `npm run db:reslug --apply`, which left the cause untouched, which is why a second
 * listing arrived with the same kind of address. This check is about the cause.
 *
 * <b>Why a source scan rather than a test that runs the SQL.</b> The same reason as
 * `check-placeholder-status-order.test.mjs`: the .NET integration tests run without a database on
 * purpose, so nothing in CI can execute these statements, and the transactional checks in
 * `database/sqlserver/checks/` need a connection CI has not got. What is left is the two orderings,
 * which are static, invisible at the call site, and exactly what was wrong.
 *
 * <b>What it checks.</b> Three things, each of which would restore the defect on its own:
 *   1. `ClearPlaceholderAsync` mints the slug before it clears the flag — the mint finds its row by
 *      `is_placeholder = 1`, so afterwards it would match nothing and silently do nothing.
 *   2. `MintPlaceholderSlugAsync` is filtered on `is_placeholder = 1`. That filter is the whole
 *      reason this is minting a first slug rather than a rename, and so the whole reason it does
 *      not breach D63.
 *   3. Where a handler both writes the listing and clears the flag, it writes first. The slug is
 *      derived from the stored name, and once minted it is frozen by D63 — deriving it from the
 *      placeholder name would be permanent.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const api = join(root, "backend", "BusinessDirectory.Api");

const stagedListings = readFileSync(join(api, "Listings", "StagedListings.cs"), "utf8");
const listingWriter = readFileSync(join(api, "Listings", "ListingWriter.cs"), "utf8");

/* Every file that clears the placeholder flag. The owner's save and submit paths and the super
   admin's archive path all call it; all three left the slug behind before this, which is the
   argument for fixing it inside the one method they share rather than at each call site. */
const callers = [
  join(api, "Endpoints", "OwnerListingEndpoints.cs"),
  join(api, "Endpoints", "SuperAdminListingEndpoints.cs"),
];

/**
 * The method bodies of a C# file, as `{ name, text, start }`, found by brace counting.
 *
 * Crude and sufficient, as in the sibling check. `Task` as well as `Task<T>`, because
 * `ClearPlaceholderAsync` returns a bare `Task` and the sibling check's pattern would miss it —
 * which would have made this file pass by reading nothing.
 */
function methods(text) {
  const out = [];
  const signature =
    /(?:private|public|internal)\s+(?:static\s+)?async\s+Task(?:<[^>]*>)?\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/g;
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
    out.push({ name: match[1], text: text.slice(open, end), start: open });
  }
  return out;
}

/** One method by name, or undefined. */
function method(text, name) {
  return methods(text).find((m) => m.name === name);
}

/** Offset of the first call to `name`, or -1. Comments are not calls. */
function callAt(body, name) {
  const match = new RegExp(String.raw`(?<!///.*)\b${name}\s*\(`).exec(body);
  return match ? match.index : -1;
}

/** Offset of the statement that clears the flag, or -1. */
function clearsFlagAt(body) {
  const match = /SET\s+is_placeholder\s*=\s*0/i.exec(body);
  return match ? match.index : -1;
}

test("clearing the placeholder flag mints the slug first", () => {
  const clear = method(stagedListings, "ClearPlaceholderAsync");
  assert.ok(clear, "ClearPlaceholderAsync was not found in StagedListings.cs; this check is proving nothing");

  const mintAt = callAt(clear.text, "MintPlaceholderSlugAsync");
  const flagAt = clearsFlagAt(clear.text);

  assert.ok(flagAt > -1, "ClearPlaceholderAsync no longer clears is_placeholder; re-read this check");
  assert.ok(
    mintAt > -1,
    "ClearPlaceholderAsync does not mint the slug, so a listing saved from the Add-your-business " +
      "placeholder keeps its `new-<user>-<seconds>` address for ever — the Anuraagam defect",
  );
  assert.ok(
    mintAt < flagAt,
    "ClearPlaceholderAsync clears is_placeholder before minting the slug. The mint finds its row " +
      "by `is_placeholder = 1`, so in this order it matches nothing and does nothing, silently",
  );
});

test("the mint is filtered on the placeholder flag, which is what makes it a mint and not a rename", () => {
  const mint = method(listingWriter, "MintPlaceholderSlugAsync");
  assert.ok(mint, "MintPlaceholderSlugAsync was not found in ListingWriter.cs");

  assert.match(
    mint.text,
    /is_placeholder\s*=\s*1/,
    "MintPlaceholderSlugAsync no longer restricts itself to placeholder rows. That filter is the " +
      "only thing standing between this and an owner's edit moving a live public URL, which " +
      "decision D63 forbids",
  );

  /* A placeholder is an unpublished draft (`listings_placeholder_is_a_draft`, S0034), so its slug
     was never an address and there is nothing to redirect from. If this ever starts writing
     history it is no longer minting a first slug, and the reasoning in both doc comments is stale. */
  assert.doesNotMatch(
    mint.text,
    /SlugHistory/,
    "MintPlaceholderSlugAsync writes slug history. A placeholder slug was never public, so this " +
      "would reserve a meaningless word for ever and advertise a redirect from an address that " +
      "never existed",
  );
});

test("a handler writes the owner's name before it clears the placeholder flag", () => {
  const offenders = [];
  let checked = 0;

  for (const file of callers) {
    const text = readFileSync(file, "utf8");
    for (const m of methods(text)) {
      const clearAt = callAt(m.text, "ClearPlaceholderAsync");
      const writeAt = callAt(m.text, "ListingWriter\\.UpdateListing");
      if (clearAt === -1 || writeAt === -1) continue;

      checked += 1;
      if (writeAt > clearAt) {
        const line = text.slice(0, m.start + clearAt).split("\n").length;
        offenders.push(
          `${m.name} clears the placeholder flag at line ${line}, before it writes the listing. ` +
            "The slug would be derived from the stored placeholder name instead of the owner's, " +
            "and D63 means nothing would ever move it again",
        );
      }
    }
  }

  assert.ok(
    checked >= 1,
    "no handler was found that both writes a listing and clears the placeholder flag. The owner " +
      "save path does both; if it has moved, this check is looking in the wrong place",
  );
  assert.deepEqual(offenders, [], offenders.join("\n  "));
});

test("the placeholder still gets a generated slug, which is why any of this is needed", () => {
  /* If the placeholder insert is ever changed to take a name, or to leave the slug null, the whole
     mint becomes dead code and should be deleted rather than left to pass. Reading the insert is
     how that gets noticed. The shape is also asserted by `SlugGenerator.LooksGenerated`, whose
     unit tests name this exact string. */
  assert.match(
    stagedListings,
    /CONCAT\('new-',\s*CAST\(@user AS varchar\(20\)\)/,
    "the Add-your-business placeholder no longer mints a `new-<user>-<seconds>` slug; re-read " +
      "whether MintPlaceholderSlugAsync still has a job",
  );
});

test("the scanner actually catches the bug it was written for", () => {
  /* Mutation-checked in place: the defect as it was, and the fix. A check that passes on the
     broken form is worse than none. */
  const brokenOrder = `{
      await using var command = new SqlCommand(
          @"UPDATE dbo.listings
            SET is_placeholder = 0
            WHERE id = @id AND is_placeholder = 1", conn, tx);
      await command.ExecuteNonQueryAsync(ct);
      await ListingWriter.MintPlaceholderSlugAsync(conn, tx, listingId, ct);
  }`;
  assert.ok(clearsFlagAt(brokenOrder) > -1, "the clearing statement must be found at all");
  assert.ok(
    callAt(brokenOrder, "MintPlaceholderSlugAsync") > clearsFlagAt(brokenOrder),
    "this is the order that makes the mint a no-op",
  );

  const noMintAtAll = `{
      await using var command = new SqlCommand(
          @"UPDATE dbo.listings SET is_placeholder = 0 WHERE id = @id", conn, tx);
      await command.ExecuteNonQueryAsync(ct);
  }`;
  assert.equal(
    callAt(noMintAtAll, "MintPlaceholderSlugAsync"),
    -1,
    "this is the code as it was when Anuraagam was created, and it must read as absent",
  );

  const fixed = `{
      await ListingWriter.MintPlaceholderSlugAsync(conn, tx, listingId, ct);
      await using var command = new SqlCommand(
          @"UPDATE dbo.listings SET is_placeholder = 0 WHERE id = @id", conn, tx);
  }`;
  assert.ok(
    callAt(fixed, "MintPlaceholderSlugAsync") < clearsFlagAt(fixed),
    "this is the correct order",
  );

  // And the name-before-clear scan, in both orders.
  const writeFirst = `{
      await ListingWriter.UpdateListing(conn, tx, id, value, lat, lng, ct);
      await StagedListings.ClearPlaceholderAsync(conn, tx, id, ct);
  }`;
  const clearFirst = `{
      await StagedListings.ClearPlaceholderAsync(conn, tx, id, ct);
      await ListingWriter.UpdateListing(conn, tx, id, value, lat, lng, ct);
  }`;
  assert.ok(
    callAt(writeFirst, "ListingWriter\\.UpdateListing") < callAt(writeFirst, "ClearPlaceholderAsync"),
    "this is the correct order",
  );
  assert.ok(
    callAt(clearFirst, "ListingWriter\\.UpdateListing") > callAt(clearFirst, "ClearPlaceholderAsync"),
    "this is the order that would freeze the placeholder name into the address",
  );
});
