import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The public catch-all route serves its redirects as 308s, so it must not stream.
 *
 * <b>What went wrong.</b> A `loading.tsx` was added to `app/[...path]` for the ordinary reason —
 * every city, locality, category and listing page is that one route, and from a cold cache the
 * browser sat on the previous page while the server fetched. It worked, and it broke the redirects
 * at the same time.
 *
 * A `loading.tsx` wraps its segment in a Suspense boundary, which lets Next.js begin streaming the
 * response. The status line and headers go out with the first flush. `permanentRedirect()` in the
 * page body then arrives too late to be a status at all, so Next falls back to a 200 whose body
 * carries the redirect for the client to perform.
 *
 * Measured on deployed QA, with the file in place: `/home-services/carpenters` answered
 * <b>200</b>, titled "Not found", with the loading skeleton and a `NEXT_REDIRECT` payload in the
 * body — instead of <b>308 → /hyderabad/carpenters</b>. Five legacy paths were checked and all
 * five behaved the same way. Every retired URL had become a second live address serving the same
 * content: the duplicate-content problem the 308 exists to prevent, reintroduced by a loading
 * state.
 *
 * <b>Why a check and not a comment.</b> Nothing about this is visible from the browser — the
 * visitor still lands on the right page — and nothing in the build or the type system objects. The
 * only signal is the status code of a path nobody visits by hand. A comment in `page.tsx` says
 * why; this makes the file's absence a thing that fails.
 *
 * Loading states elsewhere are unaffected and are deliberately not discouraged here: `/account`,
 * `/my` and the staff surfaces redirect unauthenticated visitors from middleware, which runs
 * before any rendering and so still answers 307 with a `loading.tsx` present. The rule is specific
 * to a route that redirects from the page body.
 */

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..");
const catchAll = join(repoRoot, "apps", "main-website", "src", "app", "[...path]");

test("the catch-all route has no loading.tsx, so its redirects stay 308s", () => {
  const offenders = ["loading.tsx", "loading.jsx", "loading.ts", "loading.js"].filter((name) =>
    existsSync(join(catchAll, name)),
  );

  assert.deepEqual(
    offenders,
    [],
    "app/[...path] must not stream: a loading state turns `permanentRedirect` into a 200 with a " +
      "client-side redirect, so every retired URL starts serving duplicate content. " +
      `Found: ${offenders.join(", ")}`,
  );
});

test("the route still redirects from the page body, which is what the rule protects", () => {
  /* If the redirect ever moves out of the page body — into middleware, say — streaming stops being
     a hazard here and this whole check can go. So the premise is asserted rather than assumed:
     this failing is a prompt to re-read the rule, not necessarily a defect. */
  const page = readFileSync(join(catchAll, "page.tsx"), "utf8");
  assert.match(
    page,
    /permanentRedirect\s*\(/,
    "app/[...path]/page.tsx no longer calls permanentRedirect. If redirects moved to middleware, " +
      "a loading.tsx is safe again and this check should be removed deliberately.",
  );
});

test("loading states that are safe are still present, so this did not become a blanket ban", () => {
  /* The point of the fix was to keep the loading states that help and drop the one that broke
     something. If these disappear, somebody has over-applied the rule above. */
  const app = join(repoRoot, "apps", "main-website", "src", "app");
  const staff = join(repoRoot, "apps", "staff-website", "src", "app");
  /* `account/loading.tsx` and `my/loading.tsx` are deliberately NOT here. Both were added in the
     same pass and both had to come out for the reason the check below finds: `/my/page.tsx` does
     nothing but `redirect("/my/saved")`, and `/account/page.tsx` redirects to `/onboarding` when
     the owner has not finished signing up. A loading state on either turns that status into a 200
     with a client-side redirect and a skeleton that flashes on the way past. The nested
     `account/listings/[id]` one is safe and predates this work. */
  const expected = [
    join(app, "search", "loading.tsx"),
    join(app, "account", "listings", "[id]", "loading.tsx"),
    join(staff, "admin", "loading.tsx"),
    join(staff, "super-admin", "loading.tsx"),
  ];
  const missing = expected.filter((p) => !existsSync(p)).map((p) => p.slice(repoRoot.length + 1));
  assert.deepEqual(missing, [], `these loading states are safe and should stay: ${missing.join(", ")}`);
});

/**
 * Routes that both stream and redirect from the body, and are allowed to.
 *
 * The cost of the downgrade is not the same everywhere. On a public, indexable route it is a
 * duplicate-content bug: a crawler is handed 200 and real content at an address that was supposed
 * to be retired. On a route no crawler may index and no stranger may reach, the same downgrade is
 * cosmetic — a skeleton appears for a moment on the way to the real screen.
 *
 * Both entries here are the index page of a staff surface, and each is six lines that do nothing
 * but forward. The whole staff site sends `X-Robots-Tag: noindex, nofollow, noarchive` and every
 * page under these two is behind a session the middleware checks before anything renders, so there
 * is no index to pollute and no anonymous visitor to serve. Keeping the loading states is worth
 * more: they cover all thirty-nine screens underneath, which is what they were added for.
 *
 * Named individually, with the reason, so a third route arriving in this shape has to be argued
 * for rather than quietly absorbed.
 */
const STREAMING_BODY_REDIRECT_ALLOWED = new Map([
  ["apps/staff-website/src/app/admin", "noindex, auth-gated; forwards to /admin/listings"],
  ["apps/staff-website/src/app/super-admin", "noindex, auth-gated; forwards to /super-admin/overview"],
]);

test("no other route redirects from its body while streaming", () => {
  const roots = [
    join(repoRoot, "apps", "main-website", "src", "app"),
    join(repoRoot, "apps", "staff-website", "src", "app"),
  ];
  const offenders = [];
  const seen = new Set();

  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const full = join(dir, entry.name);
      const page = join(full, "page.tsx");
      const loading = join(full, "loading.tsx");
      if (existsSync(page) && existsSync(loading)) {
        const text = readFileSync(page, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
        if (/\b(permanentRedirect|redirect)\s*\(/.test(text)) {
          const rel = full.slice(repoRoot.length + 1);
          seen.add(rel);
          if (!STREAMING_BODY_REDIRECT_ALLOWED.has(rel)) offenders.push(rel);
        }
      }
      walk(full);
    }
  };
  for (const root of roots) walk(root);

  assert.deepEqual(
    offenders,
    [],
    "a route with both a loading.tsx and a body redirect answers 200 with a client-side redirect " +
      "instead of a 3xx. On an indexable route that is duplicate content. Either drop the loading " +
      "state or, if the route is noindex and auth-gated, add it to " +
      "STREAMING_BODY_REDIRECT_ALLOWED with the reason:\n  " + offenders.join("\n  "),
  );

  // And the allowlist earns its keep: an entry that no longer matches is an entry that now permits
  // whatever ends up at that path.
  const stale = [...STREAMING_BODY_REDIRECT_ALLOWED.keys()].filter((p) => !seen.has(p));
  assert.deepEqual(stale, [], `these allowlist entries no longer describe anything: ${stale.join(", ")}`);
});
