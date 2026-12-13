import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Staff managing a listing's logo, banners, video and awards.
 *
 * Media was the one section of a listing with an owner route and no staff route. Most listings on a
 * directory like this are entered by staff for a business that walked in or phoned, and that
 * business has no account — so the person holding the shop's logo had nowhere to put it, while
 * every other part of the same listing had a screen.
 *
 * Four failures this file exists to prevent:
 *
 *   **A row pointing at bytes that were never stored.** The upload reserves the database row,
 *   writes the file, and commits only then. If the order slipped, a failed write would leave a
 *   gallery entry that renders as a permanently broken image.
 *
 *   **Trusting the caller about what a file is.** The kind, the size and the content type are
 *   decided from the file's first bytes, never from its name or the Content-Type header. A `.jpg`
 *   that is really an executable must not be stored as an image.
 *
 *   **Letting staff past the plan allowance.** Banners, video and awards are part of the Verified
 *   plan (S0041), and `dbo.listing_visible_media` applies the allowance when the public page is
 *   read (S0012, D10). A bypass publishes nothing; it produces a staff member who believes they
 *   added a photo nobody can see.
 *
 *   **Offering an upload that cannot work.** QA has no `Media:*` configuration, so the API answers
 *   503. A form in that state collects a file and throws it away, which reads as the product being
 *   broken rather than as the deployment being incomplete.
 *
 * And one thing this file exists to *require*: that hiding is possible at all.
 * `listing_media.is_hidden` has existed since S0005 and S0012 describes it as "a moderator's or an
 * owner's deliberate do not show this" — but until this change nothing in the API ever wrote to it.
 * A moderator who needed a photo off a page had only deletion, which destroys the file and cannot
 * be undone when the complaint turns out to be mistaken.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const read = (...parts) => readFileSync(join(root, ...parts), "utf8");
const has = (...parts) => existsSync(join(root, ...parts));
/** C# or TypeScript with its comments gone, so a negative assertion reads code and not prose. */
const code = (source) => source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^\s*\/\/.*$/gm, "");

/**
 * One handler's body, with its comments gone. Sliced before stripping, because the section markers
 * that bound each handler are themselves comments -- the mistake `check-staff-facilities` made once.
 */
const handlerBody = (source, start, end) => {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from);
  assert.ok(from >= 0, `${start} was not found`);
  assert.ok(to > from, `${end} was not found after ${start}`);
  return code(source.slice(from, to));
};

const api = read("backend", "BusinessDirectory.Api", "Endpoints", "SuperAdminListingMediaEndpoints.cs");
const ownerMedia = read("backend", "BusinessDirectory.Api", "Endpoints", "OwnerMediaEndpoints.cs");
const listingApi = read("backend", "BusinessDirectory.Api", "Endpoints", "SuperAdminListingEndpoints.cs");
const client = read("apps", "staff-website", "src", "lib", "super-admin-api.ts");
const nav = read("apps", "staff-website", "src", "components", "ListingStaffNav.tsx");
const page = read("apps", "staff-website", "src", "app", "super-admin", "listings", "[id]", "media", "page.tsx");
const actions = read("apps", "staff-website", "src", "app", "super-admin", "listings", "[id]", "media-actions.ts");

// ---- the routes exist, on the right surface ------------------------------------------------------

test("the screen and its action exist", () => {
  assert.ok(has("apps", "staff-website", "src", "app", "super-admin", "listings", "[id]", "media", "page.tsx"));
  assert.ok(has("apps", "staff-website", "src", "app", "super-admin", "listings", "[id]", "media-actions.ts"));
});

