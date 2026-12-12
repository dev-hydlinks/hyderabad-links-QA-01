import type { ListingMedia } from "@/lib/types";

/**
 * The awards and certifications a business has added (S0041).
 *
 * A section of its own rather than part of the gallery, which is the whole point of the feature:
 * an FSSAI licence and a photo of the shop front answer different questions, and a certificate
 * dropped into a carousel of interiors reads as a badly framed photo. Each one carries the heading
 * its owner gave it, so a visitor can tell a licence from a trade-body membership without
 * enlarging the image.
 *
 * Plain &lt;img&gt; for the same reason `ListingGallery` uses one: the files live in object storage
 * under a host that differs per environment, and `width`/`height` come from the file itself, which
 * is what stops the page jumping about as they load.
 *
 * Nothing to show means nothing is rendered, which is the rule every panel on this page follows.
 * The API has already applied the plan's allowance — these come from
 * `dbo.listing_visible_media` — so a lapsed listing arrives here with an empty list rather than
 * with images this component has to decide about.
 */
export function ListingAwards({ awards, businessName }: { awards: ListingMedia[]; businessName: string }) {
  if (awards.length === 0) {
    return null;
  }

  return (
    <section className="rounded-xl border border-line bg-white p-5 shadow-[0_8px_22px_#002a340b]">
      <h2 className="text-sm font-black tracking-wide text-muted uppercase">Awards and certifications</h2>
      <ul className="mt-3 grid gap-4 sm:grid-cols-2">
        {awards.map((award) => (
          <li key={award.url} className="rounded-lg border border-line p-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- an owner upload of unknown size */}
            <img
              src={award.url}
              /* The heading is the alt text, because it is what the image is -- and it is also
                 printed below, which is why this is not repeated as "award image". */
              alt={award.label ?? `${businessName} award or certification`}
              width={award.width ?? undefined}
              height={award.height ?? undefined}
              className="h-40 w-full rounded bg-surface object-contain"
            />
            {award.label ? (
              <p className="mt-2 text-sm font-bold break-words text-ink">{award.label}</p>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
