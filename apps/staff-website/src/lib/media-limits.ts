/**
 * The upload limits, as the browser needs to know them.
 *
 * These numbers are the API's: `MediaFile.MaxPhotoBytes`, `MediaFile.MaxVideoBytes` and
 * `MediaFile.ImageTypes` in `backend/BusinessDirectory.Api/Media/MediaFile.cs`. They are repeated
 * here rather than fetched, because a file picker cannot wait for a round trip, and
 * `scripts/media-limits.test.mjs` fails the build if the two copies disagree.
 *
 * **The checks here are a courtesy, not a control.** Everything in this file runs in the browser,
 * where it can be skipped by anyone who opens the network tab. Its job is to tell an owner that
 * their 3 MB photo is too big before they spend a minute uploading it. The API re-does all of it
 * from the file's own bytes, and that is the check that decides.
 */

/** 500 KiB. Every image kind: photo, logo and award. */
export const MAX_IMAGE_BYTES = 512_000;

/** 5 MiB. */
export const MAX_VIDEO_BYTES = 5_242_880;

/**
 * 100 KB -- 102,400 bytes -- for a category's uploaded icon.
 *
 * Five times tighter than a listing photo, because this image is drawn at 40 pixels square on the
 * homepage. The number is `MediaFile.MaxCategoryIconBytes` and the
 * `categories_icon_image_check` constraint from S0047; all three are compared by
 * `scripts/media-limits.test.mjs`.
 */
export const MAX_CATEGORY_ICON_BYTES = 102_400;

export const IMAGE_MIME_TYPES = ["image/png", "image/jpeg"] as const;
export const IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg"] as const;
export const VIDEO_MIME_TYPES = ["video/mp4"] as const;
export const VIDEO_EXTENSIONS = [".mp4"] as const;

/** What the file picker offers. Both the MIME types and the extensions, because macOS and Windows
 *  disagree about which one a picker filters on. */
export const IMAGE_ACCEPT = "image/jpeg,image/png,.jpg,.jpeg,.png";
export const VIDEO_ACCEPT = "video/mp4,.mp4";

/**
 * What is being uploaded.
 *
 * `category-icon` is not listing media: it is the image on a category's homepage card (S0047). It
 * is in this union because every rule in this file applies to it unchanged -- PNG or JPEG, sniffed
 * from the bytes, no SVG -- and only the ceiling differs. The API keeps the same split: its
 * `MediaKind` enum is untouched and the icon route passes the tighter limit to the same validator.
 */
export type ListingMediaKind = "logo" | "photo" | "video" | "award";

export type MediaKind = ListingMediaKind | "category-icon";

export const isVideoKind = (kind: MediaKind): boolean => kind === "video";

export const maxBytesFor = (kind: MediaKind): number => {
  if (kind === "video") return MAX_VIDEO_BYTES;
  if (kind === "category-icon") return MAX_CATEGORY_ICON_BYTES;
  return MAX_IMAGE_BYTES;
};

export const acceptFor = (kind: MediaKind): string =>
  isVideoKind(kind) ? VIDEO_ACCEPT : IMAGE_ACCEPT;

