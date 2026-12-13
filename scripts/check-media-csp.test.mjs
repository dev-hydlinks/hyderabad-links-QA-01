import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * A listing's video must survive the Content-Security-Policy.
 *
 * This exists because of a defect that cost a day and left no trace anywhere a developer would
 * look. A 3.5 MB MP4 was uploaded to a QA listing and stored perfectly: the R2 object was byte
 * for byte the file that was sent (its ETag matched the upload's MD5), it was served as
 * `video/mp4` with the right `Content-Length`, it answered a Range request with a 206, and the
 * container held H.264 Baseline video and AAC audio with `moov` ahead of `mdat`. The file played
 * the moment it was opened outside the site. On the listing page it showed a black box at 0:00.
 *
 * The cause was the policy, not the pipeline. CSP resolves a `<video>` source against `media-src`,
 * and `media-src` falls back to `default-src` when it is not set. `default-src` is `'self'` here
 * and the file is on the storage host, so the browser refused the load before making a request --
 * `networkState: NETWORK_NO_SOURCE`, `error.code: 4`. Nothing in the page, the API, the database
 * or the bucket was wrong, and nothing in any of them could report it; the only record was a
 * console message in the visitor's own browser.
 *
 * `img-src` already allows `https:`, which is why every photo on the same host always worked and
 * made the video look like the one broken upload.
 *
 * So the rule is asserted structurally, per app, rather than for one file: **an app that renders a
 * `<video>` must name `media-src` in its policy.** Written this way, the staff app -- which today
 * opens a video as a link rather than playing it, and therefore needs no directive -- starts
 * failing this test on the day somebody gives it a player, which is the day the directive is
 * needed.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

/** Every source file under a directory, recursively. */
function sourceFiles(dir) {
  const found = [];
  const walk = (at) => {
    for (const entry of readdirSync(at)) {
      if (entry === "node_modules" || entry === ".next") continue;
      const full = join(at, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(tsx?|mtsx?)$/.test(entry)) found.push(full);
    }
  };
  walk(dir);
  return found;
}

/** The directive list out of an app's next.config.ts, as written. */
function policyOf(app) {
  const config = readFileSync(join(root, "apps", app, "next.config.ts"), "utf8");
  const block = config.match(/const contentSecurityPolicy = \[([\s\S]*?)\]\.join/);
  assert.ok(block, `${app}: could not find the contentSecurityPolicy array`);
  return [...block[1].matchAll(/"([a-z-]+)([^"]*)"/g)].map((m) => ({
    name: m[1],
    value: m[2].trim(),
  }));
}

const apps = readdirSync(join(root, "apps")).filter((name) =>
  statSync(join(root, "apps", name)).isDirectory(),
);

assert.ok(apps.length >= 2, "expected at least the main and staff websites");

for (const app of apps) {
  const directives = policyOf(app);
  const named = (name) => directives.find((d) => d.name === name);

  /* The fallback is what made the defect invisible, so the test is only meaningful while
     default-src is actually restrictive. If it is ever opened up, this file should be reread
     rather than quietly kept passing. */
  test(`${app}: default-src is still restrictive, so a missing directive still bites`, () => {
    const fallback = named("default-src");
    assert.ok(fallback, `${app}: default-src is missing`);
    assert.equal(fallback.value, "'self'");
  });

  const players = sourceFiles(join(root, "apps", app, "src")).filter((file) =>
    /<video[\s>]/.test(readFileSync(file, "utf8")),
  );

  if (players.length === 0) {
    test(`${app}: renders no <video>, so it needs no media-src`, () => {
      assert.equal(players.length, 0);
    });
    continue;
  }

  test(`${app}: renders a <video>, so media-src must be set and allow the storage host`, () => {
    const media = named("media-src");
    assert.ok(
      media,
      `${app} renders a <video> in ${players.length} file(s) -- ` +
        `${players.map((f) => f.slice(root.length + 1)).join(", ")} -- but its CSP names no ` +
        `media-src, so the browser falls back to default-src 'self' and refuses every video on ` +
        `the storage host. The player renders black and stays at 0:00.`,
    );

    /* 'self' alone is the same bug with extra steps: the files are never on this origin. */
    assert.notEqual(
      media.value,
      "'self'",
      `${app}: media-src is 'self' only, but listing video is served from Media:PublicBaseUrl, ` +
        `which is never this origin.`,
    );
    assert.match(
      media.value,
      /https:|https:\/\//,
      `${app}: media-src must allow the https storage host that Media:PublicBaseUrl points at.`,
    );
  });
}

/* The one concrete case behind all of the above. */
test("the main website's media-src covers an https storage host", () => {
  const media = policyOf("main-website").find((d) => d.name === "media-src");
  assert.ok(media, "main-website must set media-src");
  assert.equal(media.value, "'self' https:");
});
