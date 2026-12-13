// The upload limits exist in three places, and this is what stops them drifting apart.
//
// `MediaFile.cs` is the one that decides: it is the API, and the API is the control. The two
// `media-limits.ts` copies are what the browser and the Next.js servers use to refuse a file early,
// and a copy that says 8 MB while the API says 500 KB is worse than no copy at all — the owner is
// told their file is fine and then told it is not.
//
// Sharing one module would be the obvious fix and is not available: the limit is a C# constant on
// one side and a TypeScript constant on the other, and no amount of workspace wiring makes those
// the same literal. So they are compared instead, by reading the files.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const read = (relative) => readFileSync(path.join(root, relative), "utf8");

const CSHARP = "backend/BusinessDirectory.Api/Media/MediaFile.cs";
const TS_COPIES = [
  "apps/main-website/src/lib/media-limits.ts",
  "apps/staff-website/src/lib/media-limits.ts",
];

/** A C# numeric literal, with its digit separators removed: `512_000` -> 512000. */
function csharpConstant(source, name) {
  const match = source.match(new RegExp(`${name}\\s*=\\s*([0-9_]+)`));
  assert.ok(match, `${name} was not found in ${CSHARP}`);
  return Number(match[1].replaceAll("_", ""));
}

function tsConstant(source, name, file) {
  const match = source.match(new RegExp(`${name}\\s*=\\s*([0-9_]+)`));
  assert.ok(match, `${name} was not found in ${file}`);
  return Number(match[1].replaceAll("_", ""));
}

test("the photo limit is 500 KiB everywhere", () => {
  const expected = 512_000;

  assert.equal(csharpConstant(read(CSHARP), "MaxPhotoBytes"), expected, `${CSHARP} disagrees`);
  for (const file of TS_COPIES) {
    assert.equal(tsConstant(read(file), "MAX_IMAGE_BYTES", file), expected, `${file} disagrees`);
  }
});

test("the video limit is 5 MiB everywhere", () => {
  const expected = 5_242_880;

  assert.equal(csharpConstant(read(CSHARP), "MaxVideoBytes"), expected, `${CSHARP} disagrees`);
  for (const file of TS_COPIES) {
    assert.equal(tsConstant(read(file), "MAX_VIDEO_BYTES", file), expected, `${file} disagrees`);
  }
});

test("the category icon limit is 100 KB in all four places", () => {
  /* Four, not three: this limit is also a CHECK constraint, because it is the only copy a future
     endpoint or a hand-written UPDATE cannot get past. 102,400 bytes is 100 x 1024, and it is
     written as digits in every one of them so the number can be compared rather than evaluated. */
  const expected = 102_400;

  assert.equal(
    csharpConstant(read(CSHARP), "MaxCategoryIconBytes"), expected, `${CSHARP} disagrees`);
  for (const file of TS_COPIES) {
    assert.equal(tsConstant(read(file), "MAX_CATEGORY_ICON_BYTES", file), expected, `${file} disagrees`);
  }

  const migration = read("database/sqlserver/migrations/S0047__category_icon_image.sql");
  assert.match(
    migration,
    /icon_byte_size BETWEEN 1 AND 102400/,
    "S0047's CHECK does not hold the same limit",
  );
});

test("the category icon limit is tighter than a listing photo's", () => {
  // If these ever met, the tighter limit would have stopped being a decision and become a copy.
  const csharp = read(CSHARP);
  assert.ok(
    csharpConstant(csharp, "MaxCategoryIconBytes") < csharpConstant(csharp, "MaxPhotoBytes"),
    "the icon limit must stay below the photo limit",
  );
});

test("the server action applies the icon limit itself, not only through a helper", () => {
  /* The browser's copy can be skipped; the API's needs a round trip. This middle layer is the one
     that refuses an over-size file on the server without spending the upload, and it is only worth
     having if it names the limit. */
  const action = read("apps/staff-website/src/app/admin/homepage/actions.ts");
  assert.match(action, /file\.size > MAX_CATEGORY_ICON_BYTES/);
  assert.match(action, /describeFileProblem\(file, "category-icon"\)/);
});

