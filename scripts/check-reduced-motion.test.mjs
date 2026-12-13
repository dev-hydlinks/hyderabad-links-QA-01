import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Both sites honour `prefers-reduced-motion`, and the staff drawer can be dismissed.
 *
 * <b>Why the two sites do it differently, and why that is checked differently.</b> The public site
 * animates four things it owns by name, so its rule is a short list. The staff site is built on
 * Minia's `app.min.css` -- third-party, minified, carrying its own `transition: all .4s` on every
 * sidebar row -- so there is no list to write and it overrides everything instead. A future edit
 * that swapped one approach for the other would look tidy and would quietly stop honouring the
 * preference on one of the two sites.
 *
 * <b>Why `animation-duration` and not `animation: none`.</b> A keyframe that never runs leaves the
 * element at its `from` state, and the staff navigation drawer's `from` is `translateX(-100%)` --
 * off-screen. Setting `animation: none` there would hide the navigation from exactly the people
 * who asked for less motion. A near-zero duration finishes instantly at the final frame instead.
 * That is a real trap rather than a style preference, which is why it is asserted and not trusted.
 */

const here = dirname(fileURLToPath(import.meta.url));
const read = (...p) => readFileSync(join(here, "..", ...p), "utf8");

const publicCss = read("apps/main-website/src/app/globals.css");
const staffCss = read("apps/staff-website/src/app/globals.css");
const shellCss = read("apps/staff-website/src/components/minia/minia-shell.css");
const shell = read("apps/staff-website/src/components/minia/MiniaShell.tsx");
const dialogCss = read("apps/staff-website/src/components/confirm-dialog.css");

/** The body of the `prefers-reduced-motion` block in a stylesheet. */
function reducedMotionBlock(css, where) {
  const match = /@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/.exec(css);
  assert.ok(match, `${where} has no prefers-reduced-motion block`);
  return match[1];
}

test("both sites answer prefers-reduced-motion at all", () => {
  for (const [name, css] of [["public", publicCss], ["staff", staffCss]]) {
    assert.match(
      css,
      /@media \(prefers-reduced-motion: reduce\)/,
      `${name} globals.css ignores the preference`,
    );
  }
});

test("both overrides reach utilities neither stylesheet declares", () => {
  /* The gap this closes. The public site's original rule named the four animations it writes
     itself, which left Tailwind's `animate-pulse` running on twenty-seven loading skeletons --
     measured still reporting `animation-duration: 2s` with the preference set. Tailwind gates
     motion behind `motion-safe:`, not behind the preference, so naming your own keyframes is
     never the whole list. Both sites now override everything. */
  for (const [name, css] of [["public", publicCss], ["staff", staffCss]]) {
    const block = reducedMotionBlock(
      // the public file has three such blocks; the blanket one is last
      name === "public" ? css.slice(css.lastIndexOf("@media (prefers-reduced-motion: reduce)")) : css,
      `the ${name} stylesheet`,
    );
    assert.match(block, /\*,\s*\*::before,\s*\*::after/, `${name} only covers selectors it names`);
    assert.match(block, /animation-duration:\s*0\.01ms\s*!important/, `${name} does not neutralise animations`);
  }
});

test("the marquee stops at its start rather than its end", () => {
  /* The exception to the blanket rule, and it has to come after it. The strip loops by
     translating exactly -50% across two identical copies, so its final frame is half a list to
     the left. Jumping there looks identical -- that is what makes the loop seamless -- but only
     by coincidence, and the layout should not rest on one. */
  const blanket = publicCss.slice(publicCss.lastIndexOf("@media (prefers-reduced-motion: reduce)"));
  assert.match(
    blanket,
    /\.marquee-track \{\s*animation: none !important;/,
    "the marquee must be stopped outright, after the blanket rule that would otherwise run it " +
      "once to its end position",
  );
});

test("the staff override reaches the theme's own transitions", () => {
  /* The point of the blanket selector: the declarations being overridden live in a vendor file.
     A rule naming only this project's classes would leave Minia's own animating. */
  const block = reducedMotionBlock(staffCss, "the staff stylesheet");
  assert.match(block, /\*,\s*\*::before,\s*\*::after/, "the staff override no longer covers every element");
  assert.match(block, /animation-duration:\s*0\.01ms\s*!important/);
  assert.match(block, /transition-duration:\s*0\.01ms\s*!important/);
});

test("the staff override does not use animation: none, which would strand the drawer", () => {
  /* `from { translateX(-100%) }`: with the animation cancelled rather than shortened, the drawer
     stays off-screen and the navigation is unreachable for reduced-motion users. */
  const block = reducedMotionBlock(staffCss, "the staff stylesheet");
  assert.doesNotMatch(
    block,
    /animation:\s*none/,
    "use a near-zero animation-duration, not `animation: none`: the drawer's first keyframe is " +
      "off-screen, so cancelling the animation hides the navigation instead of revealing it",
  );
});

test("the mobile drawer has a way out", () => {
  /* It had none: tapping the page did nothing and Escape did nothing, so the only exit was the
     hamburger it came from. All three are asserted because each closes a different gap --
     pointer, keyboard, and following a link. */
  /* Matched together with `setMenuOpen`, not on the key alone: the topbar's account dropdown in
     this same file has its own Escape handler closing its own state, so a bare search for the key
     passes even with the drawer's handler deleted. Found by mutating it. */
  assert.match(
    shell,
    /event\.key === "Escape"\) setMenuOpen\(false\)/,
    "Escape no longer closes the drawer",
  );
  assert.match(shell, /className="minia-drawer-scrim"/, "the dismissible scrim is gone");
  assert.match(shell, /onClick=\{\(\) => setMenuOpen\(false\)\}/, "the scrim no longer closes the drawer");
  assert.match(shell, /usePathname\(\)/, "the drawer no longer closes when you navigate");
});

test("the scrim sits under the drawer and clear of the topbar", () => {
  /* z-index 1000 is deliberate: `.vertical-menu` is 1001, so the scrim must be under it; and the
     `inset` top must match the drawer's `top: 70px`, or the scrim covers the fixed topbar and the
     hamburger stops working -- which would turn a dismissible drawer into a trap. */
  assert.match(shellCss, /\.minia-drawer-scrim \{[\s\S]*?z-index: 1000;/);
  assert.match(shellCss, /\.minia-drawer-scrim \{[\s\S]*?inset: 70px 0 0 0;/);
  assert.match(
    shellCss,
    /@media \(min-width: 992px\) \{[\s\S]*?\.minia-drawer-scrim \{\s*display: none;/,
    "the scrim must be hidden on wide screens, where the button collapses the rail instead",
  );
});

test("the confirmation dialog animates in", () => {
  assert.match(dialogCss, /\.hl-confirm\[open\] \{\s*animation: hl-confirm-in/);
  assert.match(dialogCss, /\.hl-confirm\[open\]::backdrop \{\s*animation: hl-confirm-backdrop-in/);
});

test("the two sites share one easing and duration for hover and focus", () => {
  /* Same gesture, same feel, whichever site you are on. */
  for (const [name, css] of [["public", publicCss], ["staff", staffCss]]) {
    assert.match(css, /transition-duration: 200ms;/, `${name} lost the shared duration`);
    assert.match(
      css,
      /transition-timing-function: cubic-bezier\(0\.22, 1, 0\.36, 1\);/,
      `${name} lost the shared easing`,
    );
  }
});
