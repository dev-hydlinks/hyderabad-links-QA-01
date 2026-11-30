/**
 * One SqlConnection serves one open DataReader at a time.
 *
 * Running a second command on a connection while a reader from it is still open throws
 * `There is already an open DataReader associated with this Connection which must be closed first.`
 * — at runtime, only when that branch is reached, and only with a real database. Nothing else in
 * this project catches it: the .NET integration tests are deliberately hermetic (CLAUDE.md), so a
 * handler that does this builds clean, passes every test, and then answers **500** to a real user.
 *
 * **It has happened twice.** `Subscriptions.RecordVerifiedPaymentAsync` carries a comment about the
 * first time, where it turned an unknown order into a 500 instead of a 404. The second was
 * `AdminAuthEndpoints.Login`, where writing the audit row for an unknown email from inside the
 * reader block meant **every staff sign-in with an address that does not exist answered 500 instead
 * of 401** — so the websites showed "Something went wrong. Please try again." instead of "Email or
 * password is incorrect", which is the opposite of a useful message. On a database where no admin
 * account had been created yet, that is every sign-in attempt.
 *
 * This scan is the cheap guard that a database test cannot be: it reads the source.
 *
 * **What it looks for.** Inside the lexical scope of an open reader, any other command being
 * executed on the connection — `ExecuteNonQueryAsync`, `ExecuteScalarAsync`, a second
 * `ExecuteReaderAsync`, a transaction `CommitAsync`/`RollbackAsync`, or a call to a helper known to
 * run one (`WriteAudit`). Reading the reader itself is fine; so are sequential reader blocks, which
 * is the ordinary shape and must not be flagged.
 *
 * The fix is always the same: read what you need, let the reader close, then do the rest.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const apiRoot = join(repoRoot, "backend", "BusinessDirectory.Api");

/** Things that run a command on the connection, and so cannot happen while a reader is open. */
const REENTRANT = /\b(ExecuteNonQueryAsync|ExecuteScalarAsync|ExecuteReaderAsync)\b|\bWriteAudit\s*\(|\btx\.(CommitAsync|RollbackAsync)\b/;

/** Opening a reader. Both `await using var r = ...` and `await using (var r = ...)` appear here. */
const OPENS_READER = /await\s+using\s*\(?\s*var\s+\w+\s*=\s*await\s+\w+\.ExecuteReaderAsync/;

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
 * Offences in one file: a reentrant call inside a reader's lexical scope.
 *
 * Brace counting rather than a C# parser, which is enough because the shape being looked for is
 * local — a reader and a command within a few lines of each other in the same method.
 */
export function offencesIn(source, label = "") {
  const lines = source.split("\n");
  const found = [];

  for (let i = 0; i < lines.length; i++) {
    if (!OPENS_READER.test(lines[i])) continue;

    /* Where the reader's scope ends. For `await using (var r = ...) { ... }` it is that block; for
       `await using var r = ...;` it is the enclosing block, so in both cases the scope ends when
       the brace depth measured from this line first goes negative. */
    let depth = 0;
    for (let j = i; j < lines.length; j++) {
      const line = lines[j];

      if (j > i) {
        const code = line.replace(/\/\/.*$/, "");
        if (REENTRANT.test(code)) {
          found.push({
            line: j + 1,
            readerLine: i + 1,
            text: line.trim().slice(0, 90),
            label,
          });
        }
      }

      depth += (line.match(/{/g) ?? []).length;
      depth -= (line.match(/}/g) ?? []).length;
      if (j > i && depth < 0) break;      // left the reader's scope
      if (j > i && depth === 0 && /}\s*$/.test(line.trim()) && /await\s+using\s*\(/.test(lines[i])) break;
    }
  }

  return found;
}

test("no command runs on a connection while one of its readers is open", () => {
  const offences = [];
  for (const file of csharpFiles(apiRoot)) {
    const where = relative(repoRoot, file);
    offences.push(...offencesIn(readFileSync(file, "utf8"), where));
  }

  assert.deepEqual(
    offences.map((o) => `${o.label}:${o.line} (reader opened at ${o.readerLine}) ${o.text}`),
    [],
    "a second command runs while a DataReader is open; read the values out, close the reader, then act",
  );
});

test("the scan catches the AdminAuthEndpoints shape that actually shipped", () => {
  /* The bug as it was, reduced. If this stops being reported, the scan has stopped working and the
     test above is passing for the wrong reason. */
  const buggy = `
        await using (var find = new SqlCommand("SELECT id FROM dbo.admin_users", conn, tx))
        {
            await using var reader = await find.ExecuteReaderAsync(ct);
            if (!await reader.ReadAsync(ct))
            {
                await WriteAudit(conn, tx, null, "admin.sign_in_failed", http, new { }, ct);
                await tx.CommitAsync(ct);
                return Results.Problem("no");
            }
            adminId = reader.GetInt64(0);
        }
`;
  assert.ok(offencesIn(buggy).length > 0, "the scan no longer detects the bug it was written for");
});

test("sequential reader blocks are not flagged", () => {
  /* The ordinary shape, and by far the most common: one reader closes before the next opens. A scan
     that cannot tell these apart would be turned off within a week. */
  const fine = `
        await using (var command = new SqlCommand("SELECT a FROM t", conn))
        await using (var reader = await command.ExecuteReaderAsync(ct))
        {
            while (await reader.ReadAsync(ct)) { rows.Add(reader.GetInt32(0)); }
        }

        await using (var command = new SqlCommand("SELECT b FROM u", conn))
        await using (var reader = await command.ExecuteReaderAsync(ct))
        {
            while (await reader.ReadAsync(ct)) { more.Add(reader.GetInt32(0)); }
        }
`;
  assert.deepEqual(offencesIn(fine), []);
});

test("work after the reader block has closed is not flagged", () => {
  const fine = `
        await using (var find = new SqlCommand("SELECT id FROM t", conn, tx))
        {
            await using var reader = await find.ExecuteReaderAsync(ct);
            known = await reader.ReadAsync(ct);
            if (known) { id = reader.GetInt64(0); }
        }

        if (!known)
        {
            await WriteAudit(conn, tx, null, "admin.sign_in_failed", http, new { }, ct);
            await tx.CommitAsync(ct);
        }
`;
  assert.deepEqual(offencesIn(fine), []);
});
