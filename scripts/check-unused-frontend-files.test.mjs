import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, statSync, readFileSync } from "node:fs";
import { join, dirname, relative, basename, extname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * No module in either website is written and then imported by nothing.
 *
 * The API has had this guard for a while — `UnusedHelperTests` reads the C# source and fails on a
 * `public static` helper nothing calls, after one such helper turned out to be the whole reason the
 * search-synonym feature silently did nothing. The websites had no equivalent, and it showed:
 * `components/StaffSidebar.tsx` sat in the staff app for the length of the Admin/Super-Admin
 * consolidation after `minia/MiniaShell` replaced it — 102 lines, its own `NavItem` type, no
 * importer. Nothing could have caught it. TypeScript does not warn about an unreferenced module,
 * the build never loads it, and no test covered it because no path reached it.
 *
 * <b>Why this counts imports rather than asking the bundler.</b> An orphan compiles, typechecks and
 * builds exactly like a live file; the only thing that distinguishes it is that no `import`
 * mentions it. So the check is a text search for the module's name in an import specifier, which is
 * also why `ENTRY_FILES` has to exist: the framework loads those by filename, so nothing imports
 * them and every one of them would read as dead.
 *
 * A file that genuinely belongs here with no importer goes in `ALLOWED` with a reason. Widening
 * `ENTRY_FILES` instead would switch the check off for a whole class of file.
 */

const here = dirname(fileURLToPath(import.meta.url));
const apps = ["main-website", "staff-website"];

/**
 * Filenames Next.js loads by convention. Nothing imports these, so each is an entry point rather
 * than an orphan. `proxy` is Next 16's name for what used to be `middleware`; both are listed
 * because the build output still labels it "Proxy (Middleware)".
 */
const ENTRY_FILES = new Set([
  "page",
  "layout",
  "route",
  "loading",
  "error",
  "global-error",
  "not-found",
  "template",
  "default",
  "proxy",
  "middleware",
  "instrumentation",
  "sitemap",
  "robots",
  "manifest",
  "opengraph-image",
  "twitter-image",
  "icon",
  "apple-icon",
  "next.config",
  "postcss.config",
  "eslint.config",
  "tailwind.config",
]);

/** Orphans that are meant to be here. Each needs a reason, which is the point of the list. */
const ALLOWED = new Map([
  // (empty: every module in both apps currently has an importer)
]);

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (/\.(ts|tsx)$/.test(entry) && !/\.d\.ts$/.test(entry)) out.push(full);
  }
  return out;
}

/** Import and re-export specifiers only — not prose, and not an unrelated string that matches. */
function importedModules(source) {
  const specifiers = [
    ...source.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g),
  ].map((m) => m[1]);
  // Only the final segment matters: "@/components/ui/Button" and "./Button" both reach Button.tsx.
  return new Set(specifiers.map((s) => basename(s)));
}

for (const app of apps) {
  const src = join(here, "..", "apps", app, "src");

  test(`every module in ${app} is imported by something`, () => {
    const files = walk(src);
    const importedSomewhere = new Set();
    for (const file of files) {
      for (const name of importedModules(readFileSync(file, "utf8"))) {
        importedSomewhere.add(name);
      }
    }

    const orphans = files
      .filter((file) => {
        const name = basename(file, extname(file));
        if (ENTRY_FILES.has(name)) return false;
        if (ALLOWED.has(relative(src, file))) return false;
        return !importedSomewhere.has(name);
      })
      .map((file) => relative(src, file))
      .sort();

    assert.deepEqual(
      orphans,
      [],
      `nothing imports these, so they are either dead or wired up wrong. Delete them, or add each ` +
        `to ALLOWED with a reason:\n  ${orphans.join("\n  ")}`,
    );
  });
}

test("the allowlist has no stale entries", () => {
  // An entry left behind after its file is deleted quietly permits a future file of that name.
  for (const [path] of ALLOWED) {
    const exists = apps.some((app) => {
      try {
        return statSync(join(here, "..", "apps", app, "src", path)).isFile();
      } catch {
        return false;
      }
    });
    assert.ok(exists, `ALLOWED names ${path}, which no longer exists — remove the entry`);
  }
});
