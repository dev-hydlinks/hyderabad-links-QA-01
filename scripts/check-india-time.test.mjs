// Every timestamp a person reads is in India Standard Time, whatever zone the server runs in.
//
// The bug these tests exist for, found on 2026-12-13: the admin moderation queue showed a listing
// submitted at 11:20 pm IST as "05:45 pm". The data was never wrong -- the columns are
// `datetimeoffset`, the API returns `DateTimeOffset`, and the JSON carries the offset. The last
// step was wrong: `toLocaleString("en-IN", {...})` with no `timeZone` formats in the *runtime's*
// zone, and these pages render on a Vercel server, which runs UTC. Eleven call sites across both
// websites had it. Only /login/deletion-pending and /login/deletion-requested got it right.
//
// Two of the tests below run a child process with TZ=UTC on purpose. Running them in-process would
// prove nothing on a laptop already set to IST: the broken code and the fixed code agree there.
// Reproducing the server's zone is the only way this test can fail for the original bug.

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const datesPackage = path.join(root, "packages", "dates");

/** Every .ts/.tsx/.mts file under a directory. */
function sourceFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === "node_modules" || entry === ".next") continue;
      out.push(...sourceFiles(full));
    } else if (/\.(ts|tsx|mts)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

const appSources = [
  ...sourceFiles(path.join(root, "apps", "main-website", "src")),
  ...sourceFiles(path.join(root, "apps", "staff-website", "src")),
];

/** The option names that make a call a *date* format rather than a number one. */
const DATE_OPTIONS =
  /\b(day|month|year|weekday|hour|minute|second|dateStyle|timeStyle|hour12|era)\s*:/;

/**
 * The argument list of each call to `name(` in `text`, found by balancing brackets rather than by
 * regex, so a nested option object does not end the match early.
 */
function callArguments(text, name) {
  const calls = [];
  let from = 0;
  for (;;) {
    const at = text.indexOf(name + "(", from);
    if (at === -1) return calls;
    let depth = 0;
    let i = at + name.length;
    for (; i < text.length; i += 1) {
      const c = text[i];
      if (c === "(" || c === "{" || c === "[") depth += 1;
      else if (c === ")" || c === "}" || c === "]") {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    calls.push({ index: at, text: text.slice(at, i + 1) });
    from = i + 1;
  }
}

function lineOf(text, index) {
  return text.slice(0, index).split("\n").length;
}

test("no app code formats a date or time without naming a time zone", () => {
  const offenders = [];
  for (const file of appSources) {
    const text = readFileSync(file, "utf8");
    const rel = path.relative(root, file);

    // These two are date-only APIs, so any use of them is a date format by definition.
    for (const name of ["toLocaleDateString", "toLocaleTimeString"]) {
      for (const call of callArguments(text, name)) {
        if (!/\btimeZone\s*:/.test(call.text)) {
          offenders.push(`${rel}:${lineOf(text, call.index)} ${name} with no timeZone`);
        }
      }
    }

    // These two format numbers as well as dates, so only flag them when the options say "date".
    for (const name of ["toLocaleString", "Intl.DateTimeFormat"]) {
      for (const call of callArguments(text, name)) {
        if (DATE_OPTIONS.test(call.text) && !/\btimeZone\s*:/.test(call.text)) {
          offenders.push(`${rel}:${lineOf(text, call.index)} ${name} with no timeZone`);
        }
      }
    }
  }
  assert.deepEqual(
    offenders,
    [],
    "format these through @hl/dates instead, so they read in IST:\n" + offenders.join("\n"),
  );
});

test("@hl/dates pins Asia/Kolkata on every formatter it builds", () => {
  const source = readFileSync(path.join(datesPackage, "index.js"), "utf8");
  const formatters = callArguments(source, "new Intl.DateTimeFormat");
  assert.ok(formatters.length >= 4, "expected a formatter for each shape of date the sites show");
  for (const formatter of formatters) {
    assert.match(
      formatter.text,
      /timeZone:\s*ZONE/,
      `a formatter at line ${lineOf(source, formatter.index)} does not use the shared zone`,
    );
  }
  assert.match(source, /const ZONE = "Asia\/Kolkata"/);
});

test("both websites depend on @hl/dates", () => {
  for (const app of ["main-website", "staff-website"]) {
    const manifest = JSON.parse(
      readFileSync(path.join(root, "apps", app, "package.json"), "utf8"),
    );
    assert.ok(
      manifest.dependencies?.["@hl/dates"],
      `${app} imports @hl/dates but does not declare it`,
    );
  }
});

/** Runs an expression in a child process pretending to be the UTC server Vercel gives us. */
function onAUtcServer(expression) {
  return execFileSync(
    process.execPath,
    ["--input-type=module", "-e", expression],
    { env: { ...process.env, TZ: "UTC" }, encoding: "utf8" },
  ).trim();
}

test("on a UTC server, the reported timestamp reads as the clock in Hyderabad", () => {
  // The exact row from the bug report: submitted 2026-12-13 17:45 UTC, which is 11:15 pm IST.
  // Before the fix this printed "13 Dec 2026, 05:45 pm".
  const printed = onAUtcServer(`
    import { formatDateTime } from ${JSON.stringify(datesPackage + "/index.js")};
    console.log(formatDateTime("2026-12-13T17:45:00+00:00"));
  `);
  assert.equal(printed, "13 Dec 2026, 11:15 pm");
});

test("on a UTC server, a late-evening timestamp still shows the Indian date", () => {
  // 7:30 pm UTC is 1 am the next day in India. A date-only format with no zone shows the 13th,
  // which is the same bug wearing a different face: the whole day is wrong, not just the hour.
  const printed = onAUtcServer(`
    import { formatDate, formatShortDate } from ${JSON.stringify(datesPackage + "/index.js")};
    console.log(formatDate("2026-12-13T19:30:00+00:00"));
    console.log(formatShortDate("2026-12-13T19:30:00+00:00"));
  `);
  assert.equal(printed, "14 December 2026\n14 Dec 2026");
});

test("a missing or unusable timestamp shows a dash, not 'Invalid Date'", () => {
  const printed = onAUtcServer(`
    import { formatDate, formatDateTime, formatTime } from ${JSON.stringify(datesPackage + "/index.js")};
    console.log([formatDate(null), formatDateTime(undefined), formatTime(""), formatDate("nonsense")].join("|"));
  `);
  assert.equal(printed, "—|—|—|—");
});
