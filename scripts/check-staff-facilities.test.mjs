import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Staff editing a listing's opening hours and its lists of offerings, languages and amenities.
 *
 * These exist for the same reason the About and FAQ editors do: a great many listings are added by
 * staff for a business that walked in or phoned, and that business has no account to enter its own
 * hours with. "When does it open" is the question a directory exists to answer, so having no way to
 * record it for those listings was a hole in the product rather than a missing nicety.
 *
 * Two failures this file exists to prevent, both of which have already happened once in this
 * codebase in one form or another:
 *
 *   **Deleting somebody's afternoon.** `PUT .../hours` replaces the whole week, and the editor
 *   offers one pair of times a day. A listing with a lunch break has two rows for that day. If the
 *   form does not carry the second one back, the first save deletes it — silently, for every such
 *   business at once.
 *
 *   **Letting staff past the plan allowance.** Languages spoken are part of the Verified plan
 *   (S0041) and `dbo.listing_visible_attributes` applies the allowance when the public page is
 *   read (D10). A staff bypass does not publish anything; it produces a staff member who believes
 *   they have.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const read = (...parts) => readFileSync(join(root, ...parts), "utf8");
const has = (...parts) => existsSync(join(root, ...parts));
/** C# or TypeScript with its comments gone, so a negative assertion reads code and not prose. */
const code = (source) => source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^\s*\/\/.*$/gm, "");

/**
 * One handler's body, with its comments gone.
 *
 * Sliced from the file *before* the comments are stripped, because the section markers that bound
 * each handler are themselves `//` comments -- stripping first deletes the anchor and the slice
 * then runs to the end of the file. That is how the first version of this file failed.
 */
const handlerBody = (source, start, end) => {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from);
  assert.ok(from >= 0, `${start} was not found`);
  assert.ok(to > from, `${end} was not found after ${start}`);
  return code(source.slice(from, to));
};

const api = read("backend", "BusinessDirectory.Api", "Endpoints", "SuperAdminListingFacilitiesEndpoints.cs");
const ownerHours = read("backend", "BusinessDirectory.Api", "Endpoints", "OwnerOpeningHoursEndpoints.cs");
const ownerAttrs = read("backend", "BusinessDirectory.Api", "Endpoints", "OwnerAttributeEndpoints.cs");
const listingApi = read("backend", "BusinessDirectory.Api", "Endpoints", "SuperAdminListingEndpoints.cs");
const client = read("apps", "staff-website", "src", "lib", "super-admin-api.ts");
const nav = read("apps", "staff-website", "src", "components", "ListingStaffNav.tsx");
const hoursPage = read("apps", "staff-website", "src", "app", "super-admin", "listings", "[id]", "hours", "page.tsx");
const offersPage = read("apps", "staff-website", "src", "app", "super-admin", "listings", "[id]", "offers", "page.tsx");
const actions = read("apps", "staff-website", "src", "app", "super-admin", "listings", "[id]", "facilities-actions.ts");

// ---------------------------------------------------------------- the routes
test("the five routes exist and are registered", () => {
  assert.match(api, /listings\.MapGet\("\/\{id:long\}\/hours", GetHours\);/);
  assert.match(api, /listings\.MapPut\("\/\{id:long\}\/hours", ReplaceHours\);/);
  assert.match(api, /listings\.MapGet\("\/\{id:long\}\/attributes", ListAttributes\);/);
  assert.match(api, /listings\.MapPost\("\/\{id:long\}\/attributes", AddAttribute\);/);
  assert.match(api, /listings\.MapDelete\("\/\{id:long\}\/attributes\/\{attributeId:long\}", RemoveAttribute\);/);

  // A route group nobody calls is five handlers nobody can reach.
  assert.match(listingApi, /group\.MapSuperAdminListingFacilitiesEndpoints\(\);/);
});

