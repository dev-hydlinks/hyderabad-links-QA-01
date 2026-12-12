import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The Services section (S0044).
 *
 * Five things an owner can ask us for, none of which is a finished product with a price and a
 * checkout. The failure this file exists to prevent is therefore not a crash: it is a screen that
 * reads as a purchase. So what is asserted is mostly about honesty -- that a service which is not
 * open offers no form, that the words come from the API rather than the page, and that nothing here
 * claims to take money -- alongside the ordinary checks that the thing an owner asked for is
 * actually stored, is theirs, and is answered by somebody allowed to answer it.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const read = (...parts) => readFileSync(join(root, ...parts), "utf8");
/* SQL with its comments gone. Both kinds: a block comment explaining that the owner's delete path
   is a real DELETE FROM dbo.listings is prose, and a negative assertion that reads it fails on the
   explanation rather than on the code -- which is how this helper earned its second line. */
const sqlCode = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^\s*--.*$/gm, "");
/** C# with its comments gone, so a negative assertion reads the code and not its explanation. */
const csCode = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^\s*\/\/.*$/gm, "");

const catalogue = read("backend", "BusinessDirectory.Api", "Services", "OwnerServices.cs");
const ownerApi = read("backend", "BusinessDirectory.Api", "Endpoints", "OwnerServiceEndpoints.cs");
const adminApi = read("backend", "BusinessDirectory.Api", "Endpoints", "AdminServiceEndpoints.cs");
const migration = read("database", "sqlserver", "migrations", "S0044__service_requests.sql");
const seed = read("database", "sqlserver", "seeds", "reference", "R003_roles_permissions.sql");
const permissions = read("backend", "BusinessDirectory.Api", "Auth", "AdminPermissions.cs");
const page = read("apps", "main-website", "src", "app", "account", "services", "page.tsx");
const forms = read("apps", "main-website", "src", "app", "account", "services", "ServiceForms.tsx");
const listingNav = read("apps", "main-website", "src", "components", "account", "ListingNav.tsx");
const accountNav = read("apps", "main-website", "src", "components", "account", "AccountNav.tsx");
/* The screen, not the route: /admin/services and /super-admin/services both render it. */
const staffPage = read(
  "apps", "staff-website", "src", "app", "admin", "services", "ServicesScreen.tsx",
);
const decisionForm = read("apps", "staff-website", "src", "app", "admin", "services", "DecisionForm.tsx");
const nav = read("apps", "staff-website", "src", "components", "minia", "nav.ts");

const SERVICES = [
  "advertisements", "promote", "website_builder", "video_shoot", "video_editing",
];

// ---------------------------------------------------------------- the catalogue
test("all five services are offered, and the database allows exactly those five", () => {
  for (const key of SERVICES) {
    assert.match(catalogue, new RegExp(`new\\("${key}"`), `${key} is missing from the catalogue`);
    assert.match(migration, new RegExp(`'${key}'`), `${key} is not allowed by the CHECK`);
  }
  // A key added to one and not the other is written and unreadable, or offered and refused.
  const allowed = migration.match(/service_key IN \(([^)]*)\)/)?.[1] ?? "";
  assert.equal([...allowed.matchAll(/'([a-z_]+)'/g)].length, SERVICES.length);
});

