/**
 * Keeps support/inventory.ts honest.
 *
 * The inventory is what every page audit is generated from, so a page nobody listed is a page
 * nobody tests — and that is invisible unless something looks. This walks both app directories,
 * turns each `page.tsx` into the route it serves, and fails naming any route with no line in the
 * inventory.
 *
 * It needs no browser and no server, so it is the cheapest thing in the suite and the first to run.
 */

import { readdirSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { test, expect } from "@playwright/test";
import { ALL_PAGES } from "../../support/inventory";

const repoRoot = resolve(__dirname, "../../../..");

/** Every `page.tsx` under an app's `src/app`, as the route it answers. */
function routesOf(app: string): string[] {
  const root = join(repoRoot, "apps", app, "src", "app");
  const found: string[] = [];

  const walk = (directory: string) => {
    for (const entry of readdirSync(directory)) {
      const full = join(directory, entry);
      if (statSync(full).isDirectory()) {
        walk(full);
      } else if (entry === "page.tsx") {
        const route = relative(root, directory).split(sep).filter(Boolean);
        // Route groups -- (marketing) and the like -- are not part of the URL.
        const segments = route.filter((segment) => !segment.startsWith("("));
        found.push(`/${segments.join("/")}`);
      }
    }
  };

  walk(root);
  return found.sort();
}

/** `/account/listings/[id]/edit` -> a pattern that matches `/account/listings/101/edit`. */
function toPattern(route: string): RegExp {
  const source = route
    .split("/")
    .map((segment) => {
      if (segment.startsWith("[[...") ) return "(?:.*)?";
      if (segment.startsWith("[...")) return ".+";
      if (segment.startsWith("[")) return "[^/]+";
      return segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    })
    .join("/");
  return new RegExp(`^${source}$`);
}

/** The paths under test, without their query strings. */
const listed = ALL_PAGES.map((entry) => entry.path.split("?")[0] ?? entry.path);

for (const app of ["main-website", "staff-website"]) {
  test(`every page in apps/${app} is in the test inventory`, () => {
    const missing = routesOf(app).filter((route) => {
      // The two sign-in resets and the access-denied screens are reached by redirect, never asked
      // for directly, so they are covered by the tests that cause the redirect.
      if (/access-denied$/.test(route)) return false;
      const pattern = toPattern(route);
      return !listed.some((path) => pattern.test(path));
    });

    expect(
      missing,
      `These pages exist in apps/${app} but no test covers them. Add a line to tests/e2e/support/inventory.ts:\n` +
        missing.map((route) => `  ${route}`).join("\n"),
    ).toHaveLength(0);
  });
}

test("every inventory entry points at a page that exists", () => {
  const patterns = [...routesOf("main-website"), ...routesOf("staff-website")].map(toPattern);
  const orphaned = listed.filter((path) => !patterns.some((pattern) => pattern.test(path)));

  expect(
    orphaned,
    `These paths are in the inventory but no page serves them any more:\n${orphaned.map((path) => `  ${path}`).join("\n")}`,
  ).toHaveLength(0);
});