test("every media control has a route", () => {
  const map = handlerBody(api, "MapSuperAdminListingMediaEndpoints", "private static async Task<(AdminIdentity?");
  assert.match(map, /MapGet\(""/, "list");
  assert.match(map, /MapPost\(""/, "upload");
  assert.match(map, /MapPost\("\/\{mediaId:long\}\/move"/, "reorder");
  assert.match(map, /MapPut\("\/\{mediaId:long\}\/visibility"/, "hide and show");
  assert.match(map, /MapPut\("\/\{mediaId:long\}\/label"/, "an award's heading");
  assert.match(map, /MapDelete\("\/\{mediaId:long\}"/, "delete");
});

test("the group is registered under the super-admin listing routes", () => {
  assert.match(code(listingApi), /group\.MapSuperAdminListingMediaEndpoints\(\);/);
});

test("it is the super-admin surface, gated on listings.edit", () => {
  assert.match(
    code(api),
    /AdminAccess\.AuthorizeSuper\(admin, AdminPermissions\.ListingsEdit\)/,
    "AuthorizeSuper refuses an admin-surface token, which is what keeps this off the moderated surface",
  );
  assert.ok(
    !/AdminPermissions\.ListingsEditModerated/.test(code(api)),
    "media is not part of the moderated admin correction surface",
  );
});

test("every handler goes through the gate before it reads anything", () => {
  // Six handlers, six gate calls. A handler that forgot one would be reachable by any signed-in
  // staff account, whatever permissions it holds.
  const gates = code(api).match(/var \((?:_|admin), refused\) = await Gate\(/g) ?? [];
  assert.equal(gates.length, 6, `expected six gated handlers, found ${gates.length}`);
});

test("a staged copy and a placeholder are not reachable", () => {
  /* S0034: a staged copy is an owner's draft of a live listing. Staff edit the live row, and a
     placeholder is a listing nobody has saved yet. Every statement here says so. */
  const guards = code(api).match(/staged_for_listing_id IS NULL AND (?:li\.)?is_placeholder = 0/g) ?? [];
  assert.ok(guards.length >= 5, `expected the guard on every statement, found ${guards.length}`);
});

// ---- the upload ---------------------------------------------------------------------------------

test("no storage means 503 and no database row", () => {
  const upload = handlerBody(api, "private static async Task<IResult> Upload", "// ---- ordering");
  const refusalAt = upload.indexOf("Status503ServiceUnavailable");
  const insertAt = upload.indexOf("INSERT INTO dbo.listing_media");
  assert.ok(refusalAt > 0, "an unconfigured storage must be refused");
  assert.ok(insertAt > refusalAt, "and refused before anything is written");
  assert.match(upload, /if \(!storage\.IsConfigured\)/);
});

test("what the file is comes from its bytes, not from the caller", () => {
  const upload = handlerBody(api, "private static async Task<IResult> Upload", "/// <summary>Why this kind cannot be added");

  /* One call now does size, format and container structure together, and it is handed the stream
     rather than a 64 KiB head buffer -- a magic number cannot be checked from a head alone, and
     neither can a JPEG's end marker or an MP4's box lengths. */
  assert.match(upload, /MediaFile\.Validate\(inspect, kind, file\.Length\)/);
  assert.match(upload, /inspection\.ContentType!/, "the stored type is the verified one");
  assert.ok(
    !/file\.ContentType/.test(upload),
    "the Content-Type the caller sent must never decide what is stored",
  );
  assert.ok(
    !/file\.FileName/.test(upload),
    "and neither must the file name",
  );
});

test("the sniffed type has to match the kind that was asked for", () => {
  // Moved into MediaFile.Validate, which both upload routes call, so the rule cannot differ between
  // the owner's screen and staff's. MediaFileTests covers the matrix against real bytes.
  const media = read("backend/BusinessDirectory.Api/Media/MediaFile.cs");

  assert.match(media, /kind == MediaKind\.Video\s*\?\s*contentType == Mp4/);
  assert.match(media, /ImageTypes\.Contains\(contentType\)/);
  assert.match(media, /Status415UnsupportedMediaType/);

  // And the staff route returns whatever Validate decided, rather than its own wording.
  const upload = handlerBody(api, "private static async Task<IResult> Upload", "/// <summary>Why this kind cannot be added");
  assert.match(upload, /return Results\.Problem\(inspection\.Message, statusCode: inspection\.StatusCode\)/);
});

test("the size limit is the shared one, not a number typed here", () => {
  const media = read("backend/BusinessDirectory.Api/Media/MediaFile.cs");

  assert.match(media, /MaxBytesFor\(kind\)/);
  assert.match(media, /Status413PayloadTooLarge/);

  const upload = handlerBody(api, "private static async Task<IResult> Upload", "/// <summary>Why this kind cannot be added");
  assert.ok(
    !/512_000|512000|5_242_880|5242880|8 \* 1024 \* 1024|64 \* 1024 \* 1024/.test(upload),
    "a second copy of the limit is a limit that drifts",
  );
});

test("the plan allowance is enforced on staff too", () => {
  const upload = handlerBody(api, "private static async Task<IResult> Upload", "/// <summary>Why this kind cannot be added");

  /* Checked twice on purpose: once cheaply before anything is reserved or uploaded, and once under
     a lock on the listing before the row is written. The second is the one that counts -- between
     the two, another upload can take the last slot. */
  assert.equal(
    (upload.match(/AllowanceRefusal\(/g) ?? []).length, 2,
    "once to fail fast, once under the lock",
  );
  assert.match(api, /if \(used < limit\)\s*\n\s*\{\s*\n\s*return null;/);
  assert.match(api, /Status409Conflict/);
  assert.match(api, /allowance\.LogoLimit|allowance\.PhotoLimit|allowance\.AwardLimit/);
});

test("the allowance is counted with the listing locked, inside the transaction", () => {
  const upload = handlerBody(api, "private static async Task<IResult> Upload", "// ---- ordering");
  const txAt = upload.indexOf("BeginSqlTransactionAsync");
  const countAt = upload.indexOf("await ReadAllowance(conn, tx");
  const insertAt = upload.indexOf("INSERT INTO dbo.listing_media");
  assert.ok(txAt > 0 && countAt > txAt && insertAt > countAt,
    "the count has to happen after the transaction opens and before the insert");
  assert.match(code(api), /WITH \(UPDLOCK, ROWLOCK\)/, "and with the row locked");
});

test("the allowance comes from the entitlements view, not from the listing's plan column", () => {
  assert.match(code(api), /FROM dbo\.listings li/);
  assert.match(code(api), /JOIN dbo\.listing_entitlements e ON e\.listing_id = li\.id/);
  assert.ok(
    !/li\.plan_slug/.test(code(api)),
    "li.plan_slug says what was bought; the view says what is still paid for",
  );
});

test("the storage budget is reserved before the bytes, and released when they are abandoned", () => {
  const upload = handlerBody(api, "private static async Task<IResult> Upload", "/// <summary>Why this kind cannot be added");

  const reserveAt = upload.indexOf("MediaBudget.ReserveAsync");
  const saveAt = upload.indexOf("storage.SaveAsync");
  const insertAt = upload.indexOf("INSERT INTO dbo.listing_media");
  const commitAt = upload.indexOf("MediaBudget.CommitAsync");

  assert.ok(
    reserveAt > 0 && saveAt > reserveAt && insertAt > saveAt && commitAt > insertAt,
    "reserve, then store, then insert, then commit the reservation in the row's transaction",
  );

  /* The ordering changed with the budget and it is worth saying why. The old flow inserted the row
     first and rolled it back if the upload failed, which is impossible once the budget is taken
     outside the row's transaction -- a lock cannot be held across a network upload without
     serialising every uploader. The cost is an object with no row if the recording step fails, and
     that is what Abandon and `media-reconcile` are for. */
  assert.match(upload, /await Abandon\(db, storage, reservation\.Id, storageKey/);
  assert.match(upload, /MediaBudget\.ReleaseAsync\(db, reservation\.Id, "storage write failed"\)/);

  // A full bucket is its own answer, not a generic failure.
  assert.match(upload, /Status507InsufficientStorage/);
  assert.match(upload, /MediaBudget\.StorageFullMessage/);
});

test("the budget applies to staff uploads even though the rate limit does not", () => {
  const upload = handlerBody(api, "private static async Task<IResult> Upload", "/// <summary>Why this kind cannot be added");

  // Staff are not a `users` row, so there is no per-user counter to limit them by. The bucket does
  // not care who filled it, so the cap still applies.
  assert.match(upload, /MediaBudget\.ReserveAsync\(\s*\n?\s*db, budget, storageKey, byteSize, MediaBudget\.LedgerKind\(kind\), id, userId: null, ct\)/);
  assert.match(upload, /budget\.UploadsDisabled/, "and the kill switch covers staff too");
});

test("an award needs a heading and nothing else may carry one", () => {
  const upload = handlerBody(api, "private static async Task<IResult> Upload", "// ---- ordering");
  assert.match(upload, /if \(kind == MediaKind\.Award\)/);
  assert.match(upload, /label = string\.Empty;/, "any other kind's label is dropped");
  assert.match(upload, /OwnerMediaEndpoints\.MaxLabelLength/,
    "the length limit is the owner's constant, which matches the nvarchar(120) column");
});

test("staff are not recorded as the uploading user", () => {
  /* `created_by_user_id` is a foreign key to `users`, and staff are an `admin_users` row. Writing
     an admin id into it would either fail the key or point at an unrelated owner. Who did it is in
     the audit row. */
  const upload = handlerBody(api, "private static async Task<IResult> Upload", "// ---- ordering");
  assert.match(upload, /NULL\)", conn, tx\)\)/);
  assert.ok(!/insert\.Parameters\.AddWithValue\("user"/.test(upload));
});

// ---- hiding, which is the new capability --------------------------------------------------------

test("hiding is a writer for is_hidden, which nothing else in the API has", () => {
  const visibility = handlerBody(api, "private static async Task<IResult> SetVisibility", "// ---- an award's heading");
  assert.match(visibility, /SET is_hidden = @hidden/);
  assert.match(visibility, /OUTPUT deleted\.kind, deleted\.is_hidden/,
    "what it was, so an audit row records a change that actually happened");
});

test("hiding takes the state to send, not a toggle", () => {
  // A toggle computed from what the screen last saw lets two staff members flip each other's change
  // and tells the second one the opposite of what happened.
  assert.match(code(api), /public sealed record VisibilityRequest\(bool\? Hidden\)/);
  const visibility = handlerBody(api, "private static async Task<IResult> SetVisibility", "// ---- an award's heading");
  assert.match(visibility, /if \(request\?\.Hidden is null\)/, "and it must be sent");
  assert.match(code(actions), /setListingMediaHidden\(listingId, mediaId, hidden\)/);
  assert.match(code(page), /setMediaHiddenAction\.bind\(null, listingId, item\.id, !item\.isHidden\)/,
    "the page computes the target state and sends it as a value");
});

test("hiding is not deleting, and the screen says which is which", () => {
  assert.match(code(page), /Take off page/);
  assert.match(code(page), /Put back on page/);
  // Delete is behind a confirmation that names the difference.
  assert.match(page, /Take off page<\/strong> instead/);
  assert.match(code(page), /<ConfirmButton/);
});

test("asking for the state it is already in changes nothing and audits nothing", () => {
  const visibility = handlerBody(api, "private static async Task<IResult> SetVisibility", "// ---- an award's heading");
  assert.match(visibility, /if \(wasHidden == request\.Hidden\.Value\)/);
  const noopAt = visibility.indexOf("if (wasHidden == request.Hidden.Value)");
  const auditAt = visibility.indexOf("AuditLog.WriteAsync");
  assert.ok(noopAt > 0 && auditAt > noopAt, "the no-op has to return before the audit row is written");
});

// ---- reordering ---------------------------------------------------------------------------------

test("reordering swaps two rows rather than renumbering the list", () => {
  const move = handlerBody(api, "private static async Task<IResult> Move", "// ---- hiding");
  assert.match(move, /SET sort_order = CASE id WHEN @media THEN @mine ELSE @theirs END/);
  assert.match(move, /WHERE id IN \(@media, @neighbour\)/);
});

test("reordering only accepts up or down", () => {
  const move = handlerBody(api, "private static async Task<IResult> Move", "// ---- hiding");
  assert.match(move, /"up" => true/);
  assert.match(move, /"down" => false/);
  assert.match(move, /Send up or down/);
});

test("already first or last is success with nothing done", () => {
  const move = handlerBody(api, "private static async Task<IResult> Move", "// ---- hiding");
  assert.match(move, /if \(neighbourId is null\)/);
  const noopAt = move.indexOf("if (neighbourId is null)");
  const auditAt = move.indexOf("AuditLog.WriteAsync");
  assert.ok(noopAt > 0 && auditAt > noopAt, "nothing happened, so nothing is audited");
});

// ---- deleting -----------------------------------------------------------------------------------

test("the bytes go only when no row still points at them", () => {
  const del = handlerBody(api, "private static async Task<IResult> Delete", "// ---- shared reads");
  assert.match(del, /OwnerMediaEndpoints\.StillReferenced\(db, storageKey, ct\)/,
    "a staged copy shares its storage key with the published row (S0034)");
  assert.match(del, /if \(storage\.IsConfigured && !await OwnerMediaEndpoints\.StillReferenced/);
});

test("the row is committed before the file is removed", () => {
  const del = handlerBody(api, "private static async Task<IResult> Delete", "// ---- shared reads");
  const commitAt = del.indexOf("tx.CommitAsync");
  const deleteAt = del.indexOf("storage.DeleteAsync");
  assert.ok(commitAt > 0 && deleteAt > commitAt,
    "a file nobody references is better than a page still showing a photo staff deleted");
});

// ---- the audit trail ----------------------------------------------------------------------------

test("every change that happened writes an audit row, before the commit", () => {
  const body = code(api);
  for (const action of [
    "listing.media.added",
    "listing.media.reordered",
    "listing.media.hidden",
    "listing.media.shown",
    "listing.media.relabelled",
    "listing.media.deleted",
  ]) {
    assert.match(body, new RegExp(action.replace(/\./g, "\\.")), `${action} must be audited`);
  }
  // Written with the admin's id, which is the real control on a surface with no ownership check.
  assert.match(body, /AuditLog\.WriteAsync\(\s*conn, tx, admin!\.Id,/);
});

// ---- the client and the screen ------------------------------------------------------------------

test("a multipart upload is not given a JSON content type", () => {
  /* `send` used to set application/json for any body at all. A FormData body must keep the
     multipart boundary fetch generated, or the API cannot parse the request. */
  assert.match(code(client), /if \(typeof init\.body === "string"\) headers\.set\("Content-Type", "application\/json"\);/);
  assert.ok(
    !/if \(init\.body\) headers\.set\("Content-Type"/.test(code(client)),
    "the old unconditional header is what broke the upload",
  );
});

test("the client calls every route", () => {
  const body = code(client);
  assert.match(body, /getListingMedia = \(id: number\) =>/);
  assert.match(body, /uploadListingMedia = \(id: number, form: FormData\)/);
  assert.match(body, /moveListingMedia = \(id: number, mediaId: number, direction: "up" \| "down"\)/);
  assert.match(body, /setListingMediaHidden = \(id: number, mediaId: number, hidden: boolean\)/);
  assert.match(body, /setListingMediaLabel = \(id: number, mediaId: number, label: string\)/);
  assert.match(body, /deleteListingMedia = \(id: number, mediaId: number\)/);
});

test("the listing tabs offer the screen", () => {
  assert.match(nav, /\{ key: "media", path: "\/media", label: "Photos" \}/);
  assert.match(nav, /\| "media"/, "and the screen is part of the type, so a typo is a build error");
});

test("the screen does not offer an upload it cannot complete", () => {
  assert.match(code(page), /!allowance\.uploadsAvailable/);
  assert.match(page, /Uploads are not available on this deployment/);
  assert.match(page, /No media storage is configured/);
  // And it says what still works, so the screen is not read as entirely broken.
  assert.match(page, /hidden, reordered, relabelled or\s+deleted/);
});

test("the form posts multipart, because it carries a file", () => {
  assert.match(code(page), /encType="multipart\/form-data"/);
  assert.match(code(page), /type="file"/);

  /* The accept list comes from `@/lib/media-limits` now rather than being written out here, so the
     picker cannot offer a format the API refuses. The literal it used to assert named WebP, which
     is no longer accepted at all — `scripts/media-limits.test.mjs` is what holds the list itself to
     the API's. */
  assert.match(code(page), /accept=\{`\$\{IMAGE_ACCEPT\},\$\{VIDEO_ACCEPT\}`\}/);
  assert.match(code(page), /from "@\/lib\/media-limits"/);
});

test("the screen states the strict limits and does not mention a format that is refused", () => {
  // An owner or staff member told "JPEG, PNG or WebP up to 8 MB" would pick a file and be refused.
  assert.match(page, /PNG or JPEG/);
  assert.match(code(page), /describeBytes\(MAX_IMAGE_BYTES\)/);
  assert.match(code(page), /describeBytes\(MAX_VIDEO_BYTES\)/);
  assert.ok(!/WebP/i.test(page), "the screen must not offer WebP any more");
  assert.ok(!/8 MB|64 MB/.test(page), "the old limits must not be quoted anywhere on the screen");

  // Storage can be full even when the file is perfect, and the screen says so.
  assert.match(page, /storage is full/);
});

test("the plan's allowance is shown rather than discovered by being refused", () => {
  assert.match(code(page), /allowanceFor\(allowance, kind\.value\)/);
  assert.match(page, /not on the \$\{allowance\.planName\} plan/);
  assert.match(page, /\$\{used\} of \$\{limit\} used/, "how much of the allowance is gone");
});

test("over-allowance is distinguished from a deliberate hide", () => {
  /* Two different problems with two different fixes: one needs a plan, the other needs a button.
     Showing both as "Hidden" would have staff pressing the button forever. */
  assert.match(code(page), /const overAllowance = limit === 0;/);
  assert.match(page, /Over the plan/);
  assert.match(page, /Hidden/);
  assert.match(page, /Showing/);
});

test("the screen previews what it lists", () => {
  assert.match(code(page), /<img/);
  assert.match(code(page), /item\.url/);
  assert.match(code(page), /target="_blank"/);
});

test("the action refuses a kind the form did not offer", () => {
  assert.match(code(actions), /if \(!\(kind in KINDS\)\)/);
  assert.match(code(actions), /const KINDS: Record<string, string> = \{/);
});

test("the public pages are refreshed after every change", () => {
  /* A photo is the first thing a visitor looks at, and if the reason for hiding it was a complaint
     then the 60-second cache window is the whole problem. */
  assert.match(code(actions), /await revalidatePublicPages\(pagesAffectedBy\(listing\.data\)\)/);
  const body = code(actions);
  const doneAt = body.indexOf("async function done");
  const refreshAt = body.indexOf("await refreshPublicPages(listingId)", doneAt);
  const redirectAt = body.indexOf("redirect(", refreshAt);
  assert.ok(doneAt > 0 && refreshAt > doneAt && redirectAt > refreshAt,
    "the refresh has to happen before the redirect, or the screen reloads the old page");
});

test("the owner's own media routes are untouched", () => {
  // The owner path is staged (S0034) and ownership-joined; nothing here may have changed that.
  assert.match(code(ownerMedia), /RefuseWritesToPublishedListings\(\)/);
  assert.match(code(ownerMedia), /JOIN dbo\.business_members bm ON bm\.business_id = li\.business_id AND bm\.user_id = @user/);
  // And the two reads this change exposed carry no ownership logic, which is why sharing them is safe.
  assert.match(code(ownerMedia), /internal static async Task<List<MediaItemDto>> ReadItems/);
  assert.match(code(ownerMedia), /internal static async Task<bool> StillReferenced/);
});

test("the staff routes have no ownership join, and that is the only difference", () => {
  assert.ok(
    !/business_members/.test(code(api)),
    "a super admin acts on any listing; an ownership join here would be a bug",
  );
  assert.ok(
    !/RefuseWritesToPublishedListings/.test(code(api)),
    "a super admin is the moderator, so their change does not wait for their own approval",
  );
});