test("every service says what it is, what we need, and whether it is open", () => {
  // A card with no `Needs` asks somebody to guess what to write, which is how a request arrives
  // with nothing in it and a staff member has to go and ask anyway.
  const entries = [...catalogue.matchAll(/new\("([a-z_]+)",\s*\n\s*"([^"]+)",\s*\n\s*"([^"]+)",/g)];
  assert.equal(entries.length, SERVICES.length);
  for (const [, key, name, summary] of entries) {
    assert.ok(name.length > 0, `${key} has no name`);
    assert.ok(summary.length > 10, `${key} has no summary worth reading`);
  }
  assert.match(catalogue, /string Needs,/);
  assert.match(catalogue, /string Status,/);
});

test("nothing in the catalogue claims to take money", () => {
  /* The one real failure available on this screen is a form that reads as a purchase. These five
     are conversations; the only thing on this site that takes a payment is the plan. */
  assert.ok(!/₹|price|checkout|pay now/i.test(catalogue.replace(/what it would cost/g, "")));
  assert.match(page, /nothing here charges you/);
});

// ---------------------------------------------------------------- asking
test("a service that is not open accepts no request and offers no form", () => {
  assert.match(catalogue, /public static bool AcceptsRequests/);
  assert.match(ownerApi, /if \(!OwnerServices\.AcceptsRequests\(service\)\)/);
  assert.match(ownerApi, /Status409Conflict/);
  // And on the page: no form at all, rather than a form nobody will answer.
  assert.match(page, /service\.openToRequests \?/);
  assert.match(page, /Not open yet\. This is here so you know it is coming\./);
});

test("an unknown service is refused", () => {
  assert.match(ownerApi, /var service = OwnerServices\.Find\(body\?\.ServiceKey\?\.Trim\(\)\);/);
  assert.match(ownerApi, /That is not a service we offer\./);
});

test("the plan is read from the database, not from the request", () => {
  // `is_verified` is the entitlements view's own answer, computed against the clock, so a lapsed
  // listing reads as free here without this endpoint knowing anything about dates.
  assert.match(ownerApi, /COALESCE\(e\.is_verified, 0\)/);
  assert.match(ownerApi, /LEFT JOIN dbo\.listing_entitlements e ON e\.listing_id = li\.id/);
  assert.match(ownerApi, /if \(service\.VerifiedOnly && !verified\)/);
  assert.match(ownerApi, /Status403Forbidden/);
});

test("ownership is a membership row, not a column on the listing", () => {
  // CLAUDE.md: a matching phone number is not proof of ownership.
  assert.match(
    ownerApi,
    /JOIN dbo\.business_members bm ON bm\.business_id = li\.business_id AND bm\.user_id = @user/,
  );
  // Another owner's listing and a listing that does not exist get the same answer, deliberately.
  assert.match(ownerApi, /return Results\.NotFound\(new \{ message = "No such listing\." \}\);/);
});

test("the same thing cannot be asked twice while it is still open", () => {
  assert.match(ownerApi, /AND status IN \('new', 'in_review'\)/);
  assert.match(ownerApi, /You have already asked about this and we have not answered yet\./);
});

test("an owner may withdraw their own request and nothing else", () => {
  assert.match(ownerApi, /SET status = 'withdrawn'/);
  assert.match(ownerApi, /WHERE id = @id AND user_id = @user AND status IN \('new', 'in_review'\)/);
  // Staff cannot withdraw on somebody's behalf: that would be putting words in their mouth.
  assert.match(catalogue, /StaffStatuses = new HashSet<string>\(StringComparer\.Ordinal\)\s*\{\s*\n\s*"new", "in_review", "accepted", "declined",/);
  assert.match(adminApi, /if \(!OwnerServices\.StaffStatuses\.Contains\(status\)\)/);
});

// ---------------------------------------------------------------- answering
test("answering is gated on its own admin-surface permission", () => {
  assert.match(permissions, /public const string ServicesManage = "services\.manage";/);
  assert.match(permissions, /HomepageManage, ServicesManage,\s*\n\s*\];/);
  assert.match(adminApi, /AdminAccess\.Authorize\(admin, AdminPermissions\.ServicesManage\)/);
  // The seed creates it and grants it to the admin role, or nobody could ever answer anything.
  assert.match(seed, /\('services\.manage',  'Handle service requests from business owners'\)/);
  assert.match(seed, /'seo\.manage', 'blog\.manage', 'homepage\.manage', 'services\.manage'/);
});

test("answering a request grants nothing over the listing itself", () => {
  /* Accepting a promotion request is a promise to talk to somebody. Putting a business on the
     homepage is `listings.feature`, super-admin only, and nothing here touches it. */
  const code = csCode(adminApi);
  assert.ok(!/listings\.feature|ListingsFeature/.test(code));
  assert.ok(!/UPDATE dbo\.listings/.test(code));
});

test("a decline has to say why", () => {
  assert.match(adminApi, /if \(status == "declined" && string\.IsNullOrEmpty\(note\)\)/);
  assert.match(adminApi, /Say why, briefly\. The owner is shown this\./);
});

test("the note staff write is known to be read by the owner", () => {
  // One note that is known to be visible beats two where the wrong one can be sent.
  assert.ok(!/internal_note|private_note/.test(sqlCode(migration)));
  // Said above the box rather than below it: a warning under a field people have typed into is a
  // warning nobody saw.
  assert.match(decisionForm, /the owner reads this/i);
  assert.match(staffPage, /Each answer is emailed to the owner/);
});

test("every decision is audited and the owner is told", () => {
  assert.match(adminApi, /"service_request\.decided"/);
  assert.match(adminApi, /NotificationKinds\.ServiceRequestUpdated/);
  // The notification row goes in with the decision; delivery is attempted after the commit, so a
  // failed send can never fail the decision.
  assert.ok(
    adminApi.indexOf("await Notifier.RecordPendingEmailAsync") < adminApi.indexOf("await tx.CommitAsync(ct);"),
    "the notification must be recorded inside the transaction",
  );
  assert.ok(
    adminApi.indexOf("await tx.CommitAsync(ct);") < adminApi.lastIndexOf("notifier.DeliverAsync"),
    "and delivered after it",
  );
});

test("both notification kinds are allowed by the database", () => {
  for (const kind of ["service_requested", "service_request_updated"]) {
    assert.match(migration, new RegExp(`'${kind}'`), `${kind} is not in the widened CHECK`);
  }
  assert.match(migration, /THROW 50444/, "and the eight kinds that came before must survive");
});

test("the migration adds a table and touches no row", () => {
  const code = sqlCode(migration);
  assert.match(code, /CREATE TABLE dbo\.service_requests/);
  assert.ok(!/UPDATE dbo\.|DELETE FROM dbo\./.test(code));
  assert.match(migration, /THROW 50441/, "it must assert the table is empty");
  assert.match(migration, /THROW 50446/, "and that no notification row moved");
});

test("the notification the endpoints write is one the schema accepts", () => {
  /* The defect this exists for was real and the build was perfectly happy with it: the migration
     widened `kind` and left `subject_type` alone, while both endpoints record the subject as
     `service_request`. The notification row goes in inside the same transaction as the request, so
     a refused subject does not lose an email -- it loses the request, and every single one of them.

     Asserted as a pair, because either half alone passes while the feature is broken: whatever
     subject the C# passes to RecordPendingEmailAsync has to be a subject the migration admits. */
  const subjects = new Set(
    [...csCode(ownerApi + adminApi).matchAll(/RecordPendingEmailAsync\([\s\S]*?\);/g)]
      .flatMap((call) => [...call[0].matchAll(/"([a-z_]+)",\s*[A-Za-z0-9_.]+,\s*ct\)/g)])
      .map((m) => m[1]),
  );
  assert.ok(subjects.size > 0, "no subject_type was found in either endpoint's notification call");
  const widened = sqlCode(migration).match(/CHECK \(subject_type IN \(([^)]*)\)\)/);
  assert.ok(widened, "the migration does not widen notifications_subject_type_check at all");
  const allowed = new Set([...widened[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]));
  for (const subject of subjects) {
    assert.ok(allowed.has(subject), `subject_type '${subject}' is written but not allowed`);
  }
  // Widening, never narrowing: the three S0039 left behind must survive.
  for (const kept of ["enquiry", "listing", "user"]) {
    assert.ok(allowed.has(kept), `the new CHECK dropped the '${kept}' subject`);
  }
  assert.match(migration, /THROW 50448/, "and the migration must assert its own widening");
});

