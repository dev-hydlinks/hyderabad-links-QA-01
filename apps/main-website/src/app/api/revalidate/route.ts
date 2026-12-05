import { revalidatePath, revalidateTag } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { CACHE_TAGS } from "@/lib/api";
import { DEFAULT_CITY } from "@/lib/brand";
import { legacy, localityPath } from "@/lib/urls";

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
 * so an open one would let a single call drop every cached fetch the site has. Adding one should be
 * a deliberate edit to `CACHE_TAGS` in src/lib/api.ts, which is also where the fetches that carry
 * them live — one list, so a tag cannot be sent that nothing reads or read that nothing sends.
 */
const ALLOWED_TAGS = new Set<string>(CACHE_TAGS);

/**
 * Every tag a public page could be stale because of.
 *
 * Sent alongside whatever paths the caller named, because the paths on their own are not enough:
 * `revalidatePath` re-renders a page and the re-render then reads the same still-valid shared
 * fetch. An older staff build that sends only paths therefore gets the tags anyway, which is the
 * point — the two websites deploy independently and one is routinely newer than the other, and the
 * staff site is frozen for this release.
 */
const PAGE_TAGS = CACHE_TAGS;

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

/**
 * The paths to refresh for one path the caller named: that path, and the city-first path it became.
 *
 * <b>Why a translation lives here.</b> The staff website asks to refresh `/areas/{locality}`
 * (`apps/staff-website/src/lib/revalidate.ts`), and that site is unchanged in this release — it
 * keeps its own URL builder, and `check-revalidate-paths.test.mjs` asserts every path it can send
 * is a route this site has, which is why the `/areas/**` route files survive as redirects. But a
 * redirect route holds no cached page, so refreshing it refreshes nothing a visitor sees. The page
 * is now at `/{city}/{locality}`, so that is refreshed too.
 *
 * <b>The limit, stated rather than hidden.</b> The staff site reads the slug *before* an edit, so
 * after a rename that changes the slug it asks for the old path — and nothing here can know the new
 * one. That page catches up within its ordinary 300-second window instead of at once. Every other
 * staff edit is still immediate.
 */
function pathsToRefresh(path: string): string[] {
  const areaPrefix = `${legacy.areasIndex}/`;
  if (!path.startsWith(areaPrefix)) {
    return [path];
  }

  // /areas/beeramguda -> /hyderabad/beeramguda, and /areas/beeramguda/restaurants likewise.
  const rest = path.slice(areaPrefix.length);
  if (rest === "" || rest.includes("?")) {
    return [path];
  }
  /* An empty segment -- a doubled or trailing slash -- is not a path this site serves, so it is
     passed through untranslated rather than turned into `/hyderabad//restaurants`. */
  const segments = rest.split("/");
  const locality = segments[0];
  if (!locality) {
    return [path];
  }
  const tail = segments.slice(1);
  if (tail.some((segment) => segment === "")) {
    return [path];
  }

  return [path, [localityPath(locality, DEFAULT_CITY), ...tail].join("/")];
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
    for (const target of pathsToRefresh(path)) {
      revalidatePath(target);
    }
  }

  /* The shared fetches, always. A page's own cache entry is not the only thing that can make it
     stale: the sitemap's contents, the indexing verdicts and the category tree are each one fetch
     shared by the whole site, and a path refresh leaves all three valid.

     Tags named by the caller are still honoured, and unknown ones are ignored rather than refused:
     a newer staff build naming a tag this one has not heard of must not fail the whole call and
     leave the paths unrefreshed. */
  const wanted = new Set<string>(PAGE_TAGS);
  if (Array.isArray(tags)) {
    for (const tag of tags) {
      if (typeof tag === "string" && ALLOWED_TAGS.has(tag)) {
        wanted.add(tag);
      }
    }
  }

  for (const tag of wanted) {
    /* `{ expire: 0 }` means expire now. Next 16 requires a cache-life profile as the second
       argument; passing a named profile such as "max" would set a lifetime rather than end one,
       which is the opposite of what a staff member who just pressed Save needs.

       `updateTag` is the other way to expire immediately and is not used here: Next documents it
       for Server Actions, and this is a Route Handler. */
    revalidateTag(tag, { expire: 0 });
  }

  return new NextResponse(null, { status: 204 });
}
