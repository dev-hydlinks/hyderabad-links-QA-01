import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CATEGORY_ICONS,
  CATEGORY_ICON_KEYS,
  DEFAULT_ICON_BY_SLUG,
  GENERIC_DEFAULT_ICON,
  categoryIconShapes,
  defaultIconFor,
} from "@hl/category-icons";

/**
 * The icon a category wears (S0042, extended by Phase 4).
 *
 * The thing worth guarding here is that several places have to agree about which icons exist: the
 * registry both sites draw from, the API's allow-list that decides what may be stored, and the
 * migration that backfilled the seventeen the homepage already had. If any one of them drifts the
 * failure is quiet -- a staff member chooses an icon, the API accepts it, and the homepage draws a
 * letter -- so the agreement is asserted rather than trusted.
 *
 * Phase 4 added a second thing to guard, and it is the headline of this file now: **every category
 * has a default icon, without anybody choosing one.** The slug map is read against the reference
 * seed, so adding a category to `R002_categories.sql` and forgetting its icon fails here rather
 * than showing a shopfront on the homepage. The forty-one-drawing picker is gone; what replaced it
 * is an upload, and `check-category-icon-upload.test.mjs` guards that.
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
const action = read("apps", "staff-website", "src", "app", "admin", "homepage", "actions.ts");
const icon = read("apps", "main-website", "src", "components", "ui", "CategoryIcon.tsx");
const seed = read("database", "sqlserver", "seeds", "reference", "R002_categories.sql");
const screen = read(
  "apps", "staff-website", "src", "app", "admin", "homepage", "popular-categories",
  "PopularCategoriesScreen.tsx",
);

/**
 * Every category slug the reference seed creates.
 *
 * Read out of the two INSERT blocks rather than listed here, so this test cannot fall behind the
 * tree it is checking. The search-term block further down the same file has the same shape of
 * tuple, so the parents are collected first and a tuple whose first element is not a known parent
 * slug is ignored -- a search term's first element is the *category* it belongs to, which is how
 * they are told apart.
 */
