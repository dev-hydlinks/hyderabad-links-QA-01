import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { CATEGORY_ICONS, CATEGORY_ICON_KEYS, DEFAULT_ICON_BY_SLUG, categoryIconShapes }
  from "@hl/category-icons";

/**
 * The icon a category wears (S0042).
 *
 * The thing worth guarding here is that **four** places have to agree about which icons exist: the
 * registry both sites draw from, the API's allow-list that decides what may be stored, the
 * migration that backfilled the seventeen the homepage already had, and the staff picker. If any
 * one of them drifts the failure is quiet -- a staff member chooses an icon, the API accepts it, and
 * the homepage draws a letter -- so the agreement is asserted rather than trusted.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const read = (...parts) => readFileSync(join(root, ...parts), "utf8");

const allowList = read("backend", "BusinessDirectory.Api", "Listings", "CategoryIcons.cs");
const migration = read(
  "database", "sqlserver", "migrations", "S0042__category_icon_key.sql",
);
const publicEndpoint = read(
  "backend", "BusinessDirectory.Api", "Endpoints", "PublicHomepageEndpoints.cs",
);
const adminEndpoint = read(
  "backend", "BusinessDirectory.Api", "Endpoints", "AdminHomepageEndpoints.cs",
);
const picker = read("apps", "staff-website", "src", "components", "CategoryIconPicker.tsx");
const action = read("apps", "staff-website", "src", "app", "admin", "homepage", "actions.ts");
const icon = read("apps", "main-website", "src", "components", "ui", "CategoryIcon.tsx");

/** The keys in `CategoryIcons.Keys`, read out of the C# initialiser. */
function keysFromAllowList() {
  const block = allowList.match(/Keys = new HashSet<string>\(StringComparer\.Ordinal\)\s*\{([\s\S]*?)\n    \};/);
  assert.ok(block, "could not find CategoryIcons.Keys in the C# source");
  return [...block[1].matchAll(/"([a-z0-9-]+)"/g)].map((m) => m[1]);
}

// ---------------------------------------------------------------- the registry itself
test("every icon has a key, a label and at least one shape", () => {
  for (const entry of CATEGORY_ICONS) {
    assert.match(entry.key, /^[a-z0-9-]{1,64}$/, `${entry.key} is not a storable key`);
    assert.ok(entry.label.length > 0, `${entry.key} has no label`);
    assert.ok(entry.group.length > 0, `${entry.key} has no group`);
    assert.ok(entry.shapes.length > 0, `${entry.key} draws nothing`);
  }
});

test("no icon is listed twice", () => {
  assert.equal(new Set(CATEGORY_ICON_KEYS).size, CATEGORY_ICON_KEYS.length);
});

test("every shape is one this project can draw", () => {
  // The two renderers switch on `kind`; a fourth kind would silently render nothing.
  for (const entry of CATEGORY_ICONS) {
    for (const shape of entry.shapes) {
      assert.ok(
        ["path", "circle", "rect"].includes(shape.kind),
        `${entry.key} uses an unknown shape kind ${shape.kind}`,
      );
      if (shape.kind === "path") assert.match(shape.d, /^[Mm]/, `${entry.key}: a path must start with a move`);
      if (shape.kind === "circle") assert.ok(shape.r > 0, `${entry.key}: a circle needs a radius`);
      if (shape.kind === "rect") assert.ok(shape.width > 0 && shape.height > 0, `${entry.key}: an empty rect`);
    }
  }
});

