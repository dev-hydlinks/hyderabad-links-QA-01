import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { resolvePath } from "@/lib/api";
import { legacy } from "@/lib/urls";

/**
 * `/areas/beeramguda/restaurants` — the old area-plus-category page, now a permanent redirect to
 * `/hyderabad/beeramguda/restaurants`.
 *
 * Kept for the same reason as its parent: `app/areas/` is a literal segment, so the catch-all
 * never receives a path beneath it. See `app/areas/[locality]/page.tsx`.
 *
 * One behaviour worth naming. A *segment* or a *category* in the second position redirects up to
 * the city page for that tier rather than sideways to some locality's, because a locality page is
 * only ever narrowed by a subcategory (decision D70). The resolver decides that; this file only
 * carries out the answer.
 */
type Props = { params: Promise<{ locality: string; category: string }> };

export const metadata: Metadata = { robots: { index: false, follow: true } };

export default async function LegacyAreaCategoryPage({ params }: Props) {
  const { locality, category } = await params;
  const resolved = await resolvePath(legacy.areaCategoryPath(locality, category));

  if (resolved?.kind === "redirect" && resolved.target) {
    permanentRedirect(resolved.target);
  }

  notFound();
}
