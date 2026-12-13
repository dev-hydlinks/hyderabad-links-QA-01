import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The staff shell paints correctly on a phone.
 *
 * Two separate mistakes made the staff site look broken on a phone while every width-based check
 * passed, because neither one makes the page any wider than the screen. Both are easy to make
 * again and invisible on a desktop, so both are held here.
 *
 * <b>1. A compat rule out-ranking the theme.</b> `minia-compat.css` exists to undo Tailwind's
 * preflight where it damages the ported theme, and its selectors are scoped with `#layout-wrapper`.
 * One of them set `display: inline-flex` on `.logo-lg` to lay the brand row out as a flex line.
 * With an id and two classes it beat the theme's own `.logo span.logo-lg{display:none}` inside
 * `@media (max-width:992px)` -- one class and one element -- so the wide logo was never hidden on
 * a phone. Both logo variants stacked, the brand box became 138px tall inside a 70px topbar, and
 * it painted over the page title. The fix is not a bigger selector; it is scoping the override to
 * the widths where the theme agrees the element is visible.
 *
 * <b>2. Stylesheets rendered after an `await`.</b> `MiniaStyles` carries the four theme sheets,
 * 136KB over four requests. It used to render inside `AdminChrome`/`SuperAdminChrome`, which are
 * async server components: they fetch the signed-in account first. React flushes the document head
 * long before that resolves, so the links were emitted into the <body>, where a browser no longer
 * treats them as render-blocking. Rendered from the surface layout -- synchronous, so part of the
 * first flush -- they land in <head>, and React then holds the shell back until they have loaded
 * instead of painting it unstyled.
 *
 * Neither is checked by rendering, because neither needs a browser to detect and a rendered check
 * of the second one has to simulate a slow network to see anything at all.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const staff = join(root, "apps/staff-website/src");
const read = (p) => readFileSync(join(staff, p), "utf8");

const compat = read("components/minia/minia-compat.css");
const styles = read("components/minia/MiniaStyles.tsx");
const adminLayout = read("app/admin/layout.tsx");
const superLayout = read("app/super-admin/layout.tsx");
const adminChrome = read("components/AdminChrome.tsx");
const superChrome = read("components/SuperAdminChrome.tsx");

/** Strip comments so prose about a rule is never mistaken for the rule. */
const strip = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");

/** The top-level text of a stylesheet: everything outside any `@media` block. */
function outsideMediaQueries(css) {
  let out = "", depth = 0, i = 0;
  while (i < css.length) {
    if (css.startsWith("@media", i)) {
      const open = css.indexOf("{", i);
      if (open === -1) break;
      depth = 1;
      let j = open + 1;
      for (; j < css.length && depth > 0; j++) {
        if (css[j] === "{") depth++;
        else if (css[j] === "}") depth--;
      }
      i = j;
      continue;
    }
    out += css[i++];
  }
  return out;
}

test("the brand logo override is scoped to the widths where the theme shows it", () => {
  const css = strip(compat);
  assert.match(css, /\.logo-lg\s*\{/, "the brand row rule is gone; this test is checking nothing");

  const top = outsideMediaQueries(css);
  assert.doesNotMatch(
    top,
    /\.logo-lg\s*\{[^}]*display\s*:/,
    "a rule outside any @media sets `display` on .logo-lg. Scoped with #layout-wrapper it outranks " +
      "the theme's `.logo span.logo-lg{display:none}` at every width, so both logo variants show " +
      "on a phone and the brand box grows taller than the 70px topbar it sits in",
  );

  /* It has to be a `min-width`: the theme hides the wide logo with `max-width:992px`, so the
     override belongs above that and nowhere else. */
  const block = /@media \(min-width:\s*99[12](?:\.\d+)?px\)\s*\{([\s\S]*?)\n\}/.exec(css);
  assert.ok(block, "the .logo-lg override is not inside a min-width media query above the theme's 992px");
  assert.match(block[1], /\.logo-lg\s*\{[^}]*display:\s*inline-flex/, "the brand row is no longer a flex line on a desktop");
});

test("no compat rule hides or shows a logo variant at every width", () => {
  const top = outsideMediaQueries(strip(compat));
  for (const name of ["logo-sm", "logo-lg"]) {
    assert.doesNotMatch(
      top,
      new RegExp(`\\.${name}\\s*\\{[^}]*display\\s*:`),
      `a rule outside any @media sets \`display\` on .${name}. Which logo variant is visible is the ` +
        `theme's decision and it changes at 992px; overriding it unconditionally breaks one of the two`,
    );
  }
});

test("the theme stylesheets are rendered from the surface layouts, not from the chrome", () => {
  for (const [name, source] of [["app/admin/layout.tsx", adminLayout], ["app/super-admin/layout.tsx", superLayout]]) {
    assert.match(source, /import \{ MiniaStyles \}/, `${name} no longer imports MiniaStyles`);
    assert.match(source, /<MiniaStyles \/>/, `${name} no longer renders MiniaStyles`);
    assert.doesNotMatch(
      source,
      /export default async function/,
      `${name} has become async. Anything it renders after an \`await\` misses the document head, ` +
        `which is the whole reason the stylesheets were moved here`,
    );
  }
});

test("the chrome does not render the stylesheets, because it awaits the API first", () => {
  for (const [name, source] of [["AdminChrome", adminChrome], ["SuperAdminChrome", superChrome]]) {
    assert.match(source, /export async function/, `${name} is no longer async; this test's premise has changed`);
    assert.doesNotMatch(
      source,
      /<MiniaStyles \/>/,
      `${name} renders MiniaStyles again. It awaits the signed-in account before it renders, so the ` +
        `head is already flushed and the four theme sheets are emitted into the body, where they ` +
        `stop being render-blocking and the shell paints unstyled on a slow connection`,
    );
  }
});

test("MiniaStyles still carries the four theme sheets, in the theme's order", () => {
  const expected = ["bootstrap.min.css", "icons.min.css", "app.min.css", "preloader.min.css"];
  const found = [...styles.matchAll(/"\/assets\/admin\/css\/([a-z.]+\.css)"/g)].map((m) => m[1]);
  assert.deepEqual(found, expected, "the theme stylesheets or their order changed");
  assert.match(styles, /precedence="minia"/, "without a precedence React will not hoist these into <head>");
});
