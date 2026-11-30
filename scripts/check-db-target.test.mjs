/**
 * Tests for scripts/check-db-target.mjs.
 *
 * The guard is only worth having if it refuses, so most of these check a refusal. Each one runs the
 * real script in a child process with `ConnectionStrings__Default` set, because the environment
 * variable is the first thing it reads and that keeps the test away from the machine's own
 * user-secrets entirely.
 *
 * Nothing here is a real host. The production strings are the patterns the guard matches on, which
 * are already written down in the script and in tests/e2e/support/guard.ts.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const script = "scripts/check-db-target.mjs";

/** Runs the guard with `connectionString` and returns { code, out }. */
function run(connectionString, args = []) {
  try {
    const out = execFileSync(process.execPath, [script, ...args], {
      cwd: repoRoot,
      encoding: "utf8",
      env: { ...process.env, ConnectionStrings__Default: connectionString },
    });
    return { code: 0, out };
  } catch (error) {
    return { code: error.status ?? 1, out: `${error.stdout ?? ""}${error.stderr ?? ""}` };
  }
}

test("a local QA database is accepted", () => {
  const { code, out } = run("Server=localhost;Database=HyderabadLinks_QA;Integrated Security=True");
  assert.equal(code, 0);
  assert.match(out, /db target: local/);
  assert.match(out, /HyderabadLinks_QA/);
});

test("the spellings of this machine are all local", () => {
  for (const server of ["localhost", "127.0.0.1", ".", "(local)", "localhost\\SQLEXPRESS", ".,1433", "(localdb)\\MSSQLLocalDB"]) {
    const { code } = run(`Server=${server};Database=HyderabadLinks_QA;Integrated Security=True`);
    assert.equal(code, 0, `"${server}" should be read as local`);
  }
});

test("a production host is refused, and the host is not printed", () => {
  /*
   * `198.38.93.235` was in this list until 2026-11-30 and is deliberately no longer: it is the
   * approved QA server (see APPROVED_QA_SERVERS), and it is the production host as well, because
   * one SQL Server instance holds both catalogues. It is not less guarded for being out of this
   * loop -- it is guarded on the *catalogue* now, by the four "the verified QA target" tests at the
   * foot of this file, one of which is the production catalogue on that exact server being refused.
   */
  for (const server of ["hl-db.database.windows.net", "something.azurewebsites.net", "db.hyderabadlinks.com"]) {
    const { code, out } = run(`Server=${server};Database=whatever;User ID=sa;Password=hunter2`);
    assert.equal(code, 1, `"${server}" should be refused`);
    assert.match(out, /REFUSED - production/);
    // The whole point: the verdict is actionable without the address or the password in it.
    assert.ok(!out.includes(server), "the guard printed the server it refused");
    assert.ok(!out.includes("hunter2"), "the guard printed the password");
  }
});

test("a host that is merely not local is refused too", () => {
  const { code, out } = run("Server=db.internal.example;Database=anything;User ID=sa;Password=hunter2");
  assert.equal(code, 1);
  assert.match(out, /REFUSED - not local/);
  assert.ok(!out.includes("db.internal.example"));
  assert.ok(!out.includes("hunter2"));
});

test("--expect refuses the wrong catalogue on the right server", () => {
  const { code, out } = run(
    "Server=localhost;Database=HyderabadLinks;Integrated Security=True",
    ["--expect", "HyderabadLinks_QA"],
  );
  assert.equal(code, 1);
  assert.match(out, /wrong catalogue/);
});

test("--expect accepts the named catalogue whatever its case", () => {
  const { code } = run(
    "Server=localhost;Database=hyderabadlinks_qa;Integrated Security=True",
    ["--expect", "HyderabadLinks_QA"],
  );
  assert.equal(code, 0);
});

test("Data Source and Initial Catalog are read as well as Server and Database", () => {
  const { code, out } = run("Data Source=localhost;Initial Catalog=HyderabadLinks_QA;Integrated Security=True");
  assert.equal(code, 0);
  assert.match(out, /HyderabadLinks_QA/);
});

