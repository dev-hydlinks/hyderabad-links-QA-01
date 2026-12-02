// Run with `npm run test:web`. Node's own test runner and type stripping; see
// request-timeout.test.mts for why these files are `.mts`.
//
// **What this file is defending.** A blog post published in the staff panel has to be on the public
// index on the next request. It was not: the list read was cached for ten minutes, publishing was
// supposed to invalidate that cache through `/api/revalidate`, and when the invalidation did not
// take effect the index said "Nothing here yet" while the API was already serving the post.
// Measured on QA: published 07:51:27Z, listed 08:02:46Z.
//
// So there are two halves here, and they prove different things:
//
//  1. **The init object.** Caching is Next's decision, made from what we hand `fetch`. Outside Next
//     there is no data cache at all, so "two calls made two requests" would pass even with a
//     ten-minute window — it would prove nothing. What can be proved anywhere is the instruction:
//     the blog reads must say `cache: "no-store"` and must not carry a `next.revalidate` window.
//     That is asserted against a stubbed `fetch`, alongside a read that is still cached, so the
//     test fails if the two cases ever collapse into one.
//  2. **The behaviour**, against a real HTTP server standing in for the API: a post that appears
//     between two reads is returned by the second, and one withdrawn between two reads is not.

import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { registerHooks } from "node:module";

/* `api.ts` imports its neighbours the way the rest of the app does -- `"./api-base"`, no extension
   -- which the bundler resolves and Node does not. Rather than add `.ts` extensions across the
   module (which would need `allowImportingTsExtensions` for the whole app, the change
   request-timeout.test.mts deliberately avoided), the gap is closed here, for this process only:
   if a relative specifier does not resolve, try it again with `.ts`. Nothing outside this test
   file is affected, and the module under test stays exactly as the app ships it. */
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith("./") || specifier.startsWith("../")) {
      try {
        return next(specifier, context);
      } catch {
        return next(`${specifier}.ts`, context);
      }
    }
    return next(specifier, context);
  },
});

type Post = { slug: string; title: string; bodyMarkdown: string };

/** Posts the fake API is currently publishing. Mutated mid-test to stand for a staff action. */
let published: Post[] = [];
/** One entry per request the fake API received, so a cached read would be visible as a gap. */
const requests: string[] = [];

const server: Server = createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://localhost");
  requests.push(url.pathname + url.search);

  const single = url.pathname.match(/^\/api\/v1\/public\/blog\/(.+)$/);
  if (single) {
    const post = published.find((candidate) => candidate.slug === decodeURIComponent(single[1]!));
    if (!post) {
      // What the real API answers for a draft, and for a post that does not exist. The page turns
      // both into a 404, which is the point: being unpublished must not be distinguishable.
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ id: 1, publishedAt: "2026-12-02T07:51:27Z", status: "published", ...post }));
    return;
  }

  if (url.pathname === "/api/v1/public/blog") {
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(
      JSON.stringify({
        items: published.map((post, index) => ({
          id: index + 1,
          slug: post.slug,
          title: post.title,
          excerpt: null,
          coverImageUrl: null,
          authorName: "Staff",
          publishedAt: "2026-12-02T07:51:27Z",
          status: "published",
        })),
        page: 1,
        totalPages: published.length === 0 ? 0 : 1,
        total: published.length,
      }),
    );
    return;
  }

  response.writeHead(404).end();
});

server.listen(0);
await once(server, "listening");
const address = server.address();
if (address === null || typeof address === "string") throw new Error("no port");

/* Set before the import, because api-base.ts reads the variable once at module load. A later
   assignment would be read by nothing. */
process.env.API_BASE_URL = `http://127.0.0.1:${address.port}`;
const { getBlogPage, getBlogPost, getCategories } = await import("./api.ts");

test.after(async () => {
  server.closeAllConnections();
  server.close();
  await once(server, "close");
});

