import { JsonLd } from "./JsonLd";
import { absoluteUrl } from "@/lib/format";
import type { Crumb } from "./PageHero";

/**
 * The `BreadcrumbList` for a page's trail.
 *
 * <b>Rendered by `PageHero`, not by each page, and that is the design.</b> Seventeen templates draw
 * a visible breadcrumb and until now not one of them emitted the structured data for it, so search
 * results showed a bare URL where they could have shown the path. Adding it to each page would have
 * meant seventeen copies of the same array, free to drift from the trail beside them — a crumb
 * renamed in the hero and not in the JSON-LD is a page telling a crawler something its own heading
 * contradicts. One component, one array, and the two cannot disagree.
 *
 * <b>The last crumb carries no `item`.</b> It is the page you are already on, which is why the hero
 * renders it as text rather than a link; schema.org allows the final element to be dropped for
 * exactly this case, and inventing a self-link would be the same small lie in another form.
 *
 * Nothing is emitted for a trail of fewer than two crumbs: a list with one element describes no
 * path, and `/` is the only page that has one.
 */
export function BreadcrumbJsonLd({ crumbs }: { crumbs: Crumb[] }) {
  if (crumbs.length < 2) {
    return null;
  }

  return (
    <JsonLd
      data={{
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        itemListElement: crumbs.map((crumb, index) => ({
          "@type": "ListItem",
          // Contiguous from 1, whatever the trail is: a gap makes the list invalid.
          position: index + 1,
          name: crumb.label,
          ...(crumb.href ? { item: absoluteUrl(crumb.href) } : {}),
        })),
      }}
    />
  );
}
