import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { resolvePath } from "@/lib/api";
import { legacy } from "@/lib/urls";

/**
 * `/areas/beeramguda` — the old area page, now a permanent redirect to `/hyderabad/beeramguda`.
 *
 * <b>The file has to stay even though it renders nothing.</b> Next.js prefers a literal segment
 * over a dynamic one, so `app/areas/` claims every path beneath it and the catch-all at
 * `app/[...path]/` never sees one. Deleting this would not hand `/areas/beeramguda` to the
 * resolver; it would 404 it, and with it every inbound link and bookmark the area pages have
 * collected.
 *
 * <b>`/areas` itself is not touched.</b> It is the A–Z index of every locality — a real page with
 * content of its own, in the sitemap, and it must never redirect. Only its detail routes moved.
 *
 * The resolver is asked rather than the new path being assembled here. That is not ceremony: a
 * retired area slug must land on the slug the area carries *now* in one hop, an area name that two
 * cities share has no correct answer and must 404 rather than be guessed at (decision D72), and a
 * word that was never an area must 404 rather than 308 to a page that then 404s. All three rules
 * already exist, once, in `UrlResolver`.
 */
type Props = { params: Promise<{ locality: string }> };

/** Nothing here is a destination, so nothing here asks to be indexed. */
export const metadata: Metadata = { robots: { index: false, follow: true } };

export default async function LegacyAreaPage({ params }: Props) {
  const { locality } = await params;
  const resolved = await resolvePath(legacy.areaPath(locality));

  if (resolved?.kind === "redirect" && resolved.target) {
    permanentRedirect(resolved.target);
  }

  /* Either the area does not resolve, or the API is unreachable and `resolvePath` returned null.
     404 in both cases: unlike the catch-all, there is no page here to be wrong about. The old
     address is retired, so "not found" is the worst this can be — never a wrong business. */
  notFound();
}