/** KB under a megabyte, MB above — the way a file manager shows it, and the way the API words it. */
export function describeBytes(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${trim(bytes / (1024 * 1024))} MB`
    : `${trim(bytes / 1024)} KB`;
}

const trim = (value: number): string =>
  value.toFixed(1).replace(/\.0$/, "");

/**
 * Why the file is refused for its size.
 *
 * At the boundary the owner's units collapse: 512,001 bytes and the 512,000-byte limit both read
 * "500 KB", so the message said the file is exactly the size it is allowed to be. When the two
 * round to the same text, give the bytes instead. The API says the same thing the same way --
 * MediaFile.TooBigMessage -- so the browser and the server never disagree about one file.
 */
export function tooBig(size: number, limit: number, video: boolean): string {
  const noun = video ? "video" : "image";
  const measured = describeBytes(size);
  const allowed = describeBytes(limit);

  const sentence =
    measured === allowed
      ? `That ${noun} is ${size.toLocaleString("en-IN")} bytes. The limit is ${limit.toLocaleString("en-IN")} bytes`
      : `That ${noun} is ${measured}. The limit is ${allowed}`;

  return video ? `${sentence}.` : `${sentence}, so resize or re-export it first.`;
}

/** The line under the file picker: what is allowed, in the owner's units. */
export function limitLabel(kind: MediaKind): string {
  if (isVideoKind(kind)) return `MP4 only, up to ${describeBytes(MAX_VIDEO_BYTES)}.`;
  return `PNG or JPEG only, up to ${describeBytes(maxBytesFor(kind))}${
    kind === "category-icon" ? "." : " each."
  }`;
}

/**
 * Why this file cannot be uploaded, or null when it looks fine.
 *
 * Checks the three things a browser can see without reading the file: that it is not empty, that it
 * is within the limit, and that its name and declared type are at least consistent with the formats
 * we take. Reading the bytes is `sniffError`, which is async.
 */
export function describeFileProblem(file: File, kind: MediaKind): string | null {
  const limit = maxBytesFor(kind);
  const video = isVideoKind(kind);

  if (file.size === 0) {
    return "That file is empty. Choose a different one.";
  }

  if (file.size > limit) {
    return tooBig(file.size, limit, video);
  }

  const extensions: readonly string[] = video ? VIDEO_EXTENSIONS : IMAGE_EXTENSIONS;
  const name = file.name.toLowerCase();
  if (!extensions.some((extension) => name.endsWith(extension))) {
    return wrongTypeMessage(kind);
  }

  /* The browser's own type, when it has one. Chrome and Safari fill this in from the extension, so
     it proves very little on its own — but a `.png` that the browser calls `image/svg+xml` is worth
     refusing before the upload rather than after. An empty type is not an error: some files simply
     have none. */
  const types: readonly string[] = video ? VIDEO_MIME_TYPES : IMAGE_MIME_TYPES;
  if (file.type !== "" && !types.includes(file.type)) {
    return wrongTypeMessage(kind);
  }

  return null;
}

export function wrongTypeMessage(kind: MediaKind): string {
  return isVideoKind(kind)
    ? "Videos must be MP4 (.mp4). No other video format is accepted."
    : "Images must be PNG or JPEG (.png, .jpg, .jpeg). No other image format is accepted.";
}

/**
 * Reads the first bytes of the file and checks they are the signature of a format we take.
 *
 * The same first test the API applies, run early so that a `.jpg` which is really a renamed PDF is
 * refused in the picker. The API still walks the whole container afterwards; this only reads twelve
 * bytes, which is all a signature is.
 */
export async function sniffError(file: File, kind: MediaKind): Promise<string | null> {
  let head: Uint8Array;
  try {
    head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  } catch {
    // An unreadable file is the API's problem to report; do not block on a browser quirk.
    return null;
  }

  const sniffed = sniff(head);
  if (sniffed === null) {
    return wrongTypeMessage(kind);
  }

  const expected: readonly string[] = isVideoKind(kind) ? VIDEO_MIME_TYPES : IMAGE_MIME_TYPES;
  return expected.includes(sniffed) ? null : wrongTypeMessage(kind);
}

/** The accepted MP4 major brands. `qt  ` (a QuickTime .mov) and `3gp4` are deliberately absent. */
const MP4_BRANDS = ["isom", "iso2", "iso4", "iso5", "iso6", "mp41", "mp42", "avc1", "mmp4", "dash", "M4V "];

/** The type the first bytes say this is, or null for anything we do not accept. */
export function sniff(head: Uint8Array): string | null {
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) {
    return "image/jpeg";
  }

  if (
    head.length >= 8 &&
    head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47 &&
    head[4] === 0x0d && head[5] === 0x0a && head[6] === 0x1a && head[7] === 0x0a
  ) {
    return "image/png";
  }

  if (head.length >= 12 && ascii(head, 4, 4) === "ftyp" && MP4_BRANDS.includes(ascii(head, 8, 4))) {
    return "video/mp4";
  }

  return null;
}

const ascii = (bytes: Uint8Array, at: number, length: number): string =>
  String.fromCharCode(...bytes.slice(at, at + length));