function seededSlugs() {
  const parents = [...seed.matchAll(/^\s*\('([a-z0-9-]+)', '[A-Z][^']*', \d+\),?\s*$/gm)]
    .map((m) => m[1]);
  assert.ok(parents.length >= 17, "the seed's top-level categories were not found");

  const children = [...seed.matchAll(/^\s*\('([a-z0-9-]+)', '([a-z0-9-]+)', '[A-Z][^']*', \d+\),?\s*$/gm)]
    .filter(([, parent]) => parents.includes(parent))
    .map((m) => m[2]);
  assert.ok(children.length >= 100, "the seed's subcategories were not found");

  return [...new Set([...parents, ...children])];
}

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

test("every slug S0042 backfilled still resolves to the icon it wrote", () => {
  /* The migration wrote seventeen rows into `categories.icon_key`. The map has grown well past
     those seventeen since, so this is a subset check and not a count: what must not change is the
     *value* for a slug the migration already wrote, because those rows exist and the page is drawn
     from them. */
  const pairs = [...migration.matchAll(/\('([a-z0-9-]+)',\s*'([a-z0-9-]+)'\)/g)]
    .map(([, slug, key]) => [slug, key]);
  assert.equal(pairs.length, 17, "S0042 is expected to backfill seventeen slugs");
  for (const [slug, key] of pairs) {
    assert.equal(DEFAULT_ICON_BY_SLUG[slug], key, `${slug} disagrees between S0042 and the registry`);
  }
});

test("every category in the reference seed has a default icon of its own", () => {
  /* The point of Phase 4, asserted against the seed rather than against a list written twice. A
     missing slug does not break the page -- it falls back to the shopfront -- which is exactly why
     it needs a test: nothing on screen would say that "Dentists" lost its icon. */
  const missing = seededSlugs().filter((slug) => !(slug in DEFAULT_ICON_BY_SLUG));
  assert.deepEqual(missing, [], `these seeded categories have no default icon: ${missing.join(", ")}`);
});

test("a category the seed has never heard of still draws an icon", () => {
  // Staff can add a category. Before Phase 4 its card drew the first letter of its name.
  assert.equal(defaultIconFor("something-nobody-has-added-yet"), GENERIC_DEFAULT_ICON);
  assert.ok(categoryIconShapes(null, "something-nobody-has-added-yet"), "the generic default draws nothing");
  assert.ok(CATEGORY_ICON_KEYS.includes(GENERIC_DEFAULT_ICON), "the generic default is not a real icon");
});

test("a slug's own default beats the generic one", () => {
  // Otherwise "every category has an icon" would be true and useless: all of them the same one.
  assert.notEqual(defaultIconFor("healthcare"), GENERIC_DEFAULT_ICON);
  assert.notDeepEqual(
    categoryIconShapes(null, "healthcare"),
    categoryIconShapes(null, "not-a-real-category"),
    "a known slug must not resolve to the generic icon",
  );
});

test("every slug default names an icon that exists", () => {
  for (const [slug, key] of Object.entries(DEFAULT_ICON_BY_SLUG)) {
    assert.ok(categoryIconShapes(null, slug), `${slug} falls back to ${key}, which draws nothing`);
  }
});

test("the forty-one-radio picker is gone and nothing imports it", () => {
  /* It was the complaint that started Phase 4: forty-one options, chosen by name. The file is
     deleted; this fails if it comes back or if a stray import is left pointing at it. */
  assert.equal(
    existsSync(join(root, "apps", "staff-website", "src", "components", "CategoryIconPicker.tsx")),
    false,
    "CategoryIconPicker.tsx is back",
  );
  assert.ok(!screen.includes("CategoryIconPicker"), "the screen still mounts the picker");
  assert.ok(!screen.includes("CATEGORY_ICONS"), "the screen still renders the whole registry");
});

test("the screen names where each row's icon comes from", () => {
  // "Automatic", "Chosen: x" or "Uploaded" -- a swatch alone cannot tell those three apart, and
  // which one it is decides what the buttons under it do.
  assert.match(screen, /defaultIconFor\(category\.slug\)/);
  assert.match(screen, /"Automatic"/);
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
  /* "Use the automatic icon" is the only thing that still sends this field, and it must send a
     blank rather than omit it: an omitted field means "leave the chosen name alone", which is the
     opposite of what the button says. */
  assert.match(action, /setCategoryIcon\(categoryId, ""\)/);
});

test("the change is written to the audit log", () => {
  assert.match(adminEndpoint, /iconChanged = request\.IconKey is not null/);
});

test("every icon change expires the public homepage", () => {
  /* Without this the icon sits invisible behind the page cache, which reads as a broken screen.
     All three actions go through `back`, which revalidates the public homepage and both staff
     mounts -- so this asserts the three exist and that `back` is still what does it. */
  for (const name of [
    "useDefaultIconAction",
    "uploadCategoryIconAction",
    "removeCategoryIconAction",
  ]) {
    assert.match(action, new RegExp(`export async function ${name}`), `${name} is missing`);
  }

  const backCalls = [
    ...action.matchAll(/await back\(\s*surface,\s*"\/homepage\/popular-categories",\s*"([^"]+)",?\s*\)/g),
  ].map((m) => m[1]);
  /* "Order saved." is the move action, which shares the screen and so shares the path. The three
     icon messages must all be there, each exactly once: a missing one is an action that changed a
     row and left the cached homepage showing the old icon. */
  assert.deepEqual(backCalls.filter((m) => m !== "Order saved."), [
    "Back to the default icon.",
    "Icon uploaded.",
    "Uploaded icon removed.",
  ]);
  assert.match(action, /await revalidatePublicPages\(\["\/"\]\)/);
});

// ---------------------------------------------------------------- the public side
test("the homepage endpoint sends the chosen icon", () => {
  assert.match(publicEndpoint, /c\.icon_key/);
  assert.match(publicEndpoint, /string\? IconKey,/);
  assert.match(publicEndpoint, /reader\.IsDBNull\(3\) \? null : reader\.GetString\(3\)/);
});

test("a card with no icon falls back instead of rendering an empty box", () => {
  assert.match(icon, /categoryIconShapes\(iconKey, slug\)/);
  assert.match(icon, /\{name\.charAt\(0\)\}/);
  assert.ok(categoryIconShapes(null, "not-a-real-category"), "an unknown slug must draw the generic icon");
  assert.ok(categoryIconShapes(null, "healthcare"), "a known slug must still draw its old icon");
  assert.ok(categoryIconShapes("heart", "healthcare"), "a chosen icon must win");
  assert.notDeepEqual(
    categoryIconShapes("heart", "healthcare"),
    categoryIconShapes(null, "healthcare"),
    "choosing an icon must actually change the drawing",
  );
});

test("an icon key removed from the registry degrades to the default rather than to nothing", () => {
  /* A row written by a newer deployment, read by an older one. Before Phase 4 this drew a letter;
     now it draws the category's default, which is better and is still not an empty square. */
  assert.deepEqual(
    categoryIconShapes("an-icon-that-was-deleted", "healthcare"),
    categoryIconShapes(null, "healthcare"),
  );
  assert.ok(categoryIconShapes("an-icon-that-was-deleted", "not-a-real-category"));
});
