import type { Metadata } from "next";
import Link from "next/link";
import { PageHero } from "@/components/PageHero";
import { EmptyState } from "@/components/ui/EmptyState";
import { getBlogPage, getPageMeta, withPageMeta } from "@/lib/api";
import { absoluteUrl } from "@/lib/format";

/** `?page=` as a positive integer. Anything else, including junk and negatives, means page 1. */
function pageNumber(raw: string | undefined): number {
  const parsed = Number.parseInt(raw ?? "1", 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 1;
}

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const page = pageNumber((await searchParams).page);
  const applied = withPageMeta(
    {
      title: "Blog",
      description: "Guides to eating, shopping and getting things done in Hyderabad.",
    },
    await getPageMeta("static", "blog"),
  );

  /* <b>This did not read `searchParams` at all.</b> So every page of the index claimed the title
     "Blog", claimed `/blog` as its canonical URL, and asked to be indexed — three copies of one
     page as far as a crawler could tell, and no way to reach pages two and three through the
     canonical it was given.

     Page two is now its own canonical. Pointing it at `/blog` was the half of the original fix
     that was wrong: a canonical says two addresses are the same page, and page two of the index
     holds different posts. `noindex` below is what keeps it out of the results — that is the
     directive for the job — and `follow` keeps the crawler walking to the posts on it. */
  return {
    ...applied,
    title: page > 1 ? `${applied.title} - page ${page}` : applied.title,
    alternates: { canonical: absoluteUrl(page > 1 ? `/blog?page=${page}` : "/blog") },
    robots: applied.robots ?? (page > 1 ? { index: false, follow: true } : undefined),
  };
}

/* **No `revalidate` export, deliberately.** It said 3600 and read as "posts appear within the
   hour", which was both wrong and misleading: the page reads `searchParams`, so it already rendered
   per request, and the real delay was the ten-minute cache on the list fetch itself (`getBlogPage`,
   now `no-store`). Setting it again would be worse than useless — Next refuses a route that pairs a
   `revalidate` window with an uncached fetch, so the build would fail rather than go quietly stale.
   The list is read on every render; there is nothing left here to time. */

type Props = { searchParams: Promise<{ page?: string }> };

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
}

/**
 * The blog index.
 *
 * It exists for search: a listing page can rank for one business, while "where to eat in Madhapur"
 * is a question only an article answers. That is why the posts carry real dates and excerpts
 * rather than being a decorative strip on the homepage.
 */
export default async function BlogIndexPage({ searchParams }: Props) {
  const page = pageNumber((await searchParams).page);

  const result = await getBlogPage(page);

  return (
    <>
      <PageHero
        crumbs={[{ label: "Home", href: "/" }, { label: "Blog" }]}
        title="Blog"
        subtitle="Guides to eating, shopping and getting things done around the city."
      />

      <main className="mx-auto max-w-5xl px-5 py-10 sm:px-8">
      {!result || result.items.length === 0 ? (
        <div>
          <EmptyState mark="&#9998;" title="Nothing here yet">
            <p>The first post is on its way.</p>
          </EmptyState>
        </div>
      ) : (
        <>
          <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {result.items.map((post) => (
              <li
                key={post.slug}
                className="overflow-hidden rounded-xl border border-line bg-white shadow-[0_8px_22px_#002a340b]"
              >
                <Link href={`/blog/${post.slug}`} className="group block">
                  {post.coverImageUrl ? (
                    <span className="relative block aspect-[16/10] overflow-hidden bg-brand-50">
                      {/* A plain `img` for the same reason as the listing shelves: a cover lives in
                          the media bucket, and the optimizer answers 400 for any host that is not
                          in `images.remotePatterns`. `absolute inset-0 size-full` is what `fill`
                          expanded to against this `relative` parent, so the 16/10 box, the crop and
                          the hover zoom are unchanged. A cover that fails to load leaves the tinted
                          box, which is what a post with no cover shows today. */}
                      {/* `alt=""` on purpose, not an omission. The whole card is one link whose
                          text is the post's title, two elements down; naming the image as well
                          would make a screen reader read the title twice and say nothing new. An
                          empty alt is the correct markup for an image that repeats its own
                          caption. */}
                      <img
                        src={post.coverImageUrl}
                        alt=""
                        loading="lazy"
                        className="absolute inset-0 size-full object-cover transition duration-300 group-hover:scale-105"
                      />
                    </span>
                  ) : null}
                  <span className="block p-5">
                    <span className="block text-[17px] leading-snug font-black text-ink group-hover:text-brand-700">
                      {post.title}
                    </span>
                    {post.excerpt ? (
                      <span className="mt-2 block text-sm leading-relaxed text-muted">{post.excerpt}</span>
                    ) : null}
                    <span className="mt-3 block text-xs text-muted">
                      {post.authorName}
                      {post.publishedAt ? ` · ${formatDate(post.publishedAt)}` : ""}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>

          {result.totalPages > 1 ? (
            <nav className="mt-10 flex items-center justify-between gap-4" aria-label="Blog pages">
              {/* Newer posts are the *lower* page number, so that link is rel="prev" and the older
                  one is rel="next". The pair tells a crawler the pages are one sequence rather
                  than three unrelated lists. */}
              {page > 1 ? (
                <Link
                  href={`/blog?page=${page - 1}`}
                  rel="prev"
                  className="font-bold text-brand-700 hover:underline"
                >
                  &larr; Newer
                </Link>
              ) : (
                <span />
              )}
              <span className="text-sm text-muted">
                Page {result.page} of {result.totalPages}
              </span>
              {page < result.totalPages ? (
                <Link
                  href={`/blog?page=${page + 1}`}
                  rel="next"
                  className="font-bold text-brand-700 hover:underline"
                >
                  Older &rarr;
                </Link>
              ) : (
                <span />
              )}
            </nav>
          ) : null}
        </>
      )}
      </main>
    </>
  );
}