test("no shape carries a colour or a fill of its own", () => {
  /* Every icon has to work on a dark homepage band, in a light table and in a hover state. One
     with `fill` or `stroke` baked in looks right exactly once. */
  const serialised = JSON.stringify(CATEGORY_ICONS);
  assert.ok(!/"fill"|"stroke"|#[0-9a-fA-F]{3}/.test(serialised));
});

// ---------------------------------------------------------------- the four lists agree
test("the API allows exactly the icons the registry draws", () => {
  assert.deepEqual([...keysFromAllowList()].sort(), [...CATEGORY_ICON_KEYS].sort());
});

test("the migration backfills exactly the slug defaults, under the same names", () => {
  const pairs = [...migration.matchAll(/\('([a-z0-9-]+)',\s*'([a-z0-9-]+)'\)/g)]
    .map(([, slug, key]) => [slug, key]);
  assert.equal(pairs.length, Object.keys(DEFAULT_ICON_BY_SLUG).length);
  for (const [slug, key] of pairs) {
    assert.equal(DEFAULT_ICON_BY_SLUG[slug], key, `${slug} disagrees between S0042 and the registry`);
  }
});

test("every slug default names an icon that exists", () => {
  for (const [slug, key] of Object.entries(DEFAULT_ICON_BY_SLUG)) {
    assert.ok(categoryIconShapes(null, slug), `${slug} falls back to ${key}, which draws nothing`);
  }
});

test("the picker offers the registry rather than a list of its own", () => {
  assert.match(picker, /import \{ CATEGORY_ICONS, DEFAULT_ICON_BY_SLUG \} from "@hl\/category-icons"/);
  assert.match(picker, /CATEGORY_ICONS\.map\(\(icon\) =>/);
});

// ---------------------------------------------------------------- storing and clearing
test("an unknown key is refused rather than stored", () => {
  assert.match(allowList, /Keys\.Contains\(key\)/);
  assert.match(
    adminEndpoint,
    /var \(key, clear, error\) = CategoryIcons\.Read\(request\.IconKey\);/,
    "the endpoint must read the key through the allow-list",
  );
  assert.match(adminEndpoint, /return Results\.BadRequest\(new \{ message = error \}\);/);
});

test("a blank choice clears the icon and a missing one leaves it alone", () => {
  // Both arrive as NULL in the UPDATE, so the flag is the only thing that can tell them apart.
  assert.match(adminEndpoint, /icon_key\s*=\s*CASE WHEN @setIcon = 1 THEN @iconKey ELSE icon_key END/);
  assert.match(adminEndpoint, /command\.Parameters\.AddWithValue\("setIcon", request\.IconKey is not null\);/);
  assert.match(action, /setCategoryIcon\(id, String\(formData\.get\("iconKey"\) \?\? ""\)\)/);
});

test("the change is written to the audit log", () => {
  assert.match(adminEndpoint, /iconChanged = request\.IconKey is not null/);
});

test("saving an icon expires the public homepage", () => {
  // Without this the icon sits invisible behind the page cache, which reads as a broken screen.
  assert.match(action, /export async function setCategoryIconAction/);
  /* The path is relative to the surface: this screen is mounted at /admin/homepage/... and at
     /super-admin/homepage/..., and `back` revalidates both and returns to the caller's. */
  assert.match(action, /await back\(surface, "\/homepage\/popular-categories", "Icon saved\."\)/);
  assert.match(action, /await revalidatePublicPages\(\["\/"\]\)/);
});

// ---------------------------------------------------------------- the public side
test("the homepage endpoint sends the chosen icon", () => {
  assert.match(publicEndpoint, /c\.icon_key/);
  assert.match(publicEndpoint, /string\? IconKey\);/);
  assert.match(publicEndpoint, /reader\.IsDBNull\(3\) \? null : reader\.GetString\(3\)/);
});

test("a card with no icon falls back instead of rendering an empty box", () => {
  assert.match(icon, /categoryIconShapes\(iconKey, slug\)/);
  assert.match(icon, /\{name\.charAt\(0\)\}/);
  assert.equal(categoryIconShapes(null, "not-a-real-category"), null);
  assert.ok(categoryIconShapes(null, "healthcare"), "a known slug must still draw its old icon");
  assert.ok(categoryIconShapes("heart", "healthcare"), "a chosen icon must win");
  assert.notDeepEqual(
    categoryIconShapes("heart", "healthcare"),
    categoryIconShapes(null, "healthcare"),
    "choosing an icon must actually change the drawing",
  );
});

test("an icon key removed from the registry degrades to the fallback", () => {
  // A row written by a newer deployment, read by an older one. A letter beats an empty square.
  assert.equal(categoryIconShapes("an-icon-that-was-deleted", "not-a-real-category"), null);
});
