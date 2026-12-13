import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, statSync, readFileSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * No `response.json()` is parsed where a throw would escape the API helpers.
 *
 * A successful status is not a promise of a readable body, and two call sites assumed it was. The
 * body can be genuinely empty — a 200 with nothing in it, which `JSON.parse` rejects where a 204 is
 * handled — or cut off mid-read, because the timeout bound aborts the response stream as well as
 * the connection, so a reply whose headers arrive inside the limit and whose body does not leaves a
 * half-read buffer.
 *
 * Either way `response.json()` threw straight out of `send`, past every caller's `result.ok` check,
 * and took the page down as "This page could not be loaded" — `SyntaxError: Unexpected end of JSON
 * input`, which names the symptom and not the cause. It reached deployed QA, where it replaced a
 * misleading error banner with a dead page: strictly worse, and caused by the fix for the banner.
 *
 * Both now go through `readJson`, which returns a failure instead of throwing.
 *
 * <b>Why a source check rather than a unit test.</b> `readJson` lives in `api-call.ts`, which
 * imports `./api-base` without a file extension — Next's bundler resolves that and Node's test
 * runner does not, so the module cannot be loaded by `node --test`. The behaviour is covered by
 * `api-failure-message.test.mts` for the wording and by this check for the arrangement: that no
 * third unguarded parse appears later.
 */

const here = dirname(fileURLToPath(import.meta.url));
const libDirs = [
  join(here, "..", "apps", "main-website", "src", "lib"),
  join(here, "..", "apps", "staff-website", "src", "lib"),
];

/** `await response.json()` written inline, rather than handed to the guarded reader. */
const INLINE_PARSE = /await\s+\w*[Rr]esponse\.json\(\)/;

function tsFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...tsFiles(full));
    else if (/\.ts$/.test(entry) && !/\.d\.ts$/.test(entry)) out.push(full);
  }
  return out;
}

/** Strips comments, so prose quoting `response.json()` is not read as code. */
const stripComments = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/**
 * Known unguarded parses, left alone deliberately — each one throws on a bad body today.
 *
 * <b>Two of the three are gone, and the reason they could no longer wait is worth recording.</b>
 * This list used to hold `admin-api.ts` and `super-admin-api.ts` as well, on the grounds that
 * "none of them carries a timeout signal, so a truncated body is not the risk" and that converting
 * them was a behaviour change better done on its own. The first half of that stopped being true the
 * moment the staff website's calls were bounded: a timeout aborts the response stream as well as
 * the connection, so a reply whose headers arrive inside the limit and whose body does not now
 * leaves exactly the half-read buffer this check exists for. Adding the bound without guarding the
 * parse would have introduced the public site's own regression on the staff surface.
 *
 * The behaviour change was made with it, and it is an improvement rather than a trade: all 34
 * data-rendering staff pages already branch on `!result.ok` and render `result.message` in a
 * `role="alert"`, so a missing body now shows the message in place instead of replacing the whole
 * screen with the error boundary. Nothing is swallowed — the failure is still reported, in the
 * form the rest of the app reports failures.
 *
 * What is left is `getJson` on the public site, where the throw is deliberate: it is what makes a
 * broken listing page show an error instead of rendering as "not found". Changing that means
 * deciding, per caller, what a missing body should look like on screen — worth doing, and worth
 * doing on its own.
 *
 * They are listed rather than fixed because changing them is a behaviour change, not a guard.
 * `getJson` throwing is what makes a broken listing page show an error instead of rendering as
 * "not found", and the two staff clients work the same way. Converting them to a returned failure
 * means deciding, per caller, what a missing body should look like on screen — worth doing, and
 * worth doing on its own rather than inside a release.
 */
/* The line number is counted in the comment-stripped file, so it moves whenever code is added
   above it -- adding HOMEPAGE_TAG shifted it from 74 to 78. That is the intended failure mode: the
   stale-entry test below turns the drift into a build failure naming the old line, rather than
   letting the entry quietly permit whatever lands on 74 next. */
const ALLOWED = new Map([
  ["apps/main-website/src/lib/api.ts:78", "getJson: the throw is the public site's error boundary"],
]);

test("every inline response.json() sits inside a try block", () => {
  const offenders = [];

  for (const dir of libDirs) {
    for (const file of tsFiles(dir)) {
      const lines = stripComments(readFileSync(file, "utf8")).split("\n");
      lines.forEach((line, index) => {
        if (!INLINE_PARSE.test(line)) return;

        /* The parse is acceptable when a `try {` opens above it and no `}` has closed the block in
           between. Crude, but these are short functions and the alternative is a TypeScript parser
           for one assertion. */
        let guarded = false;
        for (let back = index; back >= 0 && back > index - 12; back -= 1) {
          if (/^\s*}\s*(catch|finally|else)?/.test(lines[back]) && back !== index) break;
          if (/\btry\s*{/.test(lines[back])) {
            guarded = true;
            break;
          }
        }
        const at = `${relative(join(here, ".."), file)}:${index + 1}`;
        if (!guarded && !ALLOWED.has(at)) offenders.push(at);
      });
    }
  }

  assert.deepEqual(
    offenders,
    [],
    "an empty or truncated body here throws past the caller's ok check and kills the page. " +
      "Use readJson from api-call.ts:\n  " + offenders.join("\n  "),
  );
});

test("readJson exists and is what the helpers use", () => {
  const apiCall = readFileSync(join(libDirs[0], "api-call.ts"), "utf8");
  assert.match(apiCall, /export async function readJson<T>/, "api-call.ts must export readJson");

  const ownerApi = readFileSync(join(libDirs[0], "owner-api.ts"), "utf8");
  assert.match(
    stripComments(ownerApi),
    /readJson<ListingMediaItem>\(response\)/,
    "the upload path must read its body through readJson, like the JSON path does",
  );
});

test("the allowlist has no stale entries", () => {
  for (const [at, reason] of ALLOWED) {
    const [file, line] = at.split(":");
    const lines = stripComments(readFileSync(join(here, "..", file), "utf8")).split("\n");
    assert.match(
      lines[Number(line) - 1] ?? "",
      INLINE_PARSE,
      `ALLOWED says ${at} (${reason}), but that line no longer parses a body — remove the entry ` +
        `or move it, or it silently permits whatever ends up there`,
    );
  }
});
