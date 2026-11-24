/**
 * Every data table in the staff app must sit inside a responsive wrapper.
 *
 * The staff app is built on the vendored Minia/Bootstrap theme in
 * `apps/staff-website/public/assets/admin/css`, where `.table-responsive` is what gives a table its
 * own horizontal scroll. Without it, a table wider than the viewport pushes the *page* sideways,
 * which is how a dashboard breaks at 320-430px: the whole layout scrolls, sticky elements drift,
 * and the navigation goes with it.
 *
 * Twenty of the twenty-two files with a table already wrapped it. Two did not -- the admin and
 * super-admin listing detail pages, three tables between them -- and nothing would have caught the
 * next one. Hence this test rather than three fixes.
 *
 * Static: it reads .tsx files. No browser, no server.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve, join, relative } from "node:path";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function tsxFilesUnder(dir) {
  const found = [];
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === ".next") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) found.push(...tsxFilesUnder(full));
    else if (entry.endsWith(".tsx")) found.push(full);
  }
  return found;
}

/** The wrapper the theme provides, plus the Tailwind equivalents the public site uses. */
const WRAPPERS = ["table-responsive", "overflow-x-auto", "overflow-auto"];

test("every <table> in the websites is inside a responsive wrapper", () => {
  const offenders = [];

  for (const app of ["main-website", "staff-website"]) {
    const root = resolve(repoRoot, "apps", app, "src");
    for (const file of tsxFilesUnder(root)) {
      const text = readFileSync(file, "utf8");
      if (!text.includes("<table")) continue;

      const tables = text.split("<table").length - 1;
      /* Counting rather than matching pairs: a file with two tables and one wrapper is as broken as
         a file with none, and the count is what makes that visible. */
      const wrappers = WRAPPERS.reduce((total, name) => total + (text.split(name).length - 1), 0);

      if (wrappers < tables) {
        offenders.push(`${relative(repoRoot, file).replace(/\\/g, "/")} (${tables} table(s), ${wrappers} wrapper(s))`);
      }
    }
  }

  assert.deepEqual(
    offenders,
    [],
    "these files render a table with no responsive wrapper, so it will scroll the whole page on a "
      + `phone -- wrap it in <div className="table-responsive">:\n  ${offenders.join("\n  ")}`,
  );
});

test("the wrapper class the staff app relies on is really defined", () => {
  /* `table-responsive` is a class name, not a Tailwind utility, so it only works because the
     vendored Bootstrap defines it. If the theme assets were ever pruned, every table in the staff
     app would silently lose its wrapper and this is the test that would say so. */
  const css = readFileSync(
    resolve(repoRoot, "apps/staff-website/public/assets/admin/css/bootstrap.min.css"),
    "utf8",
  );

  assert.match(css, /\.table-responsive/, "bootstrap.min.css no longer defines .table-responsive");
});
