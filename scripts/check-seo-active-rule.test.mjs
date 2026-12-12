/**
 * Which SEO configuration a page renders, and why there is exactly one.
 *
 * S0036 lets a page hold several configurations and lets several of them be live at once. That is
 * what staff asked for, and it moves the hard part: something must now decide which live one the
 * page shows, and it must decide the same way every time or a page's title changes for no visible
 * reason.
 *
 * The rule is a total order over a page's live rows:
 *
 *     priority DESC, updated_at DESC, id DESC
 *
 * Three properties have to hold, and none is visible from a test of either side alone:
 *
 *   1. the public read applies that order and returns ONE row per page, so the website never
 *      receives two configurations for one URL and cannot emit conflicting tags;
 *   2. the order ends in `id`, which is unique — without it two rows saved in the same millisecond
 *      with equal priority tie, and SQL Server is free to return either;
 *   3. saved configurations are filtered out before the ranking rather than ranked below it, so a
 *      page whose rows are all saved returns nothing and keeps its own derived title.
 *
 * Read out of the source, in CI and with no database, because the integration suite is hermetic.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(resolve(repoRoot, p), "utf8");

const PUBLIC = "backend/BusinessDirectory.Api/Endpoints/PublicPageMetaEndpoints.cs";
const MIGRATION = "database/sqlserver/migrations/S0036__page_meta_multiple_configs.sql";
/* The screen rather than the route. It is mounted twice -- /admin/seo and /super-admin/seo --
   so `page.tsx` is now a mount that passes the surface in and holds nothing to check. */
const PANEL = "apps/staff-website/src/app/admin/seo/SeoScreen.tsx";

test("the public read returns exactly one configuration per page", () => {
  const source = read(PUBLIC);

  assert.match(source, /ROW_NUMBER\(\)\s*OVER/i, "no window function: the read can return several rows for one page");
  assert.match(source, /PARTITION BY[\s\S]{0,160}page_key/i, "the ranking is not partitioned by page");
  assert.match(source, /rank_in_page\s*=\s*1/i, "the read does not keep only the top-ranked row");
});

test("saved configurations are excluded before the ranking, not ranked below it", () => {
  /* Ranked below it, a page with only saved rows would still return its best saved one — publishing
     something nobody chose to publish. */
  const source = read(PUBLIC);
  const cte = /WITH keyed AS \(([\s\S]*?)\n              \)/.exec(source)?.[1];
  assert.ok(cte, "the keyed CTE was not found");
  assert.match(cte, /AND m\.is_active = 1/, "is_active is not filtered inside the CTE");
});

test("the order is total, so the choice can never be arbitrary", () => {
  const source = read(PUBLIC);
  const order = /ORDER BY m\.is_active DESC, m\.priority DESC, m\.updated_at DESC, m\.id DESC/.exec(source);

  assert.ok(
    order,
    "the ordering changed. It must end in a unique column (id) or two rows can tie and SQL Server may return either",
  );
});

test("the panel ranks the same way the site does", () => {
  /* If these disagree the panel confidently labels the wrong row as the one being shown, which is
     worse than not labelling it at all. */
  const panel = read(PANEL);
  const wins = /function wins\(a: PageMeta, b: PageMeta\): boolean \{([\s\S]*?)\n\}/.exec(panel)?.[1];
  assert.ok(wins, "the panel's tie-break function was not found");

  assert.match(wins, /a\.priority\s*!==\s*b\.priority/, "the panel does not compare priority first");
  assert.match(wins, /a\.updatedAt\s*!==\s*b\.updatedAt/, "the panel does not fall back to updatedAt");
  assert.match(wins, /a\.id\s*>\s*b\.id/, "the panel's order does not end in id, so it can tie where the site cannot");
});

