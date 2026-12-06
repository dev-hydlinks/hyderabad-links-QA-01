/**
 * Tests for scripts/with-db-guard.mjs.
 *
 * The claim being tested is narrow and worth stating: **when the guard refuses, the command does not
 * run.** "It printed a refusal" is not the same thing, so most of these prove the command was never
 * started, by giving it a command whose only job is to leave a file behind and then asserting the
 * file is not there.
 *
 * No database is opened anywhere here. The guard reads `ConnectionStrings__Default` from the
 * environment before it looks anywhere else, so every case sets it to a string that describes a
 * target without ever being connected to, and the "command" is always a short node script.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, copyFileSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, resolve, join } from "node:path";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const wrapper = "scripts/with-db-guard.mjs";

const SAFE = "Server=localhost;Database=HyderabadLinks_QA;Integrated Security=True";
const PRODUCTION = "Server=hl.database.windows.net;Database=prod;User ID=sa;Password=hunter2";
const NOT_LOCAL = "Server=db.internal.example;Database=anything;User ID=sa;Password=hunter2";
const WRONG_CATALOGUE = "Server=localhost;Database=SomethingElse;Integrated Security=True";

let scratch;

/** A node script that writes `marker` and exits with `code`. Standing in for a database command. */
function commandThatRuns(marker, code = 0) {
  const file = join(scratch, `cmd-${Math.random().toString(36).slice(2)}.mjs`);
  writeFileSync(
    file,
    `import { writeFileSync } from "node:fs";\n` +
      `writeFileSync(${JSON.stringify(marker)}, process.argv.slice(2).join(" "));\n` +
      `process.exit(${code});\n`,
  );
  return [process.execPath, file];
}

function run(connectionString, args) {
  try {
    const out = execFileSync(process.execPath, [wrapper, ...args], {
      cwd: repoRoot,
      encoding: "utf8",
      env: { ...process.env, ConnectionStrings__Default: connectionString },
    });
    return { code: 0, out };
  } catch (error) {
    return { code: error.status ?? 1, out: `${error.stdout ?? ""}${error.stderr ?? ""}` };
  }
}

test.before(() => {
  scratch = mkdtempSync(join(tmpdir(), "with-db-guard-"));
});

test.after(() => {
  rmSync(scratch, { recursive: true, force: true });
});

// ------------------------------------------------------------------ the command must not run
test("a production target blocks the command, and the command does not run", () => {
  const marker = join(scratch, "production.txt");
  const { code, out } = run(PRODUCTION, ["--expect", "HyderabadLinks_QA", "--", ...commandThatRuns(marker)]);

  assert.equal(code, 1, "a refusal must not exit 0");
  assert.match(out, /REFUSED - production/);
  assert.match(out, /was not run/);
  assert.equal(existsSync(marker), false, "the command ran even though the guard refused");
  // The refusal is readable without leaking what it refused.
  assert.ok(!out.includes("hunter2"), "the wrapper printed a password");
  assert.ok(!out.includes("hl.database.windows.net"), "the wrapper printed the host");
});

test("a merely-not-local target blocks the command too", () => {
  const marker = join(scratch, "not-local.txt");
  const { code, out } = run(NOT_LOCAL, ["--expect", "HyderabadLinks_QA", "--", ...commandThatRuns(marker)]);

  assert.equal(code, 1);
  assert.match(out, /REFUSED - not local/);
  assert.equal(existsSync(marker), false);
});

test("the right server with the wrong catalogue blocks the command", () => {
  const marker = join(scratch, "wrong-catalogue.txt");
  const { code, out } = run(WRONG_CATALOGUE, ["--expect", "HyderabadLinks_QA", "--", ...commandThatRuns(marker)]);

  assert.equal(code, 1);
  assert.match(out, /wrong catalogue/);
  assert.equal(existsSync(marker), false, "a local server is not enough; the catalogue must match");
});

test("no connection string anywhere blocks the command and exits 2", () => {
  /*
   * "Nothing found" has to be run for somewhere that really has nothing: an empty
   * `ConnectionStrings__Default` is not the absence of a connection string, it is an instruction to
   * look in the next place -- user-secrets, then appsettings.Development.json -- and on a developer
   * machine those usually hold one. The first version of this test set the variable to "" and
   * passed with exit 0, because the guard found the real local target and correctly allowed it.
   *
   * So both scripts are copied into an empty directory with no csproj and no appsettings, and the
   * variable is removed rather than blanked. Now there genuinely is nothing to find, and the thing
   * being tested is that the guard refuses instead of reading "nothing to check" as "nothing
   * wrong" -- the failure mode that would make it worse than no guard at all.
   */
  const bare = mkdtempSync(join(tmpdir(), "with-db-guard-bare-"));
  mkdirSync(join(bare, "scripts"), { recursive: true });
  for (const file of ["with-db-guard.mjs", "check-db-target.mjs"]) {
    copyFileSync(resolve(repoRoot, "scripts", file), join(bare, "scripts", file));
  }

  const marker = join(scratch, "absent.txt");
  const env = { ...process.env };
  delete env.ConnectionStrings__Default;
  delete env["ConnectionStrings:Default"];

  let code = 0;
  let out = "";
  try {
    out = execFileSync(
      process.execPath,
      [wrapper, "--expect", "HyderabadLinks_QA", "--", ...commandThatRuns(marker)],
      { cwd: bare, encoding: "utf8", env },
    );
  } catch (error) {
    code = error.status ?? 1;
    out = `${error.stdout ?? ""}${error.stderr ?? ""}`;
  }

  assert.equal(code, 2, out);
  assert.match(out, /NOT FOUND/);
  assert.match(out, /was not run/);
  assert.equal(existsSync(marker), false, "the command ran with no target checked at all");

  rmSync(bare, { recursive: true, force: true });
});

