import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * `ConfirmButton` puts its children inside a paragraph, so a child may not be a paragraph.
 *
 * The component renders them as `<p className="hl-confirm__text">{children}</p>`
 * (apps/staff-website/src/components/ConfirmButton.tsx). The subscriptions screen passed a `<p>`
 * into that slot at four places, which is invalid HTML: a paragraph cannot contain a paragraph.
 * The parser does not reject it, it *repairs* it -- the first `<p>` is closed where the second
 * opens, and the two become siblings. So the DOM in the browser was never the tree React had
 * rendered on the server, and hydration threw
 *
 *     Hydration failed because the server rendered HTML didn't match the client
 *
 * on every load of /super-admin/subscriptions, taking the surrounding tree down with it.
 *
 * Nothing caught it. It is valid TypeScript and valid JSX, the typecheck passed, the build passed,
 * and the page rendered -- it only fails in a browser, and only once the screen has data to draw.
 * The first Playwright run could not reach the screen at all, because the mock API had no fixture
 * for its endpoint; it surfaced the moment that fixture existed.
 *
 * The rule: inside a `<ConfirmButton>`, no child may be an element that cannot live in a
 * paragraph. Phrasing content -- `<strong>`, `<em>`, `<code>`, `<a>` -- is fine and is used.
 *
 * Deliberately a line scan rather than a parse: this runs in CI with no dependencies, and the one
 * shape it has to recognise (an element opening a line of its own inside the block) is the shape
 * this codebase writes JSX in.
 */

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..");
const roots = [
  join(repoRoot, "apps", "staff-website", "src"),
  join(repoRoot, "apps", "main-website", "src"),
];

/**
 * Elements that may not appear inside a `<p>`.
 *
 * Flow content, in the HTML specification's terms. The list is the set this codebase might
 * plausibly reach for in a confirmation dialog, not every element in the standard -- a rule nobody
 * can read is a rule that gets deleted.
 */
const NOT_ALLOWED_IN_A_PARAGRAPH = [
  "p",
  "div",
  "ul",
  "ol",
  "li",
  "table",
  "section",
  "article",
  "aside",
  "header",
  "footer",
  "form",
  "blockquote",
  "pre",
  "hr",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
];

const OPENS_A_BLOCK = new RegExp(`^<(${NOT_ALLOWED_IN_A_PARAGRAPH.join("|")})(\\s|>|/>)`);

/**
 * Every element opening a line of its own between `<ConfirmButton` and `</ConfirmButton>` that
 * cannot sit inside a paragraph.
 *
 * The opening tag's own attribute lines (`label="Delete"`, `className={...}`) never start with
 * `<`, so they are passed over without having to know where the tag ends.
 */
export function blocksInsideConfirmButton(source) {
  const found = [];
  let depth = 0;

  source.split("\n").forEach((line, index) => {
    const trimmed = line.trim();

    if (depth > 0) {
      const opened = OPENS_A_BLOCK.exec(trimmed);
      if (opened) found.push({ line: index + 1, element: opened[1], text: trimmed });
    }

    /* Counted rather than toggled: a ConfirmButton inside a ConfirmButton would still be seen.
       The lookahead matches the end of the line too, because this codebase opens a multi-line tag
       with the name alone on it and `[\s>]` would need a character that is not there. */
    depth += (line.match(/<ConfirmButton(?=[\s>]|$)/g) ?? []).length;
    depth -= (line.match(/<\/ConfirmButton>/g) ?? []).length;
    if (depth < 0) depth = 0;
  });

  return found;
}

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (/\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

test("the detector catches the markup this test exists for", () => {
  const original = [
    "        <ConfirmButton",
    '          label="Grant"',
    '          title="Grant this plan without a payment?"',
    "        >",
    "          <p>",
    "            This listing gets the plan&apos;s benefits straight away.",
    "          </p>",
    "        </ConfirmButton>",
  ].join("\n");

  const found = blocksInsideConfirmButton(original);
  assert.equal(found.length, 1, "the rule no longer recognises the markup it was written for");
  assert.equal(found[0].element, "p");
  assert.equal(found[0].line, 5);
});

test("bare text and phrasing elements are not flagged", () => {
  const fixed = [
    "        <ConfirmButton",
    '          label="Grant"',
    "        >",
    "          This listing gets the plan&apos;s benefits straight away. <strong>No payment is",
    "          recorded</strong>, because none was taken.",
    "        </ConfirmButton>",
  ].join("\n");

  assert.deepEqual(blocksInsideConfirmButton(fixed), []);
});

test("a paragraph outside a ConfirmButton is left alone", () => {
  const elsewhere = [
    "      <div>",
    "        <p>An ordinary paragraph on the page.</p>",
    "      </div>",
    "      <ConfirmButton>",
    "        Bare text.",
    "      </ConfirmButton>",
    "      <p>Another one, after it.</p>",
  ].join("\n");

  assert.deepEqual(blocksInsideConfirmButton(elsewhere), []);
});

test("no staff screen puts a block element inside a confirmation dialog", () => {
  const problems = [];
  for (const root of roots) {
    for (const file of walk(root)) {
      const source = readFileSync(file, "utf8");
      if (!source.includes("<ConfirmButton")) continue;
      for (const found of blocksInsideConfirmButton(source)) {
        problems.push(
          `${relative(repoRoot, file)}:${found.line}  <${found.element}> cannot be inside the ` +
            `<p> ConfirmButton wraps its children in  ->  ${found.text}`,
        );
      }
    }
  }

  assert.deepEqual(
    problems,
    [],
    "A ConfirmButton child cannot live inside a paragraph, so the browser will rearrange the " +
      "DOM and hydration will fail:\n" + problems.join("\n"),
  );
});
