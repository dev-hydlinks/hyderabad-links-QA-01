import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The "Good to know" lists: the one-click suggestions add, and the "×" removes.
 *
 * Both halves of that sentence were false, and for two different reasons that produced the *same*
 * message on screen — "Enter something." — which is why it read as one fault.
 *
 * **1. Two fields with one name.** The suggestion buttons were `<button name="label" value="Parking">`
 * inside a form that already held `<input name="label">`. A click submits both entries, the empty
 * box first, and `FormData.get` returns the first. So every "+" sent an empty label and the API
 * refused it, correctly. The buttons carry `name="suggestion"` now and `addAttributeAction` reads
 * that first: a click is a more specific statement of intent than whatever is in the box.
 *
 * **2. A form inside a form.** `RemoveAboutItemButton` renders a `<form>` of its own, and the add
 * `<form>` used to wrap the whole card, chips included. Nested forms are not valid HTML — the
 * parser drops the inner tag — so every "×" submitted the *add* form: empty label, same refusal,
 * nothing removed. The card's border is on a `<div>` now and the `<form>` holds only the controls
 * that add.
 *
 * The second is a class of bug, not one bug: ten components in this app render a `<form>`, and any
 * of them placed inside another form breaks the same silent way, with a build that passes and a
 * typecheck that has nothing to say. So the last test here does not check one screen. It finds every
 * component that renders a form and asserts that none of them is ever used inside one.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const webSrc = join(root, "apps", "main-website", "src");
const read = (...parts) => readFileSync(join(root, ...parts), "utf8");

/** The markup with its commentary removed, so a test never matches an explanation. */
const code = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/[^\n]*$/gm, "");

const aboutDir = ["apps", "main-website", "src", "app", "account", "listings", "[id]", "about"];
const form = read(...aboutDir, "AttributeForm.tsx");
const formCode = code(form);
const actions = read(...aboutDir, "actions.ts");

test("a suggestion button does not share a name with the text box", () => {
  const labelled = [...formCode.matchAll(/name="label"/g)].length;
  assert.equal(
    labelled,
    1,
    `Exactly one field may be called "label" — the text box. Found ${labelled}.`,
  );
  assert.match(formCode, /name="suggestion"/, "The suggestion buttons have lost their own name.");
  assert.match(
    formCode,
    /name="suggestion"\s+value=\{suggestion\}/,
    "A suggestion button must still carry the word it stands for as its value.",
  );
});

test("the action prefers the clicked word over the text box", () => {
  assert.match(
    actions,
    /formData\.get\("suggestion"\)/,
    "addAttributeAction no longer reads the suggestion buttons.",
  );

  /* Order matters, not merely presence: reading `label` first would put the empty box back in
     front of the chosen word and restore the original bug exactly. */
  const add = actions.slice(actions.indexOf("export async function addAttributeAction"));
  const clicked = add.indexOf('formData.get("suggestion")');
  const typed = add.indexOf('formData.get("label")');
  assert.ok(clicked !== -1 && typed !== -1, "Both fields must still be read.");
  assert.ok(
    clicked < typed,
    "The suggestion must be read before the text box, or an empty box wins again.",
  );
});

test("the remove buttons sit outside the add form", () => {
  const remove = formCode.indexOf("<RemoveAboutItemButton");
  const opens = formCode.indexOf("<form");
  assert.ok(remove !== -1, "The chips have lost their remove buttons.");
  assert.ok(opens !== -1, "The add form is gone.");
  assert.ok(
    remove < opens,
    "RemoveAboutItemButton is inside the add form again: a nested form is dropped by the parser.",
  );

  const forms = [...formCode.matchAll(/<form\b/g)].length;
  assert.equal(forms, 1, `This component owns one form, the one that adds. Found ${forms}.`);
});

/** Every .tsx under the website's src, with its path relative to the repository root. */
function everyComponent(dir = webSrc, found = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) everyComponent(path, found);
    else if (entry.name.endsWith(".tsx")) found.push(path);
  }
  return found;
}

test("no component that renders a form is used inside another form", () => {
  const files = everyComponent();

  /* Who renders a form. Read from the source rather than listed here, so a component added later
     is covered without anybody remembering to add it. */
  const renderers = new Set();
  for (const path of files) {
    const source = code(readFileSync(path, "utf8"));
    if (!/<form\b/.test(source)) continue;
    for (const [, name] of source.matchAll(/export function ([A-Z]\w*)/g)) renderers.add(name);
  }

  assert.ok(
    renderers.size >= 8,
    `Expected to find the form-rendering components; found ${renderers.size}. ` +
      "If this dropped, the scan below is checking nothing.",
  );

  /* Walk each file in source order, tracking how deep inside a <form> we are. A form-rendering
     component used at depth 1 or more is the bug: valid HTML has no nested form, and React will
     happily write one that the browser then silently flattens. */
  const used = [...renderers].join("|");
  const tokens = new RegExp(`</form>|<form\\b|<(${used})\\b`, "g");
  const nested = [];

  for (const path of files) {
    const source = code(readFileSync(path, "utf8"));
    let depth = 0;
    for (const match of source.matchAll(tokens)) {
      if (match[0] === "</form>") depth = Math.max(0, depth - 1);
      else if (match[0] === "<form") depth += 1;
      else if (depth > 0) {
        const line = source.slice(0, match.index).split("\n").length;
        nested.push(`${relative(root, path)}:${line} renders <${match[1]}> inside a <form>`);
      }
    }
  }

  assert.deepEqual(
    nested,
    [],
    `A form inside a form is dropped by the HTML parser, and its buttons submit the outer form ` +
      `instead:\n  ${nested.join("\n  ")}`,
  );
});
