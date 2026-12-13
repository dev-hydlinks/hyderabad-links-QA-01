import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The uploaded category icon (S0047).
 *
 * Phase 4 replaced a forty-one-option picker with two things: an automatic default for every
 * category, which `check-category-icons.test.mjs` guards, and this -- an image the super admin
 * uploads from their own computer, into the same R2 bucket the listing photos are in, with a 100 KB
 * ceiling.
 *
 * Three of the assertions here are the ones that matter, because the mistake each catches is
 * invisible on screen:
 *
 *   1. **`media-reconcile` must count a category icon as referenced.** It matches bucket objects
 *      against database rows, and anything unreferenced is an orphan that `--delete-orphans`
 *      removes. Leave the icons out of that query and the tool deletes every one of them and then
 *      recomputes the ledger as if they had never existed.
 *   2. **Every failure path after the bytes are stored must release the reservation and delete the
 *      object.** A missed one is a leak that only shows up as a bucket that is fuller than the
 *      ledger says, weeks later.
 *   3. **The old object's bytes must go back to the ledger.** Replacing one icon ten times
 *      otherwise charges the account for ten objects when only one exists.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const read = (...parts) => readFileSync(join(root, ...parts), "utf8");

const endpoint = read("backend", "BusinessDirectory.Api", "Endpoints", "AdminHomepageEndpoints.cs");
const publicEndpoint = read(
  "backend", "BusinessDirectory.Api", "Endpoints", "PublicHomepageEndpoints.cs",
);
const mediaFile = read("backend", "BusinessDirectory.Api", "Media", "MediaFile.cs");
const budget = read("backend", "BusinessDirectory.Api", "Media", "MediaBudget.cs");
const reconcile = read("backend", "BusinessDirectory.Api", "Media", "MediaReconcile.cs");
const migration = read("database", "sqlserver", "migrations", "S0047__category_icon_image.sql");
const contract = read("backend", "BusinessDirectory.Api", "Data", "SchemaContract.cs");
const actions = read("apps", "staff-website", "src", "app", "admin", "homepage", "actions.ts");
const upload = read("apps", "staff-website", "src", "components", "CategoryIconUpload.tsx");
const adminApi = read("apps", "staff-website", "src", "lib", "admin-api.ts");

/** The body of the upload handler, from its signature to the start of the remove handler. */
function uploadHandler() {
  const start = endpoint.indexOf("private static async Task<IResult> UploadIcon(");
  const end = endpoint.indexOf("private static async Task<IResult> RemoveIcon(");
  assert.ok(start > 0 && end > start, "UploadIcon and RemoveIcon were not both found");
  return endpoint.slice(start, end);
}

// ---------------------------------------------------------------- the limit and the format
test("the upload is validated against the icon's limit, not a photo's", () => {
  /* The whole point of the 100 KB rule. Passing `file.Length` with no override would silently use
     MaxPhotoBytes -- five times looser -- and nothing on screen would say so. */
  assert.match(
    uploadHandler(),
    /MediaFile\.Validate\(\s*inspect, MediaKind\.Logo, file\.Length, MediaFile\.MaxCategoryIconBytes\)/,
  );
});

test("Validate takes a tighter ceiling and uses it", () => {
  assert.match(
    mediaFile,
    /Validate\(\s*Stream stream, MediaKind kind, long declaredLength, long\? limitOverride = null\)/,
  );
  assert.match(mediaFile, /var limit = limitOverride \?\? MaxBytesFor\(kind\);/);
});

test("an icon is held to the same formats as every other image", () => {
  // MediaKind.Logo, so PNG or JPEG, sniffed from the bytes and walked through its container.
  // No separate format list for icons: SVG is a document that can carry script, and it stays out.
  assert.match(uploadHandler(), /MediaKind\.Logo/);
  assert.ok(!uploadHandler().includes("image/svg"), "the icon route must not name SVG");
});

