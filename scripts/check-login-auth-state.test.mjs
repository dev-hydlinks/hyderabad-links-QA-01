import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The public sign-in screen never offers a sign-in the visitor already holds.
 *
 * The two tabs are two separate accounts on two separate cookies (D56), so "am I signed in?" has
 * two answers and this screen has to ask both. It asked neither. A customer who signed in, then
 * clicked "Register Your Business", landed on /login?tab=business and was shown "User login" beside
 * "Business login" — an invitation to sign in to the account they were already signed in to.
 *
 * What these tests pin is the arrangement, not the rendering: that the page asks both realms, that
 * it hands the answer to the tabs, and that the tabs can be reduced to one and disappear rather
 * than render a tablist with a single tab linking to the page it is already on. Whether the right
 * markup comes out of that needs a browser.
 *
 * The regression this is aimed at is somebody adding a third realm, or restoring the unconditional
 * `<LoginTabs active={active} next={next} />` that used to be here, and nothing noticing.
 */

const here = dirname(fileURLToPath(import.meta.url));
const main = join(here, "..", "apps", "main-website", "src");

const read = (...parts) => readFileSync(join(main, ...parts), "utf8");

/** Comments describe the old behaviour at length, so assertions must not read them. */
function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

const page = stripComments(read("app", "login", "page.tsx"));
const tabs = stripComments(read("components", "ui", "LoginTabs.tsx"));

test("the login page asks both realms whether a session is already open", () => {
  for (const probe of ["getCustomerIfSignedIn", "getMeIfSignedIn"]) {
    assert.match(
      page,
      new RegExp(`\\b${probe}\\(`),
      `login/page.tsx must call ${probe}() — a screen that offers two sign-ins has to ask about both`,
    );
  }
});

test("the probes are the ones that answer rather than redirect", () => {
  // getMe() and getCustomer() redirect to sign-in when there is no token. On the sign-in page that
  // is a redirect to itself.
  assert.doesNotMatch(
    page,
    /\bgetMe\(\)/,
    "login/page.tsx must not call getMe(): it redirects to sign-in, which is this page",
  );
  assert.doesNotMatch(
    page,
    /\bgetCustomer\(\)/,
    "login/page.tsx must not call getCustomer(): it redirects to sign-in, which is this page",
  );
});

test("a realm whose session is already held is not offered as a tab", () => {
  assert.match(
    page,
    /<LoginTabs[^>]*options=/s,
    "login/page.tsx must pass `options` to <LoginTabs>, or both tabs show regardless of session",
  );
});