test("a connection string with no server is refused rather than assumed safe", () => {
  const { code, out } = run("Database=HyderabadLinks_QA;Integrated Security=True");
  assert.equal(code, 1);
  assert.match(out, /REFUSED/);
});

test("--quiet prints nothing and still answers through the exit code", () => {
  const safe = run("Server=localhost;Database=HyderabadLinks_QA;Integrated Security=True", ["--quiet"]);
  assert.equal(safe.code, 0);
  assert.equal(safe.out.trim(), "");

  const unsafe = run("Server=x.database.windows.net;Database=d", ["--quiet"]);
  assert.equal(unsafe.code, 1);
  assert.equal(unsafe.out.trim(), "");
});

test("the production host list still holds the hosts it must refuse", async () => {
  /*
   * This used to compare the list against a second copy in the browser suites' guard. Those suites
   * are gone, so this is the only copy -- which makes the list itself worth asserting directly,
   * rather than leaving nothing in its place. Each entry below is a server this project must never
   * aim a destructive database command at.
   */
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(resolve(repoRoot, "scripts/check-db-target.mjs"), "utf8");

  const block = /PRODUCTION_HOSTS\s*=\s*\[([\s\S]*?)\]/.exec(source)?.[1] ?? "";
  const hosts = [...block.matchAll(/"([^"]+)"/g)].map((m) => m[1]);

  for (const required of ["hyderabadlinks.com", "azurewebsites.net", "database.windows.net", "vercel.app"]) {
    assert.ok(hosts.includes(required), `PRODUCTION_HOSTS no longer refuses ${required}`);
  }
  /* The shared host is an address rather than a name, so it is checked by shape, not printed. */
  assert.ok(
    hosts.some((host) => /^\d+\.\d+\.\d+\.\d+$/.test(host)),
    "PRODUCTION_HOSTS no longer refuses the shared database server's address",
  );
});

/*
 * The approved-remote-QA-server path, added when the QA environment turned out to have no local
 * SQL Server to point at (no native macOS build, and no Docker in this project).
 *
 * APPROVED_QA_SERVERS is empty in the committed file, so these tests write a copy of the guard with
 * one fictional host in the list and run that. Patching a copy rather than the real script keeps
 * the committed default -- local only -- genuinely asserted by every test above, and means a test
 * can never leave an approved host behind in the file.
 */
