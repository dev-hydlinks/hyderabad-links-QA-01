import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Each dashboard shell renders the `<main>` landmark, and no page inside one renders a second.
 *
 * Both shells put the navigation in an `<aside>`, so without a `<main>` beside it there is no
 * landmark for a screen reader to skip to — the content is just the rest of the document. /my was
 * given one and /account was not, which left the owner dashboard split two ways: nine pages under
 * /account/listings carried a `<main>` of their own, and the eight routes outside that subtree had
 * none at all. Putting it in the shell covers every route once; the nine kept their widths and
 * became plain wrappers, because a `main` and a `div` lay out identically and the classes on them
 * are what centres those pages.
 *
 * Nesting is the failure this is really aimed at. Two `<main>` elements on a page is invalid HTML
 * and leaves assistive technology picking one, and it is the natural mistake for the next page
 * added here: copy a sibling, keep its wrapper, and the shell silently supplies a second landmark
 * around it. The count is checked in the source rather than the DOM, which is what a browser would
 * do and what no test here can.
 */

const here = dirname(fileURLToPath(import.meta.url));
const appDir = join(here, "..", "apps", "main-website", "src", "app");

/** The two authenticated shells, each of which must own exactly one landmark. */
const SHELLS = ["account", "my"];

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (/\.tsx$/.test(entry)) out.push(full);
  }
  return out;
}

/** Prose explains the arrangement at length and names the tag; assertions must not read it. */
function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, "");
}

const opens = (source) => (stripComments(source).match(/<main[\s>]/g) ?? []).length;
const closes = (source) => (stripComments(source).match(/<\/main>/g) ?? []).length;

for (const shell of SHELLS) {
  test(`/${shell}'s shell renders exactly one <main>`, () => {
    const source = readFileSync(join(appDir, shell, "layout.tsx"), "utf8");
    assert.equal(
      opens(source),
      1,
      `${shell}/layout.tsx must render exactly one <main>: it is the landmark for every route inside`,
    );
    assert.equal(closes(source), 1, `${shell}/layout.tsx must close its <main> exactly once`);
  });

  test(`no page inside /${shell} renders a second <main>`, () => {
    const offenders = walk(join(appDir, shell))
      .filter((file) => !/[\\/]layout\.tsx$/.test(file))
      .filter((file) => opens(readFileSync(file, "utf8")) > 0)
      .map((file) => relative(appDir, file));

    assert.deepEqual(
      offenders,
      [],
      `these sit inside ${shell}/layout.tsx, which already provides <main>, so each would nest a ` +
        `second landmark. Use a <div> and keep the classes:\n  ${offenders.join("\n  ")}`,
    );
  });
}

test("the root layout provides no <main>, so each route owns its own", () => {
  // If this ever changes, every route in the app has two and both tests above become meaningless.
  const source = readFileSync(join(appDir, "layout.tsx"), "utf8");
  assert.equal(
    opens(source),
    0,
    "the root layout must not render <main>: the shells and the public pages each render their own",
  );
});