test("the accept lists are identical in the API and both front ends", () => {
  const csharp = read(CSHARP);
  const imageAccept = csharp.match(/ImageAccept\s*=\s*"([^"]+)"/)?.[1];
  const videoAccept = csharp.match(/VideoAccept\s*=\s*"([^"]+)"/)?.[1];

  assert.ok(imageAccept, "MediaFile.ImageAccept was not found");
  assert.ok(videoAccept, "MediaFile.VideoAccept was not found");

  for (const file of TS_COPIES) {
    const ts = read(file);
    assert.equal(ts.match(/IMAGE_ACCEPT\s*=\s*"([^"]+)"/)?.[1], imageAccept, `${file} disagrees`);
    assert.equal(ts.match(/VIDEO_ACCEPT\s*=\s*"([^"]+)"/)?.[1], videoAccept, `${file} disagrees`);
  }
});

test("no accepted format other than PNG, JPEG and MP4 is named anywhere", () => {
  // WebP was accepted until the strict-upload work. A mention creeping back into an accept list or
  // a type array is the regression this guards: the API would refuse the upload, and the picker
  // would have invited it.
  for (const file of [CSHARP, ...TS_COPIES]) {
    const source = read(file);

    // Comments explain why WebP is gone, which is worth keeping, so only the code is searched.
    const code = source
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/\/.*$/gm, "")
      .replace(/\/\/.*$/gm, "");

    for (const banned of ["image/webp", "image/gif", "image/svg", "video/quicktime", "video/webm"]) {
      assert.ok(!code.includes(banned), `${file} still names ${banned} in its code`);
    }
  }
});

test("the two TypeScript copies are byte-for-byte the same file", () => {
  // They are a copy, deliberately, and the only safe copy is an exact one. Changing one and not the
  // other is precisely the mistake this whole test file exists to catch.
  const [first, second] = TS_COPIES.map(read);

  assert.equal(first, second, `${TS_COPIES[0]} and ${TS_COPIES[1]} have diverged`);
});

test("the MP4 brand allow-list matches between the API and the front ends", () => {
  const brands = (source) =>
    [...source.matchAll(/"(isom|iso2|iso4|iso5|iso6|mp41|mp42|avc1|mmp4|dash|M4V )"/g)]
      .map((m) => m[1])
      .sort();

  const fromCsharp = [...new Set(brands(read(CSHARP)))];
  assert.ok(fromCsharp.length >= 10, "the API's MP4 brand list was not found");

  for (const file of TS_COPIES) {
    assert.deepEqual([...new Set(brands(read(file)))], fromCsharp, `${file} disagrees`);
  }
});

test("the storage cap is 8 GiB and below R2's 10 GB free allowance", () => {
  const settings = read("backend/BusinessDirectory.Api/Media/MediaStorageSettings.cs");

  // Written as an expression, so the value is checked rather than the literal.
  assert.match(settings, /DefaultCapBytes\s*=\s*8L\s*\*\s*1024\s*\*\s*1024\s*\*\s*1024/);

  const cap = 8 * 1024 * 1024 * 1024;
  assert.equal(cap, 8_589_934_592);
  assert.ok(cap < 10_000_000_000, "the cap must sit below R2's 10 GB-month free allowance");
});

test("the too-big message falls back to bytes at the boundary, on both sides", () => {
  /* 512,001 bytes against a 512,000-byte limit rounds to "500 KB" on both sides, so the refusal
     used to read "That image is 500 KB. The limit is 500 KB." The API and the websites each have
     to escape that, and they have to escape it the same way: an owner who is refused in the
     browser and then refused again by the API must not be told two different things. */
  const csharp = read(CSHARP);
  assert.match(csharp, /measured == allowed/, "the API has no boundary fallback");
  assert.match(csharp, /bytes. The limit is \{limit\.ToString\("N0", grouped\)\} bytes/);
  assert.match(csharp, /GetCultureInfo\("en-IN"\)/, "the API's grouping is not pinned");

  for (const file of TS_COPIES) {
    const ts = read(file);
    assert.match(ts, /measured === allowed/, `${file} has no boundary fallback`);
    assert.match(ts, /toLocaleString\("en-IN"\)/, `${file} does not pin the grouping`);
    assert.match(ts, /resize or re-export it first/, `${file} lost the image advice`);
  }
});
