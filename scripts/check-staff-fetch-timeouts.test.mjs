import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Every outbound `fetch` in the staff website is bounded by a timeout, and so is every one in the
 * public website.
 *
 * <b>The bug this exists for.</b> The public site's server-side fetches were all unbounded once,
 * and the fix was `lib/request-timeout.ts` — a slow or wedged API stopped producing a page that
 * never finished rendering and started producing a handled failure with a message the app chose.
 * The staff website is the same architecture with the same failure mode and was simply missed: all
 * four of its outbound calls stayed unbounded for another week. `proxy.ts` was the worst of them,
 * because it is middleware and runs *before* every signed-in staff page, so a wedged API there
 * hangs every navigation to `/admin/**` and `/super-admin/**` with nothing rendered at all.
 *
 * <b>Why a source scan.</b> The behaviour is tested for real against a server that never answers,
 * in each app's `lib/request-timeout.test.mts`. What that cannot tell you is whether some *other*
 * call site forgot to use it — and a new `fetch` without a signal is not a type error, not a lint
 * error, and looks exactly like the ones around it. This is the check that a helper which exists is
 * actually reached from everywhere it should be.
 *
 * <b>What counts as bounded.</b> A `signal:` property in the same call. The scan does not try to
 * prove the signal came from `requestSignal` — a call site passing its own `AbortSignal.timeout` is
 * bounded too, and insisting on one spelling would be a style rule rather than a safety one. What
 * it refuses is a `fetch` with no signal at all.
 *
 * <b>The one documented exception.</b> `apps/main-website/src/lib/api.ts`'s `getJson` carries no
 * signal deliberately, and the reason is written out at length where it lives: Next.js treats an
 * `AbortSignal` on a fetch as the documented way to opt *out* of request memoisation, so a signal
 * there would turn one shared read per render into several, and a signal on a cached fetch has
 * historically been carried into background revalidation that then starts already aborted
 * (vercel/next.js#54045). It is listed by name below rather than skipped by a pattern, so adding a
 * second exception has to be a deliberate edit to this file.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

/**
 * Call sites allowed to carry no signal, by `file:function` — each with the reason, so an exception
 * cannot be added without writing down why.
 */
const EXEMPT = new Map([
  [
    "apps/main-website/src/lib/api.ts",
    "getJson: a signal opts out of Next's request memoisation and leaks into background " +
      "revalidation (vercel/next.js#54045). The reasoning is written at the call site.",
  ],
]);

/** Every `.ts`/`.tsx` file under a website's `src`, excluding tests. */
function sourceFiles(appDir) {
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) {
        if (entry !== "node_modules" && entry !== ".next") walk(full);
      } else if (
        (entry.endsWith(".ts") || entry.endsWith(".tsx")) &&
        !entry.includes(".test.") &&
        !entry.endsWith(".d.ts")
      ) {
        out.push(full);
      }
    }
  };
  walk(join(root, appDir, "src"));
  return out;
}

/**
 * The `fetch(` call sites in a file, each with the source text of its argument list.
 *
 * Brace and bracket depth is counted so the end of the call is found rather than guessed at, and
 * strings and comments are skipped so a `)` inside either does not end the call early. Crude
 * compared with a parser, and enough for a question this shape: the files are small and every call
 * in them is written out by hand.
 */
function fetchCalls(text) {
  const calls = [];
  const pattern = /\bfetch\s*\(/g;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    // `.fetch(` on an object is somebody else's method, not the global one.
    const before = text.slice(0, match.index).trimEnd();
    if (before.endsWith(".")) continue;

    let depth = 1;
    let i = match.index + match[0].length;
    const start = i;
    let quote = null;
    while (i < text.length && depth > 0) {
      const ch = text[i];
      const next = text[i + 1];
      if (quote) {
        if (ch === "\\") i += 1;
        else if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch;
      } else if (ch === "/" && next === "/") {
        while (i < text.length && text[i] !== "\n") i += 1;
      } else if (ch === "/" && next === "*") {
        i += 2;
        while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i += 1;
        i += 1;
      } else if (ch === "(" || ch === "{" || ch === "[") {
        depth += 1;
      } else if (ch === ")" || ch === "}" || ch === "]") {
        depth -= 1;
        if (depth === 0) break;
      }
      i += 1;
    }
    calls.push({
      line: text.slice(0, match.index).split("\n").length,
      args: text.slice(start, i),
    });
  }
  return calls;
}

for (const app of ["apps/staff-website", "apps/main-website"]) {
  test(`every fetch in ${app} is bounded by a timeout`, () => {
    const unbounded = [];
    let checked = 0;

    for (const file of sourceFiles(app)) {
      const rel = relative(root, file).split("\\").join("/");
      const text = readFileSync(file, "utf8");
      for (const call of fetchCalls(text)) {
        checked += 1;
        if (/\bsignal\s*:/.test(call.args)) continue;
        if (EXEMPT.has(rel)) continue;
        unbounded.push(`${rel}:${call.line}`);
      }
    }

    assert.ok(checked > 0, `found no fetch calls in ${app} at all, so this check proved nothing`);
    assert.deepEqual(
      unbounded,
      [],
      `these fetch calls carry no signal, so a wedged API stalls the request until the platform ` +
        `ends it. Pass \`signal: requestSignal(init.signal)\` (see lib/request-timeout.ts), or ` +
        `add the call site to EXEMPT in this file with the reason:\n  ${unbounded.join("\n  ")}`,
    );
  });
}

test("the scanner actually finds an unbounded fetch", () => {
  /* The check above passes both by finding nothing wrong and by finding nothing at all, and the
     second is worth ruling out: a scanner that silently matches no call sites is the failure mode
     this project has already hit twice, once by reading a comment as code. */
  const bounded = fetchCalls('await fetch(url, { method: "POST", signal: requestSignal() });');
  assert.equal(bounded.length, 1);
  assert.equal(/\bsignal\s*:/.test(bounded[0].args), true);

  const bare = fetchCalls('await fetch(`${BASE}${path}`, { ...init, headers, cache: "no-store" });');
  assert.equal(bare.length, 1);
  assert.equal(/\bsignal\s*:/.test(bare[0].args), false);

  // A `)` inside a string must not end the argument list early and hide a signal after it.
  const tricky = fetchCalls('fetch("http://x/a)b", { headers: h, signal: s });');
  assert.equal(tricky.length, 1);
  assert.equal(/\bsignal\s*:/.test(tricky[0].args), true);

  // A method named `fetch` on something else is not the global function.
  assert.equal(fetchCalls("await client.fetch(url);").length, 0);
});

test("every exemption names a file that exists and a reason", () => {
  for (const [file, reason] of EXEMPT) {
    assert.doesNotThrow(
      () => statSync(join(root, file)),
      `EXEMPT names ${file}, which does not exist. A stale exemption silently excuses nothing.`,
    );
    assert.ok(reason.length > 40, `the exemption for ${file} needs a real reason, not a note`);
  }
});