// ---------------------------------------------------------------- who may call it
test("the upload and the removal are gated like the rest of the group", () => {
  for (const handler of ["UploadIcon", "RemoveIcon"]) {
    const body = endpoint.slice(endpoint.indexOf(`Task<IResult> ${handler}(`));
    assert.match(
      body.slice(0, 2000),
      /var \(admin, refused\) = await Gate\(principal, db, ct\);/,
      `${handler} does not go through Gate`,
    );
  }
  // Gate is homepage.manage, which is what already decided who may curate the homepage at all.
  assert.match(endpoint, /AdminAccess\.Authorize\(admin, AdminPermissions\.HomepageManage\)/);
});

test("the upload route carries the per-IP upload limiter", () => {
  assert.match(
    endpoint,
    /popular\.MapPost\("\/\{id:int\}\/icon-image", UploadIcon\)\s*\.RequireRateLimiting\(MediaRateLimitPolicy\.Upload\)/,
  );
});

test("an unconfigured or paused bucket refuses the upload instead of recording a row", () => {
  const body = uploadHandler();
  assert.match(body, /if \(!storage\.IsConfigured\)/);
  assert.match(body, /if \(budget\.UploadsDisabled\)/);
  assert.equal(
    (body.match(/Status503ServiceUnavailable/g) ?? []).length,
    3,
    "expected 503 for: no storage, the kill switch, and the ledger's own disabled outcome",
  );
});

// ---------------------------------------------------------------- the bytes and the ledger
test("nothing is stored before the category is known to exist", () => {
  const body = uploadHandler();
  const exists = body.indexOf("SELECT 1 FROM dbo.categories WHERE id = @id");
  const reserve = body.indexOf("MediaBudget.ReserveAsync");
  const save = body.indexOf("storage.SaveAsync");
  assert.ok(exists > 0, "the existence check is gone");
  assert.ok(exists < reserve && reserve < save, "reserve and store must follow the existence check");
});

