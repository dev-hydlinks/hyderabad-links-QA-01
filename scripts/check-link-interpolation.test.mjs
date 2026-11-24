import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * A URL written as a template literal with nothing to interpolate is a link that lost its `${...}`.
 *
 * This is the fingerprint of a real bug, found by the first Playwright run on 2026-11-24. The
 * homepage built its category chips like this:
 *
 *     href: category.parentSlug ? `//` : `/`
 *
 * It had been `` `/${category.parentSlug}/${category.slug}` `` and `` `/${category.slug}` ``. With
 * the interpolations gone, every staff-curated chip under the search box pointed at `//` — which a
 * browser reads as a protocol-relative URL and follows off the site — or at `/`. The same addresses
 * were the React `key` for those elements, so they were duplicate keys at the same time.
 *
 * Nothing could catch it. It is valid TypeScript, the strings are strings, the build passed, the
 * typecheck passed, and no API test touches a page's markup. It is exactly the class of fault this
 * directory exists to check (see check-seo-coverage.test.mjs for the same reasoning), so it is
 * checked from the source.
 *
 * The rule: a URL-ish property whose value is a **backtick** string containing no `${` is wrong.
 * Nobody reaches for a template literal to write a constant — `"/"` is shorter and clearer — so a
 * backtick with nothing in it means something was removed. Ordinary quoted constants such as
 * `href="/"` on the logo are untouched by this, which is why the rule looks only at backticks.
 */

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..");
const roots = [
  join(repoRoot, "apps", "main-website", "src"),
  join(repoRoot, "apps", "staff-website", "src"),
];

/** The properties that carry an address a browser will follow. */
const URL_PROPERTIES = ["href", "action", "url", "to", "src", "destination", "pathname"];

/**
 * Template literals that look like a path and have nothing interpolated into them.
 *
 * Two nets, because the broken line was `href: x ? \`//\` : \`/\`` — the literal is not next to the
 * property name, it is inside a ternary, so a pattern anchored to `href:` misses it:
 *
 *   1. On a line that assigns a URL-ish property, any backtick literal that is empty or starts
 *      with `/`. That is the shape of a lost interpolation wherever it sits in the expression.
 *   2. Anywhere at all, a backtick literal that is exactly `/` or `//`. Neither is ever worth a
 *      template literal, so one surviving a reformat onto its own line is still caught.
 *
 * Deliberately a regular expression over the source rather than a parse: this has to run in CI with
 * no dependencies.
 */
const TEMPLATE_LITERAL = /`([^`]*)`/g;
const URL_PROPERTY = new RegExp(String.raw`\b(${URL_PROPERTIES.join("|")})\s*[:=]`);

/**
 * Blanks out block comments, keeping the line numbering.
 *
 * Needed because comments explain these mistakes without making them: the fixed homepage now
 * carries a comment quoting the broken `//`, and the first version of this check reported its own
 * explanation as a bug. A line-by-line "does it start with a star" test cannot see a block comment
 * whose continuation lines are plain prose, so blocks are cleaned from the whole source first.
 *
 * Line comments are left alone and skipped below instead. Cutting at `//` looked obvious and was
 * wrong: in `href: x ? \`//\` : \`/\`` the `//` is the thing being looked for, and cutting there
 * deleted it.
 */
function withoutBlockComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, " "));
}

function emptyTemplateUrls(source) {
  const found = [];
  withoutBlockComments(source).split("\n").forEach((line, index) => {
    const trimmed = line.trim();
    // A line comment, or a line of one: prose about a mistake, not the mistake.
    if (trimmed.startsWith("//") || trimmed.startsWith("*")) return;

    const property = URL_PROPERTY.exec(line)?.[1];
    for (const match of line.matchAll(TEMPLATE_LITERAL)) {
      const value = match[1];
      if (value.includes("${")) continue; // something is interpolated: this is a real address
      const alwaysWrong = value === "/" || value === "//";
      const pathLike = value === "" || value.startsWith("/");
      if (!alwaysWrong && !(property && pathLike)) continue;
      found.push({ line: index + 1, property: property ?? "(a template literal)", value, text: trimmed });
    }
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

test("the detector catches the line this test exists for", () => {
  const original = "        href: category.parentSlug ? `//` : `/`,";
  const found = emptyTemplateUrls(original);

  /* Both halves of the ternary are wrong, and both are reported. */
  assert.equal(found.length, 2, "the rule no longer recognises the bug it was written for");
  assert.deepEqual(
    found.map((entry) => entry.value),
    ["//", "/"],
  );
  assert.equal(found[0].property, "href");
});

test("a quoted constant URL is not flagged", () => {
  assert.deepEqual(emptyTemplateUrls('<a href="/">Home</a>'), []);
  assert.deepEqual(emptyTemplateUrls('<Link href="/search?q=cafe">'), []);
});

test("an interpolated URL is not flagged", () => {
  assert.deepEqual(emptyTemplateUrls("href={`/${parent.slug}/${child.slug}`}"), []);
  assert.deepEqual(emptyTemplateUrls("href: `/areas/${area.slug}`,"), []);
});

test("no website builds a URL from a template literal with nothing in it", () => {
  const problems = [];
  for (const root of roots) {
    for (const file of walk(root)) {
      const source = readFileSync(file, "utf8");
      for (const found of emptyTemplateUrls(source)) {
        problems.push(
          `${relative(repoRoot, file)}:${found.line}  ${found.property} is \`${found.value}\`` +
            `  ->  ${found.text}`,
        );
      }
    }
  }

  assert.deepEqual(
    problems,
    [],
    "These URLs are template literals with no interpolation, which means the `${...}` was lost:\n" +
      problems.join("\n"),
  );
});

test("the homepage's category chips are addressed by the one helper that knows where a category lives", () => {
  /* Not a style rule. The homepage had its own copy of this expression, and the copy is what
     broke; `categoryPath` in lib/categories.ts is the single definition, used by the chips, the
     search box and the category cards. A second copy appearing here is the bug coming back. */
  const homepage = readFileSync(join(repoRoot, "apps", "main-website", "src", "app", "page.tsx"), "utf8");

  assert.match(
    homepage,
    /href: categoryPath\(/,
    "the homepage no longer builds its category chip addresses with categoryPath()",
  );
});