// ----------------------------------------------------------------- 1. what we tell Next to do
/** Captures the init of every fetch and answers with the given body. Restores the real fetch. */
async function captureInit(body: unknown, run: () => Promise<unknown>): Promise<RequestInit[]> {
  const real = globalThis.fetch;
  const seen: RequestInit[] = [];
  globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
    seen.push(init ?? {});
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof globalThis.fetch;

  try {
    await run();
  } finally {
    globalThis.fetch = real;
  }
  return seen;
}

/** `next` is Next's augmentation of RequestInit; it does not exist on the standard type. */
function windowOf(init: RequestInit): number | undefined {
  return (init as { next?: { revalidate?: number } }).next?.revalidate;
}

test("the blog list is fetched with no-store and no revalidation window", async () => {
  const [init] = await captureInit({ items: [], page: 1, totalPages: 0, total: 0 }, () => getBlogPage(1));

  assert.ok(init, "getBlogPage must call fetch");
  assert.equal(init.cache, "no-store");
  /* The two are mutually exclusive, and a window left beside the no-store would be the bug coming
     back in a form that still looks fixed. */
  assert.equal(windowOf(init), undefined, "a no-store read must carry no revalidate window");
});

test("a single post is fetched the same way", async () => {
  const [init] = await captureInit(
    { id: 1, slug: "x", title: "X", bodyMarkdown: "X", status: "published" },
    () => getBlogPost("x"),
  );

  assert.ok(init);
  assert.equal(init.cache, "no-store");
  assert.equal(windowOf(init), undefined);
});

test("reads that are still cached have not been changed by this", async () => {
  /* The counterweight. If `getJson` ever stopped honouring a numeric window -- or started sending
     no-store for everything -- the two tests above would still pass and the site would lose every
     cache it has. The category tree is read on every page of the site; it must stay cached. */
  const [init] = await captureInit([], () => getCategories());

  assert.ok(init);
  assert.equal(init.cache, undefined, "a cached read must not be no-store");
  assert.equal(typeof windowOf(init), "number");
  assert.ok(windowOf(init)! > 0);
});

// ----------------------------------------------------------------- 2. what actually happens
test("a post published between two reads is listed by the second", async () => {
  published = [];
  const before = await getBlogPage(1);
  assert.deepEqual(before?.items ?? [], [], "nothing is published yet");

  // The staff action, as far as the public site can tell: the API simply starts answering with it.
  published = [{ slug: "hello", title: "Hello", bodyMarkdown: "Hello" }];

  const after = await getBlogPage(1);
  assert.equal(after?.total, 1);
  assert.equal(after?.items[0]?.slug, "hello");
  assert.equal(after?.items[0]?.title, "Hello");
});

test("every read reaches the API, so there is no window to wait out", async () => {
  published = [{ slug: "hello", title: "Hello", bodyMarkdown: "Hello" }];
  const first = requests.length;

  await getBlogPage(1);
  await getBlogPage(1);
  await getBlogPage(1);

  // Three reads of the same URL in the same process: three requests, not one and two cache hits.
  assert.equal(requests.length - first, 3);
});

test("a post withdrawn between two reads is gone from the next one", async () => {
  published = [{ slug: "hello", title: "Hello", bodyMarkdown: "Hello" }];
  assert.equal((await getBlogPost("hello"))?.title, "Hello");
  assert.equal((await getBlogPage(1))?.total, 1);

  // Moved back to drafts. The API answers 404 for the post and stops listing it.
  published = [];

  // null is what the page turns into notFound(), so a withdrawn post stops being readable at once.
  assert.equal(await getBlogPost("hello"), null);
  assert.deepEqual((await getBlogPage(1))?.items, []);
});

test("an edit between two reads is the version the second read shows", async () => {
  published = [{ slug: "hello", title: "Hello", bodyMarkdown: "First draft" }];
  assert.equal((await getBlogPost("hello"))?.bodyMarkdown, "First draft");

  published = [{ slug: "hello", title: "Hello, corrected", bodyMarkdown: "Corrected" }];

  const post = await getBlogPost("hello");
  assert.equal(post?.bodyMarkdown, "Corrected");
  assert.equal(post?.title, "Hello, corrected");
});