test("deleting a listing is still possible once a request points at it", () => {
  /* The owner's Delete button is a real DELETE FROM dbo.listings. A blocking reference turns it
     into a 500 the moment one request exists, which is also what owner_listing_delete asserts for
     every child of the table. SET NULL rather than CASCADE: the record of what somebody asked for
     outlives the listing it was about. */
  assert.match(
    sqlCode(migration),
    /service_requests_listing_fk\s*\n?\s*REFERENCES dbo\.listings \(id\) ON DELETE SET NULL/,
  );
  assert.match(migration, /THROW 50447/);
  // And the owner's list has to survive a row whose listing has gone.
  assert.match(ownerApi, /LEFT JOIN dbo\.listings li ON li\.id = sr\.listing_id/);
});

// ---------------------------------------------------------------- where it lives
test("promote and ads are no longer rows in every listing's navigation", () => {
  assert.ok(!/"Promote"|"Ads"/.test(listingNav));
  assert.match(listingNav, /export type ListingScreen = "edit" \| "subscription";/);
});

test("Services is a sidebar item of its own, with an icon of its own", () => {
  assert.match(accountNav, /href: "\/account\/services"/);
  assert.match(accountNav, /label: "Services"/);
  // Account Settings already wears the cog; two rows with the same drawing is a sidebar nobody
  // can scan.
  const cogs = [...accountNav.matchAll(/M12 3v2\.2/g)].length;
  assert.ok(cogs <= 1, "two sidebar rows are drawn with the same cog");
});

test("staff reach the queue from both surfaces, gated on the permission", () => {
  assert.match(nav, /servicesManage: "services\.manage"/);
  /* One row per menu, each pointing at its own surface. They used to share the /admin href,
     which is how a super admin ended up in the admin panel by opening Service Requests. */
  const rows = [...nav.matchAll(/label: "Service Requests",\s*\n\s*href: "(\/(?:super-)?admin)\/services",/g)];
  assert.deepEqual(
    rows.map((m) => m[1]).sort(),
    ["/admin", "/super-admin"],
    "the row belongs in both menus, each on its own surface",
  );
  assert.match(nav, /permission: PERM\.servicesManage,/);
});

test("the owner's page is driven by the API, not by a list of its own", () => {
  // A page holding its own copy of the five services is a page that can advertise one the backend
  // would refuse.
  for (const key of SERVICES) {
    assert.ok(!page.includes(`"${key}"`), `${key} is written into the page`);
  }
  assert.match(page, /const \{ services, requests \} = result\.data;/);
  assert.match(forms, /service\.verifiedOnly \? listings\.filter/);
});