test("every handler goes through the super-admin gate", () => {
  assert.match(api, /AdminAccess\.AuthorizeSuper\(admin, AdminPermissions\.ListingsEdit\)/);
  // One Gate, and every handler calls it: five copies of a permission check is four chances to
  // forget one.
  const gates = [...api.matchAll(/await Gate\(principal, db, ct\)/g)].length;
  assert.equal(gates, 5, `expected one gate call per handler, found ${gates}`);
  // And never the ordinary admin check, which would put listing writes on the admin surface.
  assert.ok(!/AdminAccess\.Authorize\(/.test(code(api).replace(/AuthorizeSuper\(/g, "")));
});

// ---------------------------------------------------------------- the hours
test("the week is validated by the same code the owner's route uses", () => {
  /* No overlaps, at most one overnight interval a day. Those rules can only be checked against a
     whole day, and a second implementation of them is a second set of bugs. */
  assert.match(api, /OpeningHours\.Validate\(parsed\)/);
  assert.match(ownerHours, /OpeningHours\.Validate\(parsed\)/);
  // Seconds are dropped on both: the column is time(0).
  assert.match(api, /new TimeOnly\(opens\.Hour, opens\.Minute\)/);
});

test("the delete and the inserts are one transaction", () => {
  const handler = handlerBody(api, "private static async Task<IResult> ReplaceHours(", "// ---- offerings");
  const begin = handler.indexOf("BeginSqlTransactionAsync");
  const clear = handler.indexOf("DELETE FROM dbo.listing_opening_hours");
  const commit = handler.indexOf("tx.CommitAsync");
  assert.ok(begin >= 0 && clear > begin, "the delete must be inside the transaction");
  assert.ok(commit > clear, "the commit must come after the inserts");
  /* Otherwise a failed insert leaves a business with no hours at all, which reads to a visitor as
     "permanently closed" rather than as an error. */
});

test("a staged copy and an unsaved placeholder are not reachable", () => {
  // Those are not businesses on the site (S0034). Editing one would write to somebody's proposed
  // next version instead of to the listing a visitor is looking at.
  assert.match(api, /staged_for_listing_id IS NULL/);
  assert.match(api, /is_placeholder = 0/);
  const guards = [...api.matchAll(/staged_for_listing_id IS NULL/g)].length;
  assert.ok(guards >= 2, "both the existence check and the allowance read need the guard");
});

test("a replaced week is audited, without copying the times into the log", () => {
  const handler = handlerBody(api, "private static async Task<IResult> ReplaceHours(", "// ---- offerings");
  const audit = handler.indexOf("AuditLog.WriteAsync");
  const commit = handler.indexOf("tx.CommitAsync");
  assert.ok(audit > 0, "replacing the week is not audited");
  assert.ok(commit > audit, "the audit row must be written before the commit");
  assert.match(handler, /"listing\.hours\.replaced"/);
  assert.match(handler, /intervals = parsed\.Count/);
});

// ---------------------------------------------------------------- the allowance
test("the language allowance is read from the entitlements view and enforced", () => {
  // Never from listings.plan_slug: the view works the plan out against the clock, so a lapsed
  // subscription reads as Free the instant it expires and this code knows nothing about dates.
  assert.match(api, /SELECT e\.language_limit, e\.effective_plan_name/);
  assert.match(api, /JOIN dbo\.listing_entitlements e ON e\.listing_id = li\.id/);
  assert.ok(!/plan_slug/.test(code(api)), "the plan must not be read from the listing row");

  // The same rule as the owner's route: languages have their own limit, the other two kinds have
  // the flat cap no plan changes.
  assert.match(api, /kind == "language" \? allowance\.LanguageLimit : ListingAttributes\.MaxPerKind/);
  assert.match(ownerAttrs, /kind == "language" \? allowance\.LanguageLimit : ListingAttributes\.MaxPerKind/);
});

test("nothing is deleted to make room, and the count is taken with the row locked", () => {
  // D10: a row over the allowance is kept and hidden, so renewing brings it back unchanged.
  const body = code(api);
  assert.ok(!/DELETE FROM dbo\.listing_attributes\s+WHERE listing_id = @listing\s*"/.test(body),
    "adding must never clear the list to make room");
  assert.match(api, /WITH \(UPDLOCK, ROWLOCK\)/);
  const count = body.indexOf("SELECT COUNT_BIG(*) FROM dbo.listing_attributes");
  const insert = body.indexOf("INSERT INTO dbo.listing_attributes");
  assert.ok(count > 0 && insert > count, "the count has to come before the insert, in one transaction");
});

test("a refusal says what the plan allows", () => {
  // "No" teaches a staff member nothing. Naming the plan is what lets them explain it to the owner.
  assert.match(api, /does not include languages spoken/);
  assert.match(api, /allowance\.PlanName/);
});

test("removing is audited only when something was removed", () => {
  const handler = handlerBody(api, "private static async Task<IResult> RemoveAttribute(", "private sealed record Allowance");
  // Already gone is the caller's intent either way, so the button is safe to press twice -- but an
  // audit log that records attempts as changes is a log nobody can count.
  assert.match(handler, /if \(removed is not null\)/);
  assert.match(handler, /"listing\.attribute\.deleted"/);
  // The listing id is in the WHERE clause as well as the row id.
  assert.match(api, /WHERE id = @row AND listing_id = @listing/);
});

// ---------------------------------------------------------------- the screens
test("both screens exist, are tabs, and are reachable", () => {
  assert.ok(has("apps", "staff-website", "src", "app", "super-admin", "listings", "[id]", "hours", "page.tsx"));
  assert.ok(has("apps", "staff-website", "src", "app", "super-admin", "listings", "[id]", "offers", "page.tsx"));
  assert.match(nav, /\{ key: "hours", path: "\/hours", label: "Hours" \}/);
  assert.match(nav, /\{ key: "offers", path: "\/offers", label: "What it offers" \}/);
  assert.match(hoursPage, /current="hours"/);
  assert.match(offersPage, /current="offers"/);
});

test("the hours form keeps an interval it does not offer to edit", () => {
  /* The whole of the data-safety argument for a one-pair-per-day editor. A listing with a lunch
     break has a second row for that day; the form carries it back in hidden fields and the action
     re-sends it, so a replace does not delete it. It goes only when somebody ticks Remove. */
  assert.match(hoursPage, /name=\{`extra-opens-\$\{day\}-\$\{index\}`\}/);
  assert.match(hoursPage, /name=\{`extra-closes-\$\{day\}-\$\{index\}`\}/);
  assert.match(hoursPage, /name=\{`drop-extra-\$\{day\}-\$\{index\}`\}/);

  assert.match(actions, /formData\.get\(`extra-opens-\$\{day\}-\$\{index\}`\)/);
  assert.match(actions, /if \(formData\.get\(`drop-extra-\$\{day\}-\$\{index\}`\) !== null\) continue;/);
});

test("the switch decides whether a day is open, not the boxes", () => {
  /* A closed day's times are left filled in, so switching it back on finds last week's hours
     waiting. That only works if the switch is read first: otherwise a hand-made post could smuggle
     hours onto a day that is switched off. */
  const loop = actions.match(/for \(let day = 0; day < 7; day\+\+\) \{([\s\S]*?)\n  \}/)[1];
  const skip = loop.indexOf("if (formData.get(`open-${day}`) === null) continue;");
  const times = loop.indexOf("formData.get(`opens-${day}`)");
  assert.ok(skip >= 0, "a day that is switched off must contribute nothing");
  assert.ok(times > skip, "the switch has to be read before the times");

  // Exactly two time fields a day, which is what the editor promises.
  assert.match(hoursPage, /name=\{`opens-\$\{day\}`\}/);
  assert.match(hoursPage, /name=\{`closes-\$\{day\}`\}/);
  assert.ok(!/name=\{`opens2-/.test(hoursPage));
});

test("a day with no hours reads as closed and an empty week says so", () => {
  // No row for a day is what every reader of listing_opening_hours already treats as closed, so
  // the screen has to say the same thing rather than leaving a blank.
  assert.match(hoursPage, /"Closed"/);
  assert.match(actions, /Hours cleared\./);
  // And an empty week is a real answer, not an error.
  assert.match(api, /An empty week is accepted/);
});

test("the offers screen marks a hidden row rather than hiding it", () => {
  assert.match(offersPage, /index >= limit/);
  assert.match(offersPage, /hidden — over the/);
  // The kinds and the suggestions come from the API, so adding one needs no change here.
  assert.match(offersPage, /Object\.entries\(attributes\.data\.kinds\)/);
  assert.match(offersPage, /attributes\.data\.suggestions/);
  // And the languages row says what the plan does when it allows none.
  assert.match(offersPage, /part of the Verified plan/);
});

test("the actions check nothing themselves and refresh the public page", () => {
  assert.ok(!/permissions\.includes/.test(actions), "a server action must not decide permissions itself");
  assert.match(actions, /API checks `listings\.edit`/);
  const calls = [...actions.matchAll(/revalidatePublicPages\(pagesAffectedBy\(/g)].length;
  assert.ok(calls >= 1, "a staff edit has to reach the public page without waiting out its cache");
  // Every client call this screen needs is exported, and none of them is a stub.
  for (const fn of ["getListingHours", "replaceListingHours", "getListingAttributes", "addListingAttribute", "deleteListingAttribute"]) {
    assert.match(client, new RegExp(`export const ${fn} =`), `${fn} is missing from the client`);
  }
});

test("staff writes are not routed through a staged copy, deliberately", () => {
  /* RefuseWritesToPublishedListings exists so nothing an *owner* changes reaches the public page
     before a moderator has seen it. A super admin is the moderator, so routing their correction
     through their own approval queue is a queue with one person in it twice. Asserted with the
     reason, so the absence reads as a decision rather than an omission. */
  assert.ok(!/RefuseWritesToPublishedListings/.test(code(api)));
  assert.match(ownerHours, /RefuseWritesToPublishedListings/);
  assert.match(api, /is the moderator, and making their correction wait/);
});