test("S0036 removes the one-configuration-per-page index and adds no unique one", () => {
  const migration = read(MIGRATION);

  assert.match(migration, /DROP INDEX/i);
  assert.match(migration, /sys\.indexes/i, "the old index must be found in sys rather than named literally (D57)");
  assert.doesNotMatch(
    migration,
    /CREATE UNIQUE INDEX/i,
    "a unique index is back: that would forbid the multiple live configurations this migration exists to allow",
  );
  assert.match(migration, /ADD priority int NOT NULL/i, "priority, the first key of the order, is not added");
});

test("publishing one configuration does not unpublish the others", () => {
  /* The earlier design deactivated siblings on activate. Staff asked for several live at once, so
     that behaviour must not come back by accident. */
  const source = read("backend/BusinessDirectory.Api/Endpoints/AdminSeoEndpoints.cs");

  assert.doesNotMatch(
    source,
    /DeactivateOthersAsync/,
    "activating still deactivates the page's other configurations",
  );

  const setActive = /private static async Task<IResult> SetActive\(([\s\S]*?)\n    }\n/.exec(source)?.[1];
  assert.ok(setActive, "SetActive handler not found");
  assert.match(setActive, /WHERE id = @id/, "SetActive no longer addresses a single row");
});

test("editing a configuration updates it in place rather than replacing it", () => {
  const source = read("backend/BusinessDirectory.Api/Endpoints/AdminSeoEndpoints.cs");
  const update = /private static async Task<IResult> Update\(([\s\S]*?)\n    }\n/.exec(source)?.[1];
  assert.ok(update, "Update handler not found");

  assert.match(update, /UPDATE dbo\.page_meta/i);
  assert.doesNotMatch(update, /DELETE FROM dbo\.page_meta/i, "Update deletes the row it is editing");
});

test("the panel can still reach every target type the API accepts", () => {
  /*
   * The regression this exists for actually happened. A redesign reorganised this screen into two
   * sections and, in doing so, quietly dropped the only UI for category, subcategory and area
   * overrides — the table, the API and the public pages all still supported them, so nothing failed
   * and no test noticed. The rows simply became unreachable.
   *
   * AdminSeoEndpoints.EntityTypes is the list the API accepts. Every one of them has to be
   * addressable from the panel.
   */
  const api = read("backend/BusinessDirectory.Api/Endpoints/AdminSeoEndpoints.cs");
  const declared = /EntityTypes\s*=\s*\[([^\]]*)\]/.exec(api)?.[1] ?? "";
  const types = [...declared.matchAll(/"([a-z]+)"/g)].map((m) => m[1]);

  assert.deepEqual(
    [...types].sort(),
    ["category", "listing", "locality", "static"],
    "the API's entity types changed; this test and the panel both need to follow",
  );

  const panel = read(PANEL);
  for (const type of types) {
    assert.ok(
      panel.includes(`entityType="${type}"`) || panel.includes(`entityType={"${type}"}`),
      `the SEO panel offers no way to manage "${type}" overrides, so those rows are unreachable`,
    );
  }
});

test("every static page key the API accepts is offered by the panel", () => {
  /* Same failure, one level down: a key the API accepts but the panel never lists is a page whose
     title nobody can set. */
  const api = read("backend/BusinessDirectory.Api/Endpoints/AdminSeoEndpoints.cs");
  const block = /StaticPageKeys\s*=\s*\[([\s\S]*?)\];/.exec(api)?.[1] ?? "";
  /* Comments first. The block carries a note that mentions \x27"page"\x27 and \x27"static"\x27 in prose, and
     reading those as keys made this test fail on words rather than on code. */
  const code = block.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  const keys = [...code.matchAll(/"([a-z]+)"/g)].map((m) => m[1]);
  assert.ok(keys.length >= 12, "fewer static keys than expected; has the list moved?");

  const panel = read(PANEL);
  const offered = [...panel.matchAll(/\{ key: "([a-z]+)"/g)].map((m) => m[1]);

  const missing = keys.filter((k) => !offered.includes(k));
  assert.deepEqual(missing, [], `static pages the API accepts but the panel does not offer: ${missing.join(", ")}`);
});