import { writeFileSync, readFileSync as read, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

const APPROVED = "hl-qa-sql.example.net";

/** A copy of the guard with `host` approved, and a runner for it. Nothing real is approved. */
function runWithApproved(connectionString, args = [], host = APPROVED) {
  const source = read(resolve(repoRoot, "scripts/check-db-target.mjs"), "utf8");
  const patched = source.replace(
    /const APPROVED_QA_SERVERS = \[[\s\S]*?\];/,
    `const APPROVED_QA_SERVERS = ["${host}"];`,
  );
  assert.notEqual(patched, source, "could not patch APPROVED_QA_SERVERS -- has it been renamed?");

  const dir = mkdtempSync(resolve(tmpdir(), "hl-guard-"));
  const copy = resolve(dir, "check-db-target.mjs");
  writeFileSync(copy, patched);

  try {
    const out = execFileSync(process.execPath, [copy, ...args], {
      cwd: repoRoot,
      encoding: "utf8",
      env: { ...process.env, ConnectionStrings__Default: connectionString },
    });
    return { code: 0, out };
  } catch (error) {
    return { code: error.status ?? 1, out: `${error.stdout ?? ""}${error.stderr ?? ""}` };
  }
}

test("the committed guard approves exactly one server, and it is the verified QA one", async () => {
  /*
   * This asserts the *contents* of the allow-list, not merely that it is short. An entry here
   * overrides the production-host refusal, so a second one appearing without the owner approving it
   * is the thing most worth catching -- and so is a first one appearing in a comment, which is how
   * this test earned its place.
   */
  const source = read(resolve(repoRoot, "scripts/check-db-target.mjs"), "utf8");
  const block = /const APPROVED_QA_SERVERS = \[([\s\S]*?)\];/.exec(source)?.[1] ?? null;
  assert.notEqual(block, null, "APPROVED_QA_SERVERS is gone");
  assert.deepEqual(
    [...block.matchAll(/"([^"]+)"/g)].map((m) => m[1]),
    [QA_SERVER],
    "the approved QA server list changed: that needs the owner's approval, not a commit",
  );
});

test("an approved QA server with the expected catalogue is accepted", () => {
  const { code, out } = runWithApproved(
    `Server=${APPROVED};Database=HyderabadLinks_QA;User ID=qa;Password=hunter2`,
    ["--expect", "HyderabadLinks_QA"],
  );
  assert.equal(code, 0);
  assert.match(out, /db target: approved QA server/);
  assert.ok(!out.includes("hunter2"), "the guard printed the password");
  assert.ok(!out.includes(APPROVED), "the guard printed the server");
});

test("an approved QA server is still refused without --expect, because DEV may share the host", () => {
  const { code, out } = runWithApproved(`Server=${APPROVED};Database=HyderabadLinks_QA;User ID=qa;Password=hunter2`);
  assert.equal(code, 1);
  assert.match(out, /needs an expected catalogue/);
  assert.ok(!out.includes("hunter2"));
});

test("an approved QA server does not admit another database on the same server", () => {
  /* The case this whole mechanism exists to refuse: right server, wrong database. */
  const { code, out } = runWithApproved(
    `Server=${APPROVED};Database=HyderabadLinks_DEV;User ID=qa;Password=hunter2`,
    ["--expect", "HyderabadLinks_QA"],
  );
  assert.equal(code, 1);
  assert.match(out, /wrong catalogue/);
});

test("--local-only refuses an approved QA server, so the destructive verbs stay local", () => {
  const { code, out } = runWithApproved(
    `Server=${APPROVED};Database=HyderabadLinks_QA;User ID=qa;Password=hunter2`,
    ["--local-only", "--expect", "HyderabadLinks_QA"],
  );
  assert.equal(code, 1);
  assert.match(out, /local-only/);
});

test("--local-only still accepts a local database", () => {
  const { code, out } = runWithApproved(
    "Server=localhost;Database=HyderabadLinks_QA;Integrated Security=True",
    ["--local-only", "--expect", "HyderabadLinks_QA"],
  );
  assert.equal(code, 0);
  assert.match(out, /db target: local/);
});

test("approving one server approves nothing else, and no production host leaks in", () => {
  for (const server of ["hl-db.database.windows.net", "198.38.93.235", "other.example.net"]) {
    const { code } = runWithApproved(
      `Server=${server};Database=HyderabadLinks_QA;User ID=qa;Password=hunter2`,
      ["--expect", "HyderabadLinks_QA"],
    );
    assert.equal(code, 1, `"${server}" should still be refused`);
  }
});

test("an approved entry is matched whole, never as a pattern", () => {
  /* If the list were matched as a substring, this attacker-ish host would pass. */
  const { code } = runWithApproved(
    `Server=${APPROVED}.evil.example;Database=HyderabadLinks_QA;User ID=qa;Password=hunter2`,
    ["--expect", "HyderabadLinks_QA"],
  );
  assert.equal(code, 1, "a host merely containing an approved name was admitted");
});

/*
 * ---------------------------------------------------------------------------------------------
 * The verified QA target, 2026-11-30.
 *
 * These run against the REAL committed guard, not a patched copy, because the pair below is the
 * one this project actually uses and the whole point is that it behaves correctly as shipped.
 *
 * The server is shared: it holds the QA catalogue, the production catalogue
 * `hyderab3_workingmodel`, and an unrelated application. So the catalogue is the only thing
 * separating QA from production here, and that is what these tests pin.
 *
 * No password below is real, and nothing here connects to anything.
 */

/** The approved QA server. Also the production host -- which is why the catalogue tests matter. */
const QA_SERVER = "198.38.93.235";
const QA_CATALOGUE = "hyderab3_qa2_hl_db";
const PRODUCTION_CATALOGUE = "hyderab3_workingmodel";

test("the verified QA target is accepted, and nothing identifying is printed", () => {
  const { code, out } = run(
    `Server=${QA_SERVER},1433;Database=${QA_CATALOGUE};User ID=qa;Password=hunter2`,
    ["--expect", QA_CATALOGUE],
  );
  assert.equal(code, 0);
  assert.match(out, /db target: approved QA server/);
  assert.match(out, new RegExp(QA_CATALOGUE));
  assert.ok(!out.includes("hunter2"), "the guard printed the password");
  assert.ok(!out.includes(QA_SERVER), "the guard printed the server address");
});

test("the verified QA target is read the same way with a port or a tcp: prefix", () => {
  for (const server of [QA_SERVER, `${QA_SERVER},1433`, `tcp:${QA_SERVER},1433`, `tcp:${QA_SERVER}`]) {
    const { code } = run(
      `Server=${server};Database=${QA_CATALOGUE};User ID=qa;Password=hunter2`,
      ["--expect", QA_CATALOGUE],
    );
    assert.equal(code, 0, `"${server}" should normalise to the approved address`);
  }
});

test("the DEV/production catalogue is refused on the approved QA server", () => {
  /* The case the catalogue check exists for: right host, wrong database. */
  const { code, out } = run(
    `Server=${QA_SERVER};Database=${PRODUCTION_CATALOGUE};User ID=qa;Password=hunter2`,
    ["--expect", QA_CATALOGUE],
  );
  assert.equal(code, 1);
  assert.match(out, /wrong catalogue/);
  assert.ok(!out.includes("hunter2"));
});

test("the approved QA server is refused with no --expect at all", () => {
  /* Without this, approving a shared host would be a blank cheque over every database on it. */
  const { code, out } = run(`Server=${QA_SERVER};Database=${QA_CATALOGUE};User ID=qa;Password=hunter2`);
  assert.equal(code, 1);
  assert.match(out, /needs an expected catalogue/);
});

test("the destructive verbs refuse the approved QA server, because it is not local", () => {
  /* db:reset, db:seed-dev and db:repair pass --local-only in package.json. */
  const { code, out } = run(
    `Server=${QA_SERVER};Database=${QA_CATALOGUE};User ID=qa;Password=hunter2`,
    ["--local-only", "--expect", QA_CATALOGUE],
  );
  assert.equal(code, 1);
  assert.match(out, /local-only/);
});

test("approving the QA server approves no other address on the internet", () => {
  for (const server of ["198.38.93.236", "198.38.93.2", "1198.38.93.235", "198.38.93.235.evil.example"]) {
    const { code } = run(
      `Server=${server};Database=${QA_CATALOGUE};User ID=qa;Password=hunter2`,
      ["--expect", QA_CATALOGUE],
    );
    assert.equal(code, 1, `"${server}" should be refused: it is not the approved address`);
  }
});

test("the npm db: scripts all expect the verified QA catalogue", async () => {
  /*
   * The guard can only check a catalogue it was told to expect, so the scripts passing the right
   * one is half the protection. Asserted here rather than trusted, because a script added later
   * without --expect would reach the approved server with no catalogue check at all.
   */
  const pkg = JSON.parse(read(resolve(repoRoot, "package.json"), "utf8"));
  const dbScripts = Object.entries(pkg.scripts).filter(([name]) => name.startsWith("db:"));
  assert.ok(dbScripts.length >= 7, "expected the db: scripts to still be here");

  for (const [name, command] of dbScripts) {
    assert.ok(
      command.includes(`--expect ${QA_CATALOGUE}`),
      `${name} does not pass --expect ${QA_CATALOGUE}`,
    );
    assert.ok(command.includes("with-db-guard.mjs"), `${name} does not go through the guard`);
  }

  for (const name of ["db:reset", "db:seed-dev", "db:repair"]) {
    assert.ok(
      pkg.scripts[name].includes("--local-only"),
      `${name} is destructive and must stay local-only`,
    );
  }
});