test("every failure after the bytes are stored releases the reservation and deletes the object", () => {
  const body = uploadHandler();
  // Storage write failed: release only -- there is nothing in the bucket to delete.
  assert.match(body, /await MediaBudget\.ReleaseAsync\(db, reservation\.Id, "storage write failed"\)/);
  // The three that happen after a successful write, each of which must undo both.
  for (const reason of [
    "category gone at commit",
    "reservation expired before commit",
    "recording the row failed",
  ]) {
    assert.ok(
      body.includes(`AbandonIcon(db, storage, reservation.Id, storageKey, "${reason}")`),
      `the "${reason}" path does not abandon the upload`,
    );
  }
  assert.match(endpoint, /private static async Task AbandonIcon\(/);
  const abandon = endpoint.slice(endpoint.indexOf("private static async Task AbandonIcon("));
  assert.match(abandon.slice(0, 900), /MediaBudget\.ReleaseAsync/);
  assert.match(abandon.slice(0, 900), /storage\.DeleteAsync/);
});

test("the icon it replaced gives its bytes back to the ledger", () => {
  assert.match(endpoint, /private static async Task DiscardIconObject\(/);
  const discard = endpoint.slice(endpoint.indexOf("private static async Task DiscardIconObject("));
  assert.match(discard.slice(0, 1600), /await storage\.DeleteAsync\(storageKey, CancellationToken\.None\)/);
  assert.match(discard.slice(0, 1600), /await MediaBudget\.RecordDeletionAsync\(db, bytes, CancellationToken\.None\)/);
  // Called by both: replacing an icon and removing one both leave an object with no row.
  assert.equal(
    (endpoint.match(/await DiscardIconObject\(/g) ?? []).length,
    2,
    "both the upload and the removal must discard the object they orphan",
  );
});

test("the reservation says what it is in the columns it can", () => {
  /* The ledger's `kind` CHECK allows only the four listing kinds, so an icon is recorded as a logo
     -- and the two columns that *can* say what it really is must do so. `listing_id: null` is the
     half no listing upload can produce. */
  assert.match(budget, /public const string CategoryIconLedgerKind = "logo";/);
  assert.match(
    uploadHandler(),
    /MediaBudget\.CategoryIconLedgerKind,\s*listingId: null, userId: null, ct\)/,
  );
  assert.match(budget, /long\? listingId,/);
  assert.match(budget, /insert\.Parameters\.AddWithValue\("listing", \(object\?\)listingId \?\? DBNull\.Value\);/);
});

test("media-reconcile counts an icon as referenced, so it is never an orphan", () => {
  /* The one that would quietly delete the homepage's icons. `--delete-orphans` removes any object
     no row points at; without the UNION ALL below, that is every category icon in the bucket. */
  assert.match(reconcile, /UNION ALL/);
  assert.match(reconcile, /SELECT icon_storage_key, icon_byte_size FROM dbo\.categories/);
  assert.match(reconcile, /WHERE icon_storage_key IS NOT NULL/);
});

// ---------------------------------------------------------------- the row
test("the old key comes back from the statement that overwrites it", () => {
  /* `dbo.categories` carries the categories_trigrams trigger, so a bare OUTPUT is refused -- and
     reading the old key in a separate statement is a race that loses an object in the bucket. */
  const swap = endpoint.slice(endpoint.indexOf("private static async Task<(bool Found, string? OldKey"));
  assert.match(swap.slice(0, 2000), /OUTPUT DELETED\.icon_storage_key, DELETED\.icon_byte_size INTO @prior/);
  assert.ok(
    !/OUTPUT DELETED\.icon_storage_key[^I]*\n\s*WHERE/.test(swap.slice(0, 2000)),
    "a bare OUTPUT would be refused by the trigger on dbo.categories",
  );
});

test("the database holds the limit and the key's shape as well", () => {
  assert.match(migration, /icon_storage_key nvarchar\(400\) NULL/);
  assert.match(migration, /icon_byte_size int NULL/);
  assert.match(migration, /\(icon_storage_key IS NULL AND icon_byte_size IS NULL\)/);
  assert.match(migration, /icon_byte_size BETWEEN 1 AND 102400/);
  assert.match(migration, /icon_storage_key LIKE 'categories\/%'/);
});

test("a key may not be recorded without the size the ledger needs", () => {
  /* S0047's predicate does not refuse this, and the reason is worth keeping on the record: with
     `icon_byte_size` NULL, `BETWEEN 1 AND 102400` is UNKNOWN rather than false, so the whole
     predicate is `FALSE OR UNKNOWN` = UNKNOWN -- and a CHECK constraint accepts UNKNOWN. S0048
     closes it with `IS NOT NULL`, which is one of the few predicates that cannot be UNKNOWN.

     Found by `database/sqlserver/checks/category_icon_image.sql` running against a real database,
     which is the whole argument for that file. */
  const fix = read("database", "sqlserver", "migrations", "S0048__category_icon_size_required.sql");
  assert.match(fix, /categories_icon_size_required_check/);
  assert.match(fix, /icon_storage_key IS NULL OR icon_byte_size IS NOT NULL/);
  // Forward-only: S0047 stands as it was applied rather than being edited underneath a journal.
  assert.ok(
    !migration.includes("icon_byte_size IS NOT NULL"),
    "S0047 was edited after being applied; add a migration instead",
  );
  /* S0048 was listed in `SchemaContract.ToleratedAbove` while the minimum was 47 -- it adds a
     CHECK and nothing the API reads. The minimum is 49 now (S0049, the contact person), so the
     entry is gone: `SchemaContractTests` refuses one at or below the minimum, and a constraint
     that must be applied is not something a deployment may tolerate the absence of. What this
     test cares about is that the constraint exists and that S0047 was not edited underneath its
     journal, and both are asserted above. */
  assert.ok(
    !/\[48\] = /.test(contract),
    "S0048 is at or below the minimum schema version now; it may not be listed as tolerable",
  );
});

test("the key cannot be influenced by the uploaded filename", () => {
  assert.match(mediaFile, /public static string NewCategoryIconKey\(int categoryId, string contentType\)/);
  const key = mediaFile.slice(mediaFile.indexOf("public static string NewCategoryIconKey("));
  assert.match(key.slice(0, 400), /RandomNumberGenerator\.GetBytes\(16\)/);
  assert.match(key.slice(0, 400), /\$"categories\/\{categoryId\}\/icon\/\{random\}\{ExtensionFor\(contentType\)\}"/);
  assert.ok(!key.slice(0, 400).includes("FileName"), "nothing from the upload may reach the key");
});

test("the build declares that it needs S0047", () => {
  /* Both endpoints select icon_storage_key unconditionally: against S0046 the homepage answers
     500. The declared minimum has since been raised past 47 -- to 49, by S0049's contact-person
     columns -- so what this asserts is "at least 47", which is the claim this file is about.
     Pinning the exact number here made an unrelated migration fail a test about category icons. */
  const [, declared] = /public const int MinimumSchemaVersion = (\d+);/.exec(contract) ?? [];
  assert.ok(declared !== undefined, "SchemaContract does not declare a minimum schema version");
  assert.ok(
    Number(declared) >= 47,
    `the build must require S0047 or later for the uploaded icon; it declares ${declared}`,
  );
});

// ---------------------------------------------------------------- the staff screen
test("the server action validates the file before it leaves the server", () => {
  assert.match(actions, /if \(!\(file instanceof File\) \|\| file\.size === 0\)/);
  assert.match(actions, /file\.size > MAX_CATEGORY_ICON_BYTES/);
  assert.match(actions, /describeFileProblem\(file, "category-icon"\)/);
});

test("the browser checks the size and the signature before the upload is spent", () => {
  assert.match(upload, /describeFileProblem\(file, "category-icon"\)/);
  assert.match(upload, /await sniffError\(file, "category-icon"\)/);
  // And a file it has already refused cannot be submitted.
  assert.match(upload, /disabled=\{problem !== null \|\| chosen === null\}/);
});

test("a FormData body keeps the boundary fetch generated for it", () => {
  /* `Content-Type: application/json` over a multipart body produces a request the API cannot parse
     at all, and every other caller in this file sends a string. */
  assert.match(adminApi, /if \(typeof init\.body === "string"\) headers\.set\("Content-Type", "application\/json"\);/);
  assert.match(adminApi, /export const uploadCategoryIcon = \(id: number, form: FormData\)/);
  assert.match(adminApi, /export const removeCategoryIcon = \(id: number\)/);
});

test("both staff surfaces get the upload, through one screen and one action", () => {
  /* Admin and super admin mount the same PopularCategoriesScreen (Phase 3's rule), so there is
     nothing to keep in step -- and `back` revalidates both mounts, because they are two cache
     entries for one row. */
  assert.match(actions, /for \(const path of bothSurfacePaths\(section\)\) revalidatePath\(path\)/);
  const superMount = read(
    "apps", "staff-website", "src", "app", "super-admin", "homepage", "popular-categories",
    "page.tsx",
  );
  assert.match(superMount, /PopularCategoriesScreen/);
  assert.match(superMount, /surface="super-admin"/);
});

// ---------------------------------------------------------------- the public side
test("the homepage sends the uploaded icon's address, built rather than stored", () => {
  assert.match(publicEndpoint, /c\.icon_storage_key/);
  assert.match(publicEndpoint, /string\? IconUrl\);/);
  assert.match(publicEndpoint, /storage\.PublicUrl\(reader\.GetString\(4\)\)/);
});

test("an uploaded image wins over every drawing", () => {
  const icon = read("apps", "main-website", "src", "components", "ui", "CategoryIcon.tsx");
  const swatch = read("apps", "staff-website", "src", "components", "CategoryIconSwatch.tsx");
  for (const [name, source] of [["CategoryIcon", icon], ["CategoryIconSwatch", swatch]]) {
    const url = source.indexOf("if (iconUrl)");
    const shapes = source.indexOf("categoryIconShapes(");
    assert.ok(url > 0, `${name} does not render an uploaded icon`);
    assert.ok(url < shapes, `${name} resolves a drawing before it looks at the uploaded image`);
  }
});
