import { revalidatePath, revalidateTag } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { PAGE_META_TAG } from "@/lib/api";

// Lets the admin site refresh a public page the moment a listing is approved, instead of waiting for
// the 60-second cache window in src/lib/api.ts to expire. Only the admin site knows the shared token,
// which is read at runtime: with no token configured this route does nothing at all, and the site
// falls back to its ordinary timed revalidation.
//
// It is not an open endpoint: it takes a list of paths, refuses anything that is not a plain path on
// this site, and never returns any data.

const MAX_PATHS = 10;

/**
 * The cache tags this endpoint will act on, by name.
 *
 * An allow-list rather than "revalidate whatever you are sent": a tag is a site-wide invalidation,
 * so an open one would let a single call drop every cached fetch the site has. There is one tag
 * today and adding another should be a deliberate edit here.
 */
const ALLOWED_TAGS = new Set<string>([PAGE_META_TAG]);

function isSafePath(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.startsWith("/") &&
    !value.startsWith("//") &&
    !value.includes("\\") &&
    !value.includes("..") &&
    value.length <= 300
  );
}

export async function POST(request: NextRequest) {
  const expected = process.env.REVALIDATE_TOKEN;
  if (!expected) {
    return new NextResponse(null, { status: 503 });
  }

  // Same answer for a missing and a wrong token, so this cannot be used to probe for the feature.
  if (request.headers.get("x-revalidate-token") !== expected) {
    return new NextResponse(null, { status: 401 });
  }

  let paths: unknown;
  let tags: unknown;
  try {
    ({ paths, tags } = (await request.json()) as { paths?: unknown; tags?: unknown });
  } catch {
    return new NextResponse(null, { status: 400 });
  }

  if (!Array.isArray(paths) || paths.length === 0 || paths.length > MAX_PATHS || !paths.every(isSafePath)) {
    return new NextResponse(null, { status: 400 });
  }

  for (const path of paths) {
    revalidatePath(path);
  }

  /* Tags are optional, so an older staff deployment that sends only paths keeps working — the two
     websites deploy independently and one is routinely newer than the other.

     Unknown tags are ignored rather than refused, for the same reason: a newer staff build naming a
     tag this one has not heard of should not fail the whole call and leave the paths unrefreshed. */
  if (Array.isArray(tags)) {
    for (const tag of tags) {
      if (typeof tag === "string" && ALLOWED_TAGS.has(tag)) {
        /* `{ expire: 0 }` means expire now. Next 16 requires a cache-life profile as the second
           argument; passing a named profile such as "max" would set a lifetime rather than end one,
           which is the opposite of what a staff member who just pressed Save needs.

           `updateTag` is the other way to expire immediately and is not used here: Next documents it
           for Server Actions, and this is a Route Handler. */
        revalidateTag(tag, { expire: 0 });
      }
    }
  }

  return new NextResponse(null, { status: 204 });
}
