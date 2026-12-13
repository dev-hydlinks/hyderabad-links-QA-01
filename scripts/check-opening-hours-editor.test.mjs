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
 *
 * <b>Two later changes, both the owner's.</b> "Open always" is a switch above the week that saves
 * 00:00-23:59 on all seven days (`lib/always-open`), read before anything else in the action so
 * the per-day fields cannot contradict it. And `<input type="time">` was replaced by
 * `TimeSpinner`, which gives hour, minute and am/pm their own arrows and still posts "HH:mm"
 * under the same two field names -- so every rule below about what is sent is unchanged, and the
 * tests that cared about the markup now check the component instead.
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
const spinner = read("apps", "main-website", "src", "components", "account", "TimeSpinner.tsx");
const alwaysOpen = read("apps", "main-website", "src", "lib", "always-open.ts");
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

  // Two spinners a day, and nothing else that could post a time.
  const spinners = [...formCode.matchAll(/<TimeSpinner\b/g)].length;
  assert.equal(spinners, 2, `Expected two time controls in the day row, found ${spinners}.`);
  assert.ok(
    !formCode.includes('type="time"'),
    "The native time input is back alongside the spinner; one of the two will not be posted.",
  );
});

test("the time control posts HH:mm under the name the form gives it", () => {
  /* The whole contract between the spinner and the action: one hidden input, named by the caller,
     holding a 24-hour time. Everything else about the control is presentation. */
  assert.match(spinner, /<input type="hidden" name=\{name\} value=\{format\(time\)\} \/>/);
  assert.match(
    spinner,
    /`\$\{String\(hour\)\.padStart\(2, "0"\)\}:\$\{String\(minute\)\.padStart\(2, "0"\)\}`/,
    "The posted value must stay HH:mm; the API and the database read nothing else.",
  );
});

test("every arrow is a button that cannot submit the week by itself", () => {
  /* These sit inside the hours form. A `<button>` with no type is a submit button, so a press of
     the up arrow would have saved the whole week instead of changing an hour. */
  assert.match(spinner, /type="button"/);
  // Over the markup only: the component's own documentation says the word `<button>` as prose.
  assert.ok(
    !/<button(?![^>]*type=)/.test(code(spinner)),
    "A button inside the hours form with no explicit type defaults to submit.",
  );
  // And it is still reachable and announced: arrows are labelled, the value is a live region.
  assert.match(spinner, /label=\{`\$\{label\}, up`\}/);
  assert.match(spinner, /aria-label=\{label\}/);
  assert.match(spinner, /aria-live="polite"/);
});

test("stepping one column never moves another", () => {
  // 12 wraps to 1 rather than to 1pm, and 55 minutes wraps to 00 rather than into the next hour.
  assert.match(spinner, /\(\(hour12 - 1 \+ by \+ 12\) % 12\) \+ 1/);
  assert.match(spinner, /\(time\.minute \+ by \* 5 \+ 60\) % 60/);
});

test("Open always saves the whole week and is decided on the server", () => {
  // The switch itself.
  assert.match(form, /name="always"/);
  assert.match(form, /Open always/);

  /* Read before the seven days, so a post that carries both the switch and a contradicting day
     cannot get the days. This is the ordering the test is really about. */
  const alwaysAt = action.indexOf('formData.get("always")');
  const dayAt = action.indexOf("`open-${day}`");
  assert.ok(alwaysAt !== -1, "The save does not read the Open always switch.");
  assert.ok(alwaysAt < dayAt, "Open always must be decided before the per-day fields are read.");
  assert.match(action, /saveOpeningHours\(listingId, alwaysOpenWeek\(\)\)/);

  // And what "always" means is stated once, where the form, the action and the panel all read it.
  assert.match(alwaysOpen, /export const ALWAYS_OPENS = "00:00";/);
  assert.match(alwaysOpen, /export const ALWAYS_CLOSES = "23:59";/);
  assert.ok(
    !/00:00["`]\s*\)?\s*$/m.test(alwaysOpen.split("ALWAYS_CLOSES")[1] ?? ""),
    "00:00 to 00:00 would be refused by listing_opening_hours_not_empty.",
  );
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
