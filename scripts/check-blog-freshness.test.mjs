import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * A published blog post must be on the public index on the next request.
 *
 * It was not. The list read was cached for ten minutes and the post's own page for an hour;
 * publishing was supposed to cut both short through `/api/revalidate`, and when that did not take
 * effect the index sat there saying "Nothing here yet" while the API was already serving the post.
 * Measured on QA: published 07:51:27Z, listed 08:02:46Z.
 *
 * `apps/main-website/src/lib/blog-freshness.test.mts` asserts the behaviour by running the module:
 * what it hands `fetch`, and that a post appearing or disappearing between two reads is reflected in
 * the second. What is pinned here is the wiring either side of it, which running one module cannot
 * see:
 *
 *   - neither blog route re-declares a cache window, which would both contradict the uncached read
 *     and re-introduce the delay if the read were ever cached again;
 *   - saving, publishing and unpublishing all ask the public site to refresh the index *and* the
 *     post's own URL;
 *   - a refresh that fails is written to the log instead of vanishing — the property whose absence
 *     is why this took eleven minutes to notice rather than one;
 *   - and no log line can carry the shared token.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const main = join(root, "apps", "main-website", "src");
const staff = join(root, "apps", "staff-website", "src");

const read = (...parts) => readFileSync(join(...parts), "utf8");

const api = read(main, "lib", "api.ts");
const indexPage = read(main, "app", "blog", "page.tsx");
const postPage = read(main, "app", "blog", "[slug]", "page.tsx");
const revalidateLib = read(staff, "lib", "revalidate.ts");
const blogActions = read(staff, "app", "admin", "blog", "actions.ts");

/** The prose here explains the old behaviour at length; assertions must not read it. */
const stripComments = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

// ----------------------------------------------------------------- the public reads
test("both blog reads are uncached", () => {
  const body = stripComments(api);

  assert.match(
    body,
    /getBlogPage[\s\S]{0,200}?\/api\/v1\/public\/blog\?page=\$\{page\}`,\s*"no-store"/,
    "the listing must be read with no-store",
  );
  assert.match(
    body,
    /getBlogPost[\s\S]{0,200}?\/api\/v1\/public\/blog\/\$\{encodeURIComponent\(slug\)\}`,\s*"no-store"/,
    "a single post must be read with no-store",
  );
});

test("neither blog route declares a cache window", () => {
  /* With an uncached read inside, a `revalidate` export is not merely redundant: Next refuses a
     route that pairs the two, so this would be a failed build. It is asserted anyway, because the
     failure it guards against is the one that matters -- somebody re-caching the read and leaving
     the window behind, which looks tidy and restores the eleven minutes. */
  for (const [name, source] of [
    ["/blog", indexPage],
    ["/blog/[slug]", postPage],
  ]) {
    assert.doesNotMatch(
      stripComments(source),
      /export const revalidate\s*=/,
      `${name} must not declare a revalidate window`,
    );
  }
});

test("the reads that are meant to be cached still are", () => {
  /* The counterweight. "Make the blog fresh" must not become "make everything uncached": the
     category tree is read on every page of the site, and the shared page-meta read is what the SEO
     panel invalidates by tag. Both must keep a numeric window. */
  const body = stripComments(api);

  /* Tagged as well as cached, which is stronger than the window alone. `TAXONOMY_TAG` is what a
     rename invalidates: without it a renamed category keeps its old slug in the menu for up to the
     full 300 seconds, and nothing a staff member can press shortens that. */
  assert.match(
    body,
    /categories",\s*\d+,\s*\[TAXONOMY_TAG\]/,
    "the category tree must stay cached, and tagged so a taxonomy change can refresh it",
  );
  assert.match(body, /\d+,\s*\[PAGE_META_TAG\]/, "the page-meta read must stay cached and tagged");
});

// ----------------------------------------------------------------- the staff side
test("the index and the post's own URL are both refreshed", () => {
  // Only the index would leave the post's page stale; only the page would leave it unlisted.
  assert.match(
    stripComments(revalidateLib),
    /export function blogPages\(slug: string \| null\): string\[\] \{\s*return tidy\(\["\/blog",\s*slug === null \? null : `\/blog\/\$\{slug\}`\]\);/,
    "blogPages must name both /blog and /blog/<slug>",
  );
});

test("saving, publishing and unpublishing each ask for a refresh", () => {
  const body = stripComments(blogActions);

  /* Both of the file's exported actions, by name rather than by counting calls: an action added
     later without a refresh is the regression, and a count would not notice it. setPublishedAction
     covers unpublishing as well as publishing -- it refreshes whichever way the switch went, which
     is what stops a withdrawn post lingering on the index. */
  for (const action of ["savePostAction", "setPublishedAction"]) {
    const at = body.indexOf(`export async function ${action}`);
    assert.notEqual(at, -1, `${action} must exist`);

    const next = body.indexOf("export async function ", at + 1);
    const action_body = body.slice(at, next === -1 ? undefined : next);
    assert.match(
      action_body,
      /revalidatePublicPages\(blogPages\(/,
      `${action} must ask the public site to refresh the blog pages`,
    );
  }
});

// ----------------------------------------------------------------- failures are not silent
test("a refresh that fails is logged, not swallowed", () => {
  const body = stripComments(revalidateLib);

  assert.match(body, /if \(!response\.ok\)/, "a non-OK answer must be noticed");
  assert.match(body, /console\.error\(/, "a failure must be logged");
  assert.match(body, /catch \(error\)/, "the thrown case must capture what went wrong");
  assert.doesNotMatch(body, /\}\s*catch\s*\{\s*\}/, "no empty catch");

  /* The unconfigured case is a warning rather than an error -- a deployment that never had the two
     variables is slower, not broken -- but it is still said out loud. It used to be an early
     return with nothing printed, so a site that could never refresh looked exactly like one that
     always did. */
  assert.match(body, /console\.warn\(/, "the unconfigured case must say so");
  assert.match(body, /MAIN_SITE_URL \? null : "MAIN_SITE_URL"/, "the log must name what is missing");
});

test("no log line can carry the shared token", () => {
  /* The one secret in this file. It is sent as a header and must never reach a log, an error
     message or a thrown string -- a runtime log is the easiest place to leak one from, because it
     is written for a developer and read by whoever has the dashboard. */
  const body = stripComments(revalidateLib);

  const calls = body.match(/console\.(error|warn|log|info)\([\s\S]*?\);/g) ?? [];
  assert.ok(calls.length >= 3, "the three outcomes must each be logged");
  for (const call of calls) {
    assert.doesNotMatch(call, /REVALIDATE_TOKEN/, "a log line must not read the token");
  }

  /* Nowhere at all, not just in the logs: the value must never be interpolated into a string. The
     word "token" in prose is fine and deliberate -- the 401 message explains that the two
     deployments' tokens differ, which is the most useful thing it can say. It is the binding that
     holds the secret that must not be pasted into text. */
  assert.doesNotMatch(body, /\$\{REVALIDATE_TOKEN/, "the token must never be interpolated");
  assert.match(
    body,
    /"x-revalidate-token": REVALIDATE_TOKEN/,
    "the token's one use is the request header",
  );

  // Nor may the helper that composes the message be handed it.
  assert.match(
    body,
    /function describeTarget\(paths: string\[\], tags: string\[\]\)/,
    "the message helper must take only paths and tags",
  );
});
