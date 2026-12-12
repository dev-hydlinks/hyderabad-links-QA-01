import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Opening hours: one switch and two times a day, without deleting anybody's afternoon.
 *
 * <b>What changed.</b> The editor had four time boxes per day -- a pair, then a second pair for a
 * split shift -- and no way to say a day was closed except by leaving all four empty. The owner
 * asked for a switch for each day and exactly two times. Both are now there.
 *
 * <b>The dangerous half.</b> `PUT /me/listings/{id}/opening-hours` replaces the whole week, so
 * whatever the save does not send is deleted. `listing_opening_hours` holds one row per interval
 * (S0019), so a business that closes for lunch has two rows for that day -- and simply removing
 * the second pair of boxes would have deleted the afternoon of every such listing on the first
 * save after the change, with nothing failing and nobody told. (Audited against QA before the
 * change: 2 interval rows, 2 listing-days, none with more than one interval -- so nothing there is
 * at risk today. The guard is for the data that is not in QA.)
 *
 * So any interval beyond the first is shown, carried in hidden fields, and re-sent on save. It goes
 * only when the owner ticks it off, or when they switch the whole day off. That is the rule this
 * file exists to keep.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const read = (...parts) => readFileSync(join(root, ...parts), "utf8");

const hoursDir = ["apps", "main-website", "src", "app", "account", "listings", "[id]", "hours"];
const form = read(...hoursDir, "HoursForm.tsx");

/* The markup with its commentary removed. The form's own documentation names `<input type="time">`
   and the boxes that were taken away, so counting over the raw file would count the explanation. */
const code = (source) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
const formCode = code(form);
const action = read(...hoursDir, "actions.ts");
const migration = read("database", "sqlserver", "migrations", "S0019__opening_hours.sql");

test("each day has a switch", () => {
  assert.match(form, /name=\{`open-\$\{day\}`\}/);
  assert.match(form, /type="checkbox"/);
  assert.match(form, /defaultChecked=\{open\}/);
});

test("each day has exactly two time fields", () => {
  assert.match(form, /name=\{`opens-\$\{day\}`\}/);
  assert.match(form, /name=\{`closes-\$\{day\}`\}/);
  // The second pair is gone.
  assert.ok(!formCode.includes("opens-${day}b"), "The second opening box is back.");
  assert.ok(!formCode.includes("closes-${day}b"), "The second closing box is back.");

  const timeInputs = [...formCode.matchAll(/type="time"/g)].length;
  assert.equal(timeInputs, 2, `Expected two time inputs in the day row, found ${timeInputs}.`);
});

test("times are typed or stepped, and nothing coarser is imposed", () => {
  // A native time input accepts a typed value and steps on the arrow keys. A coarse `step` would
  // make an existing 09:05 invalid, which is why there is none.
  assert.ok(!/step=\{(?!60\})/.test(formCode), "A step coarser than a minute would reject stored times.");
});

test("a closed day stores nothing, decided by the switch and not by the boxes", () => {
  assert.match(action, /if \(formData\.get\(`open-\$\{day\}`\) === null\) continue;/);
  // The switch is consulted before the times are even read.
  const switchAt = action.indexOf("`open-${day}`");
  const timesAt = action.indexOf("`opens-${day}`");
  assert.ok(switchAt !== -1 && timesAt !== -1 && switchAt < timesAt);
});

test("a day switched on must have both times", () => {
  assert.match(action, /if \(opens === "" \|\| closes === ""\)/);
  assert.match(action, /Switch the day off if you are closed/);
});

test("equal times are refused before the constraint does it unreadably", () => {
  assert.match(action, /if \(opens === closes\)/);
  // And the constraint that would otherwise catch it still exists.
  assert.match(migration, /listing_opening_hours_not_empty CHECK \(opens_at <> closes_at\)/);
});

test("a closing time before the opening one is still allowed", () => {
  // 18:00-02:00 is a business open past midnight, which S0019 permits deliberately.
  assert.ok(
    !/closes\s*<\s*opens|closes\s*<=\s*opens/.test(action),
    "Rejecting a closing time earlier than the opening one would break every late-night business.",
  );
});

test("a legacy second interval is shown rather than hidden", () => {
  assert.match(form, /extras\.map\(/);
  assert.match(form, /You also open/);
});

test("a legacy second interval survives a save", () => {
  assert.match(form, /name=\{`extra-opens-\$\{day\}-\$\{index\}`\}/);
  assert.match(form, /name=\{`extra-closes-\$\{day\}-\$\{index\}`\}/);
  assert.match(action, /formData\.get\(`extra-opens-\$\{day\}-\$\{index\}`\)/);
  assert.match(
    action,
    /intervals\.push\(\{\s*dayOfWeek: day,\s*opens: String\(extraOpens\)\.trim\(\),/,
    "Extras must be re-sent, or the save deletes them.",
  );
});

test("a legacy second interval goes only when it is ticked off", () => {
  assert.match(form, /name=\{`drop-extra-\$\{day\}-\$\{index\}`\}/);
  assert.match(action, /if \(formData\.get\(`drop-extra-\$\{day\}-\$\{index\}`\) !== null\) continue;/);
});

test("the table still holds one row per interval, so there is something to preserve", () => {
  // If this ever became one row per day, the extras machinery above is dead code and should go.
  assert.match(migration, /One row per OPEN INTERVAL, not one row per day/);
});

test("saving hours refreshes the editor, not a redirect stub", () => {
  assert.match(action, /revalidateEditor\(listingId\)/);
});
