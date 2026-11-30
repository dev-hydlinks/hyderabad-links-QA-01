/**
 * Runs a command only if `scripts/check-db-target.mjs` says the database target is safe.
 *
 * **Why a wrapper and not a line in each npm script.** `"db:reset": "npm run qa:preflight && ..."`
 * works until somebody writes `&` instead of `&&`, or adds a new `db:` script and forgets, or runs
 * it on a shell where `&&` means something else. More to the point, `cmd.exe` and POSIX shells
 * disagree about quoting and exit codes, and this project is developed on Windows and built on
 * Linux. One wrapper keeps the rule in a single place, written once, with the guard itself as the
 * only source of truth about what "safe" means.
 *
 *   node scripts/with-db-guard.mjs --expect hyderab3_qa2_hl_db -- dotnet run --project x -- db-reset
 *
 * Everything before the first `--` is for the guard; everything after it is the command to run.
 * A second `--` is left alone, because `dotnet run` needs one of its own.
 *
 * **What it guarantees.** The guard runs first, as a separate process, and its exit code decides.
 * Nothing is spawned unless that code is 0, so a refusal means the database was never opened. The
 * command's own exit code is then passed straight through, and a command killed by a signal is
 * reported as a failure rather than as success.
 *
 * It never reads or prints the connection string: only the guard does that, and the guard is
 * written to report a verdict without it.
 */

import { spawnSync } from "node:child_process";

const argv = process.argv.slice(2);
const split = argv.indexOf("--");

if (split === -1 || split === argv.length - 1) {
  console.error("with-db-guard: expected `-- <command>` after the guard's own options.");
  console.error("  example: node scripts/with-db-guard.mjs --expect hyderab3_qa2_hl_db -- dotnet run ...");
  process.exit(2);
}

const guardArgs = argv.slice(0, split);
const [command, ...commandArgs] = argv.slice(split + 1);

/*
 * The guard is run, not reimplemented. Requirement: there is exactly one definition of "is this
 * target safe", and it lives in check-db-target.mjs. `process.execPath` rather than "node" so the
 * same interpreter runs it, whatever is on PATH.
 */
const guard = spawnSync(process.execPath, ["scripts/check-db-target.mjs", ...guardArgs], {
  stdio: "inherit",
  /* No shell. The arguments reach the child exactly as given, so nothing here can be re-parsed as
     shell syntax -- which also means a catalogue name with a space in it cannot become two
     arguments, and nothing can be injected through one. */
  shell: false,
});

if (guard.error) {
  console.error(`with-db-guard: could not run the database target guard (${guard.error.code ?? guard.error.message}).`);
  console.error("  Refusing to continue: a guard that did not run has not said yes.");
  process.exit(2);
}

if (guard.status !== 0) {
  /* The guard has already printed its verdict. This says what was *not* done as a result, because
     the whole point is that the database was never touched. */
  console.error("");
  console.error(`with-db-guard: refused. "${[command, ...commandArgs].join(" ")}" was not run.`);
  /* A guard killed by a signal has status null; that is a failure, not a pass. */
  process.exit(guard.status === null ? 2 : guard.status);
}

const result = spawnSync(command, commandArgs, { stdio: "inherit", shell: false });

if (result.error) {
  console.error(`with-db-guard: the target was safe, but "${command}" could not be started (${result.error.code ?? result.error.message}).`);
  process.exit(127);
}

/* Signals again: a command that was killed reports status null, and exiting 0 there would turn a
   killed migration into a green build. 128 + signal number is the shell convention. */
if (result.status === null) {
  const signalNumber = { SIGINT: 2, SIGQUIT: 3, SIGKILL: 9, SIGTERM: 15 }[result.signal] ?? 0;
  process.exit(128 + signalNumber);
}

process.exit(result.status);