test("an empty connection string falls through to the configured sources, it is not a free pass", () => {
  /* Documents the behaviour the test above was first written against. An empty variable means
     "look further", and whether that ends in a pass or a refusal is then decided by what the next
     source holds -- which is the guard's job, not the wrapper's. What must never happen is the
     empty value itself being treated as safe, so this asserts a verdict was actually reached. */
  const marker = join(scratch, "empty-env.txt");
  const { code, out } = run("", ["--expect", "HyderabadLinks_QA", "--", ...commandThatRuns(marker)]);

  assert.match(out, /db target: (local|REFUSED|NOT FOUND)/, "the guard reached no verdict");
  if (code === 0) {
    assert.match(out, /db target: local/);
    assert.equal(existsSync(marker), true);
  } else {
    assert.equal(existsSync(marker), false);
  }
});

// ------------------------------------------------------------------ and must run when it is safe
test("a local QA target runs the command, with its arguments intact", () => {
  const marker = join(scratch, "safe.txt");
  const { code, out } = run(SAFE, [
    "--expect",
    "HyderabadLinks_QA",
    "--",
    ...commandThatRuns(marker),
    "db-reset",
    "--db-target-checked",
  ]);

  assert.equal(code, 0, out);
  assert.equal(existsSync(marker), true, "the command did not run against a safe target");
  // The whole tail after `--` reaches the command unchanged, second `--` and flags included.
  assert.equal(readFileSync(marker, "utf8"), "db-reset --db-target-checked");
});

// ------------------------------------------------------------------ exit codes
test("the command's exit code is passed through, not swallowed", () => {
  for (const expected of [1, 3, 42]) {
    const marker = join(scratch, `code-${expected}.txt`);
    const { code } = run(SAFE, ["--expect", "HyderabadLinks_QA", "--", ...commandThatRuns(marker, expected)]);
    assert.equal(code, expected, `a command exiting ${expected} should make the wrapper exit ${expected}`);
    assert.equal(existsSync(marker), true);
  }
});

test("a command that cannot be started is a failure, not a pass", () => {
  const { code, out } = run(SAFE, ["--expect", "HyderabadLinks_QA", "--", "no-such-command-exists-here"]);
  assert.notEqual(code, 0);
  assert.match(out, /could not be started/);
});

// ------------------------------------------------------------------ its own usage
test("a missing `--` is refused rather than guessed at", () => {
  for (const args of [[], ["--expect", "HyderabadLinks_QA"], ["--expect", "HyderabadLinks_QA", "--"]]) {
    const { code, out } = run(SAFE, args);
    assert.equal(code, 2, `${JSON.stringify(args)} should be a usage error`);
    assert.match(out, /expected `-- <command>`/);
  }
});

test("only the first `--` splits; the command keeps its own", () => {
  const marker = join(scratch, "double-dash.txt");
  const { code } = run(SAFE, [
    "--expect",
    "HyderabadLinks_QA",
    "--",
    ...commandThatRuns(marker),
    "--",
    "migrate",
  ]);
  assert.equal(code, 0);
  assert.equal(readFileSync(marker, "utf8"), "-- migrate", "the command's own `--` was eaten");
});

// ------------------------------------------------------------------ nothing bypasses it
test("every db: script in package.json goes through the wrapper", () => {
  const pkg = JSON.parse(readFileSync(resolve(repoRoot, "package.json"), "utf8"));
  const offenders = [];

  for (const [name, command] of Object.entries(pkg.scripts ?? {})) {
    if (!name.startsWith("db:")) continue;
    if (!command.includes("scripts/with-db-guard.mjs")) offenders.push(name);
  }

  assert.deepEqual(
    offenders,
    [],
    `these db: scripts reach a database without the target guard: ${offenders.join(", ")}`,
  );
});

test("no script smuggles the checked-target flag past the wrapper", () => {
  /* The flag asserts that the guard has run. A script carrying it *without* the wrapper would be
     asserting something untrue, which is worse than having no flag at all. */
  const pkg = JSON.parse(readFileSync(resolve(repoRoot, "package.json"), "utf8"));
  const offenders = Object.entries(pkg.scripts ?? {})
    .filter(([, command]) => command.includes("--db-target-checked") && !command.includes("scripts/with-db-guard.mjs"))
    .map(([name]) => name);

  assert.deepEqual(offenders, [], `these scripts claim a checked target without running the guard: ${offenders.join(", ")}`);
});

