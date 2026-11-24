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
  for (const server of ["hl-db.database.windows.net", "198.38.93.235", "something.azurewebsites.net"]) {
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

test("every production host the browser guard refuses is refused here too", async () => {
  /* The two lists are duplicated on purpose (the browser guard is TypeScript). This fails if they
     drift, which is the only thing that makes duplicating them safe. */
  const { readFileSync } = await import("node:fs");
  const guard = readFileSync(resolve(repoRoot, "tests/e2e/support/guard.ts"), "utf8");
  const script_ = readFileSync(resolve(repoRoot, "scripts/check-db-target.mjs"), "utf8");

  const hostsIn = (source) => {
    const block = /PRODUCTION_HOSTS\s*=\s*\[([\s\S]*?)\]/.exec(source)?.[1] ?? "";
    return [...block.matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();
  };

  assert.deepEqual(
    hostsIn(script_),
    hostsIn(guard),
    "scripts/check-db-target.mjs and tests/e2e/support/guard.ts disagree about which hosts are production",
  );
});
