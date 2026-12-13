import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The site's dot grid stays faint enough to read text over.
 *
 * <b>Why this needs a guard.</b> The background is a `radial-gradient` whose dots darken the page
 * under any text that is not inside a card, and an audit of the rendered pages found secondary
 * copy doing exactly that in fourteen places -- the homepage kicker, and body text on /about,
 * /verified, /listings and /list-your-business. So the contrast that matters for those is against
 * the dot, not against the paper. Nothing enforces that: the dot's alpha and the `muted` token are
 * two numbers in one stylesheet, nowhere near each other, and darkening either is a one-character
 * edit that looks harmless and silently drops body copy below WCAG AA. There is no runtime error
 * and no type to catch it, and it will not show up in a screenshot either -- 3.9:1 and 4.6:1 look
 * identical until somebody with low vision tries to read it.
 *
 * It checks the worst case on purpose: a glyph stem sitting over the exact centre of a dot. That
 * is rare, but WCAG 1.4.3 has no "mostly" clause, and the project has already paid once to fix
 * this colour -- the token's own comment records the audit that found it on 74 elements.
 */

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, "..", "apps/main-website/src/app/globals.css"), "utf8");
const layout = readFileSync(join(here, "..", "apps/main-website/src/app/layout.tsx"), "utf8");
const globalError = readFileSync(join(here, "..", "apps/main-website/src/app/global-error.tsx"), "utf8");

const AA_BODY = 4.5;

/** `--color-muted: #56696f;` -> [86, 105, 111] */
function token(name) {
  const match = new RegExp(`--color-${name}:\\s*#([0-9a-fA-F]{6})\\s*;`).exec(css);
  assert.ok(match, `could not read --color-${name} from globals.css`);
  const hex = match[1];
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
}

/** The alpha the dot is mixed at, out of the utility that paints it. */
function dotAlpha() {
  const utility = /@utility bg-dot-grid \{([\s\S]*?)\n\}/.exec(css);
  assert.ok(utility, "could not find the bg-dot-grid utility in globals.css");
  const mix = /color-mix\(\s*in srgb,\s*var\(--color-ink\)\s*(\d+(?:\.\d+)?)%/.exec(utility[1]);
  assert.ok(mix, "the dot is no longer a color-mix of --color-ink; update this check to match");
  return Number(mix[1]) / 100;
}

const channel = (c) => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const paper = token("paper");
const ink = token("ink");
const alpha = dotAlpha();
/** The darkest point of the background: a dot's centre, composited over the paper. */
const dot = paper.map((p, i) => Math.round(p + (ink[i] - p) * alpha));

test("the stylesheet still reads the way this check assumes", () => {
  /* Every assertion below is arithmetic on these three. If a rename made one of them silently
     wrong, the contrast numbers would be fiction. */
  assert.deepEqual(paper, [254, 254, 254], "the paper colour moved; re-derive the figures below");
  assert.ok(alpha > 0 && alpha < 1, `read a dot alpha of ${alpha}`);
  assert.ok(dot.every((c) => c < 254), "the dot is not darker than the paper, so nothing is drawn");
});

test("text that sits on the pattern keeps WCAG AA over a dot", () => {
  /* Named individually, because these are the colours the page audit actually found outside a
     card. `muted` is the tight one: it is secondary copy, it is the lightest text on the site, and
     it is what the kicker and the body paragraphs use. */
  const onPattern = [
    ["muted (secondary copy)", "muted"],
    ["ink (body copy)", "ink"],
    ["brand-700 (links)", "brand-700"],
    ["brand-800 (headings)", "brand-800"],
  ];

  const failures = [];
  for (const [label, name] of onPattern) {
    const ratio = contrast(token(name), dot);
    if (ratio < AA_BODY) {
      failures.push(`${label} reads ${ratio.toFixed(2)}:1 over a dot, below AA ${AA_BODY}:1`);
    }
  }

  assert.deepEqual(
    failures,
    [],
    "the dot grid has been darkened past what the text on it can take, or a text colour has been " +
      "lightened:\n  " +
      failures.join("\n  ") +
      "\nEither fade the dots (lower the color-mix percentage in bg-dot-grid) or darken the text " +
      "token, holding its hue and saturation as the token's comment describes.",
  );
});

test("the grid is actually applied, and to every document", () => {
  /* Including global-error.tsx, which replaces the whole document and so carries its own <body>.
     It was left on bg-white once already. */
  assert.match(layout, /<body className="[^"]*\bbg-dot-grid\b/);
  assert.match(globalError, /<body className="[^"]*\bbg-dot-grid\b/);
  assert.doesNotMatch(layout, /<body className="[^"]*\bbg-white\b/);
  assert.doesNotMatch(globalError, /<body className="[^"]*\bbg-white\b/);
});

test("the grid is dropped where it would be in the way", () => {
  /* Printing it spends ink on 23px dots; forced-colours mode is somebody asking for their own
     palette. Both are unlayered so the utility cannot win over them. */
  assert.match(css, /@media print \{\s*\.bg-dot-grid \{\s*background-image: none;/);
  assert.match(css, /@media \(forced-colors: active\) \{\s*\.bg-dot-grid \{\s*background-image: none;/);
});