test("the verbs the API refuses without the flag are exactly the ones that carry it", () => {
  /* Keeps package.json and Data/LocalOnlyCommands.cs honest about each other. If a verb is added to
     one and not the other, either a command stops working or a protection quietly disappears.

     `reslug` is the fourth. Unlike the other three it is not local-only -- it corrects slugs on the
     QA database, which is not a local server -- so `db:reslug` passes `--expect` without
     `--local-only`. What it shares with them is that it writes, which is what the flag is about. */
  const pkg = JSON.parse(readFileSync(resolve(repoRoot, "package.json"), "utf8"));
  const carryFlag = Object.entries(pkg.scripts ?? {})
    .filter(([name, command]) => name.startsWith("db:") && command.includes("--db-target-checked"))
    .map(([name]) => name)
    .sort();

  assert.deepEqual(carryFlag, ["db:repair", "db:reset", "db:reslug", "db:seed-dev"]);

  const program = readFileSync(resolve(repoRoot, "backend/BusinessDirectory.Api/Program.cs"), "utf8");
  const refused = [...program.matchAll(/LocalOnlyCommands\.Refuse\(args,\s*"([^"]+)"\)/g)].map((m) => m[1]).sort();

  assert.deepEqual(refused, ["db-repair", "db-reset", "reslug", "seed-dev"]);

  /* migrate must stay out of that list: it is the verb the production deployment runs, and a
     local-only check there would refuse a real release. */
  assert.ok(
    !refused.includes("migrate"),
    "migrate must not require the local-target flag; the production migrate job runs it",
  );
});

// ------------------------------------------------------------------ migrate, and the CI route
/*
 * `migrate` has the widest blast radius of any verb here and is the only destructive one with no
 * local-target check inside the API, because the production deployment runs that exact verb. The
 * three tests below hold both halves of that arrangement in place: the npm route is guarded and
 * pinned to a named catalogue, a refusal stops it before any migration process exists, and the
 * deployment workflow keeps using the direct route that the guard is deliberately not in.
 */

test("db:migrate is guarded, and names the catalogue it expects", () => {
  const pkg = JSON.parse(readFileSync(resolve(repoRoot, "package.json"), "utf8"));
  const script = pkg.scripts?.["db:migrate"];

  assert.ok(script, "there is no db:migrate script to guard");
  assert.ok(script.includes(`node ${wrapper}`), "db:migrate must go through the wrapper");
  /* `--expect` is what turns a local server with the wrong database into a refusal. Without it the
     guard accepts any local catalogue, which is a weaker gate than this script is documented to
     have -- and dropping the flag would be an easy, silent way to loosen it. */
  assert.match(script, /--expect\s+\S+/, "db:migrate must name a catalogue, not merely require 'local'");
});

test("an unsafe target stops migrate before the migration process starts", () => {
  /* The first test in this file made this claim of a command in general; this makes it of the verb
     that writes schema. The stand-in records the arguments it was given, so the assertion is not
     "a refusal was printed" but "nothing was ever started". */
  const marker = join(scratch, "migrate-never-ran.txt");
  const { code, out } = run(PRODUCTION, [
    "--expect",
    "HyderabadLinks_QA",
    "--",
    ...commandThatRuns(marker),
    "--",
    "migrate",
  ]);

  assert.equal(code, 1);
  assert.match(out, /REFUSED - production/);
  assert.equal(existsSync(marker), false, "migrate was started against a production target");
});

test("the deploy workflow applies migrations by the direct route, not a guarded npm script", () => {
  /*
   * The legitimate production pathway, checked against the workflow file as a fixture: nothing is
   * run, no database is opened, no secret is read.
   *
   * This test exists because of a real regression. When the guard was put in front of every `db:`
   * script, this workflow still told whoever had to apply a declined migration to run it through
   * npm -- a command that now refuses a production server and cannot be talked out of it.
   * Instructions that dead-end in a refusal teach people to go around the guard instead, so the
   * workflow must not carry them.
   */
  const workflow = readFileSync(resolve(repoRoot, ".github/workflows/main_hyderabad-links-api.yml"), "utf8");

  assert.ok(
    workflow.includes("-- migrate --what-if"),
    "the workflow must still list what it would apply before applying it",
  );
  assert.match(
    workflow,
    /run: dotnet run[^\n]*-- migrate\s*$/m,
    "the apply step must run the migrate verb directly; the guard is deliberately not in this path",
  );

  const viaNpm = workflow
    .split("\n")
    .map((line, index) => [index + 1, line])
    .filter(([, line]) => line.includes("npm run db:"))
    .map(([number]) => number);

  assert.deepEqual(
    viaNpm,
    [],
    `the workflow routes a production database command through a guarded npm script, which the ` +
      `target guard will refuse: line(s) ${viaNpm.join(", ")}`,
  );
});
