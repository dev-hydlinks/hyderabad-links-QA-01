import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Staff data tables stay readable on a phone.
 *
 * <b>What this is guarding.</b> The staff site's tables are wide -- the moderation queue is seven
 * columns, the admin accounts table was 2812px on a 360px screen. The theme's `.table-responsive`
 * scrolls them sideways inside their card, which passes an overflow check and still leaves a
 * reviewer unable to see a listing's status or reach its Review button on a phone. So below 992px
 * each row becomes a card and each cell a labelled line, with the column heading carried on the
 * cell as `data-label` because CSS cannot reach a `<thead>` from a `<td>`.
 *
 * <b>Why it needs a test.</b> That arrangement is only as good as the labels, and a label is easy
 * to lose: adding a column to a table means adding a `<th>` and a `<td>`, and nothing about the
 * desktop view changes if the new cell has no `data-label`. The cell then renders on a phone as a
 * value with no heading -- a bare date or a bare phone number in a list of them -- which is worse
 * than the column it replaced. The failure is invisible on the screen most people develop on.
 *
 * <b>What it does not check.</b> That the labels are the right words. It checks that every cell in
 * a stacked table has one, that the count matches the headings, and that the stylesheet is still
 * wired in. A wrong label is a typo; a missing one is a silently broken screen.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const staffSrc = join(root, "apps/staff-website/src");
const read = (p) => readFileSync(p, "utf8");

/** Every .tsx under the staff site. */
function tsxFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...tsxFiles(full));
    else if (name.endsWith(".tsx")) out.push(full);
  }
  return out;
}

/** Regions between `open` and `close`, non-nested -- enough for this markup. */
function regions(source, open, close) {
  const out = [];
  let i = 0;
  for (;;) {
    const a = source.indexOf(open, i);
    if (a === -1) return out;
    const b = source.indexOf(close, a);
    if (b === -1) return out;
    out.push(source.slice(a, b + close.length));
    i = b + close.length;
  }
}

/** Every `<table>…</table>` in the staff site, with the file it came from. */
function tables() {
  const out = [];
  for (const file of tsxFiles(staffSrc)) {
    const source = read(file);
    if (!source.includes("<table")) continue;
    for (const markup of regions(source, "<table", "</table>")) {
      out.push({ file: relative(root, file), markup });
    }
  }
  return out;
}

const all = tables();

test("the staff site still has the tables this is about", () => {
  assert.ok(all.length >= 20, `expected the staff site's data tables, found ${all.length}`);
});

test("every table with a heading row is stacked for narrow screens", () => {
  for (const { file, markup } of all) {
    if (!markup.includes("<thead")) continue; // a two-column label/value list needs no stacking
    assert.ok(
      /<table\s+className="[^"]*\bhl-stacked\b/.test(markup),
      `${file}: a table with a <thead> is not marked hl-stacked, so on a phone it is a sideways ` +
        `scroller with its last columns off the screen`,
    );
  }
});

test("a table with no heading row is left alone", () => {
  for (const { file, markup } of all) {
    if (markup.includes("<thead")) continue;
    /* These are two-column definition lists -- `<th scope="row">Phone</th><td>…</td>` -- built
       from a `Field`, `Fact` or `Row` component. They are already a label beside its value and
       narrow enough to read on a phone. Stacking one splits every pair across two lines for
       nothing, and because the cells come from a component there is no `<td>` in this file for the
       label check below to catch. Marking one is a mistake that looks like thoroughness. */
    assert.doesNotMatch(
      markup.slice(0, 250),
      /\bhl-stacked\b/,
      `${file}: a table with no <thead> is marked hl-stacked, but it is already a label/value ` +
        `list -- stacking it only splits each pair over two lines`,
    );
  }
});

test("every cell in a stacked table carries the heading it belongs under", () => {
  for (const { file, markup } of all) {
    if (!markup.includes("hl-stacked")) continue;
    for (const body of regions(markup, "<tbody", "</tbody>")) {
      for (const row of regions(body, "<tr", "</tr>")) {
        const cells = row.match(/<td\b[^>]*/g) ?? [];
        for (const cell of cells) {
          // A cell spanning the table -- an empty state -- has no single heading to show.
          if (/\bcolSpan\b/.test(cell)) continue;
          assert.match(
            cell,
            /\bdata-label="/,
            `${file}: a <td> in a stacked table has no data-label, so on a phone it renders as a ` +
              `value with nothing to say what it is:\n    ${cell.slice(0, 90)}`,
          );
        }
      }
    }
  }
});

test("a stacked table labels as many cells as it has columns", () => {
  for (const { file, markup } of all) {
    if (!markup.includes("hl-stacked")) continue;
    const head = regions(markup, "<thead", "</thead>")[0];
    if (!head) continue;
    const columns = (head.match(/<th\b/g) ?? []).length;
    for (const body of regions(markup, "<tbody", "</tbody>")) {
      for (const row of regions(body, "<tr", "</tr>")) {
        const cells = (row.match(/<td\b/g) ?? []).length;
        if (cells === 0) continue; // rows built from a component are checked where they are written
        const rowHeaders = (row.match(/<th\b/g) ?? []).length;
        if ((row.match(/colSpan/g) ?? []).length > 0) continue;
        assert.equal(
          cells + rowHeaders,
          columns,
          `${file}: a row has ${cells + rowHeaders} cells against ${columns} headings, so the ` +
            `data-labels after the mismatch name the wrong columns`,
        );
      }
    }
  }
});

test("the stylesheet that does the stacking is loaded, and still does it", () => {
  const shell = read(join(staffSrc, "components/minia/MiniaShell.tsx"));
  assert.match(
    shell,
    /import "\.\/staff-tables\.css";/,
    "MiniaShell no longer imports staff-tables.css, so every data-label is inert",
  );

  const css = read(join(staffSrc, "components/minia/staff-tables.css"));
  assert.match(
    css,
    /@media \(max-width: 991\.98px\)/,
    "staff-tables.css no longer stacks below the theme's lg breakpoint",
  );
  assert.match(
    css,
    /content: attr\(data-label\)/,
    "staff-tables.css no longer draws the label, so the stacked cells lose their headings",
  );
  /* `minmax(0, 1fr)` and not `1fr`: a grid track's minimum is its content, so a long listing name
     or an unbroken web address makes the value column wider than the card. That is how the first
     version of this left phone numbers and dates running off the edge. */
  assert.match(
    css,
    /grid-template-columns: minmax\([^)]*\) minmax\(0, 1fr\)/,
    "the value column no longer has a zero minimum, so long values will push the row off-screen",
  );
  /* The theme's `.table > :not(caption) > * > *` and Bootstrap's `.text-nowrap` both out-specify a
     bare `.hl-stacked td`, and app.min.css is added by a <link> at runtime so it is parsed last.
     Shortening these selectors makes the rules silently stop applying. */
  assert.match(
    css,
    /\.hl-stacked > tbody > tr > td \{/,
    "the cell rules were shortened, and a shorter selector loses to the theme's own cell padding",
  );
  assert.match(
    css,
    /white-space: normal !important/,
    "without !important the theme's .text-nowrap keeps dates on one line and they overflow",
  );
});