test("asking for a realm you are already in redirects instead of rendering a form", () => {
  assert.match(
    page,
    /if\s*\(held\[requested\]\)\s*redirect\(/,
    "login/page.tsx must redirect when the requested realm's session is already open",
  );
});

test("holding both sessions leaves nothing to do on this screen", () => {
  assert.match(
    page,
    /offered\.length\s*===\s*0\)\s*redirect\(/,
    "login/page.tsx must redirect when neither realm is still on offer",
  );
});

test("one remaining option is named, not silently dropped", () => {
  /* It used to render nothing here, on the reasoning that a single tab is not a choice and a
     `tablist` of one lies to a screen reader. Both still true, and the conclusion was still wrong:
     a signed-in customer pressing Register Your Business arrived at an unlabelled mobile-number
     form with the two familiar options gone, which reads as the page having lost them. It was
     reported as the login options having been removed.

     So the choice goes and the label stays. */
  assert.match(
    tabs,
    /shown\.length === 1 \? shown\[0\] : undefined/,
    "LoginTabs must single out the one remaining option so it can be named",
  );
  assert.match(
    tabs,
    /\{only\.label\}/,
    "the remaining sign-in must be labelled, or the screen says nothing about which one it is",
  );
});

test("the lone label is a heading, not a tab", () => {
  // Nothing to press and nothing announced as selectable: the tablist is only for a real choice.
  const lone = tabs.slice(tabs.indexOf("if (only)"), tabs.indexOf("role=\"tablist\""));
  assert.doesNotMatch(lone, /role="tab"/, "a single option must not be announced as a tab");
  assert.doesNotMatch(lone, /<Link/, "a single option must not be a link to the page it is on");
});

test("the tablist is still used when there is a real choice", () => {
  assert.match(
    tabs,
    /role="tablist"/,
    "two options must still be presented as a choice",
  );
});

test("LoginTabs still shows both tabs by default, for a logged-out visitor", () => {
  assert.match(
    tabs,
    /options\s*=\s*LOGIN_TABS\.map/,
    "the `options` default must be every tab, so a logged-out visitor keeps both sign-ins",
  );
});

test("every realm the page can offer has copy and a destination", () => {
  // A third tab added to LOGIN_TABS without a COPY entry renders `undefined.title`, and without a
  // destination sends the sign-in nowhere.
  const ids = [...tabs.matchAll(/id:\s*"(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids, ["user", "business"], "LOGIN_TABS changed; update this check with it");

  for (const id of ids) {
    assert.match(page, new RegExp(`\\b${id}:`), `login/page.tsx has no entry for the "${id}" realm`);
  }
});

/**
 * No customer-facing page tells the reader this is a developer's machine.
 *
 * The login screen used to carry "Local development: no SMS is sent. Look for 'login code' in the
 * window running the API." It was drawn whenever `devHint` was true, and `devHint` was
 * `(process.env.APP_ENV ?? "LOCAL") === "LOCAL"` — so it appeared on any deployment where nobody had
 * set `APP_ENV`. Neither QA Vercel project had, which is how the sentence reached real visitors on
 * the deployed site while reading as a local-only notice in the source.
 *
 * That is the shape of the bug worth guarding: a default that fails *open* into customer-visible
 * text. The sentence is gone and the prop with it, so these tests exist to keep them gone rather
 * than to find them.
 *
 * The backend's console OTP sender is untouched by this and must stay — it prints the code to the
 * API console in Development, which is the legitimate mechanism this banner was advertising.
 */
const FORBIDDEN = [
  { pattern: /no SMS is sent/i, what: '"no SMS is sent"' },
  { pattern: /Local development/i, what: '"Local development"' },
  { pattern: /window running the API/i, what: '"window running the API"' },
  { pattern: /\bdevHint\b/, what: "the devHint prop" },
];

/**
 * Files under `root` that carry any of the above.
 *
 * Exported so the failure path can be exercised against a fixture directory. Simulating the
 * regression by editing the real login screen and putting it back is the kind of repair that goes
 * wrong once and leaves the warning committed.
 */
export function findDevelopmentWarnings(root) {
  const hits = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(entry)) {
        const source = readFileSync(full, "utf8");
        for (const { pattern, what } of FORBIDDEN) {
          if (pattern.test(source)) hits.push(`${relative(root, full)}: ${what}`);
        }
      }
    }
  };
  walk(root);
  return hits.sort();
}

test("the public website shows no local-development notice", () => {
  const hits = findDevelopmentWarnings(main);
  assert.deepEqual(
    hits,
    [],
    "this text reaches customers on any deployment that does not set APP_ENV:\n  " + hits.join("\n  "),
  );
});

test("the login screen no longer depends on APP_ENV at all", () => {
  // The prop is gone, so the variable has no consumer in this app. A reintroduced `APP_ENV` read
  // here is the first half of the same bug, before any wording exists to catch.
  assert.doesNotMatch(
    page,
    /APP_ENV/,
    "login/page.tsx must not read APP_ENV: a missing value fails open into customer-visible text",
  );
});

test("the warning detector actually detects the warning", () => {
  // Without this, the two tests above pass just as happily against a detector that reads nothing.
  const fixture = join(here, "fixtures", "login-dev-warning");
  const hits = findDevelopmentWarnings(fixture);
  assert.deepEqual(hits.length > 0, true, "the fixture carrying the banner must be reported");
  assert.match(hits.join("\n"), /no SMS is sent/, "the wording itself must be what is matched");
  assert.match(hits.join("\n"), /devHint/, "the prop must be matched too");
});
