import { LocalityCombobox } from "@/components/LocalityCombobox";
import { UseMyLocationButton } from "@/components/UseMyLocationButton";
import type { RawListingParams } from "@/lib/listing-criteria";
import type { Category, SearchCriteria } from "@/lib/types";

type Props = {
  criteria: SearchCriteria;
  categories: Category[];
  /** The name of the area already filtered on, so the picker can show it. Null when there is none. */
  localityName: string | null;
  /** Where the form submits. `/search` by default; `/listings` for the all-listings page. */
  action?: string;
  /** The keyword box and its Search button. Off on `/listings`, which is not a keyword search. */
  showKeyword?: boolean;
  /** The current query string, so "use my location" can keep every other filter. */
  raw?: RawListingParams;
};

const fieldClass =
  "w-full rounded-lg border border-line bg-white px-3 py-2.5 text-base text-ink outline-none focus:border-brand-700 focus:ring-2 focus:ring-brand-100";

const labelClass = "block text-xs font-black tracking-[0.12em] text-muted uppercase";

/**
 * How far out to look, once there is a point to measure from.
 *
 * The API clamps `radiusKm` to 0.1–50 and refuses it outright without coordinates, so these are
 * values it will accept and the control only appears when it can be submitted.
 */
const RADIUS_CHOICES = [1, 2, 5, 10, 25, 50];

/**
 * Keyword and filter controls, shared by `/search` and `/listings`.
 *
 * A plain GET form, so every filter ends up in the URL (shareable, bookmarkable, and readable by
 * the server component that renders the results). It needs no client-side JavaScript to work.
 *
 * <b>Distance is the only sort offered.</b> Nearest-first is the one ordering this directory can
 * justify from data it actually holds: there is no rating, no popularity score and no useful
 * recency on a business listing, and an alphabetical list is not a ranking of anything. The other
 * orderings the API still accepts (`relevance`, `name`) remain its own defaults — relevance for a
 * keyword search, name for a plain browse — so an older link carrying `sort=name` keeps working;
 * they are simply not presented as a choice.
 */
export function SearchFilters({
  criteria,
  categories,
  localityName,
  action = "/search",
  showKeyword = true,
  raw = {},
}: Props) {
  /* Sorting by distance needs a point to measure from. The URL carries one after "use my current
     location"; choosing an area gives one too, because both pages swap the area for its own
     centre. Either way the option belongs in the list -- offering it without a point would just
     earn a 400 from the API. */
  const hasOwnCoordinates = criteria.lat !== undefined && criteria.lng !== undefined;
  const canSortByDistance = hasOwnCoordinates || criteria.locality !== undefined;

  /* An area with no sort chosen is already ordered by distance, so the control has to say so.
     Showing "Best match" over a list that is plainly nearest-first reads as a bug. */
  const effectiveSort = criteria.sort ?? (criteria.locality !== undefined ? "distance" : "");

  /* The radius is a real filter -- it hides businesses further out -- so it is offered only with
     the visitor's own coordinates, which is the one case where the API will accept it. An area
     centre reaches the API as `lat`/`lng` but is not in this form's URL, so a radius chosen
     against it could not survive the next submission. */
  const columns = 2 + (hasOwnCoordinates ? 1 : 0) + (canSortByDistance ? 1 : 0);
  const gridClass =
    columns === 4 ? "sm:grid-cols-2 lg:grid-cols-4"
    : columns === 3 ? "sm:grid-cols-3"
    : "sm:grid-cols-2";

  return (
    <form
      method="GET"
      action={action}
      className="rounded-2xl border border-line bg-white p-4 shadow-[0_8px_28px_#002a3412] sm:p-5"
    >
      {/* Changing a filter starts again at the first page. */}
      <input type="hidden" name="page" value="1" />
      {hasOwnCoordinates ? (
        <>
          <input type="hidden" name="lat" value={criteria.lat} />
          <input type="hidden" name="lng" value={criteria.lng} />
        </>
      ) : null}
      {showKeyword ? (
        <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
          <div>
            <label htmlFor="search-q" className="sr-only">
              Business, service or keyword
            </label>
            <input
              id="search-q"
              name="q"
              type="search"
              defaultValue={criteria.q ?? ""}
              placeholder="Business name, service or keyword"
              autoComplete="off"
              className={fieldClass}
            />
          </div>
          <button
            type="submit"
            className="cursor-pointer rounded-full bg-brand-700 px-7 py-2.5 text-base font-extrabold text-white hover:bg-brand-800"
          >
            Search
          </button>
        </div>
      ) : null}

      <div className={`grid gap-4 ${showKeyword ? "mt-4" : ""} ${gridClass}`}>
        <div>
          <label htmlFor="search-category" className={labelClass}>
            Category
          </label>
          <select
            id="search-category"
            name="category"
            defaultValue={criteria.category ?? ""}
            className={`mt-1.5 ${fieldClass}`}
          >
            {/* Not just "no filter chosen": picking this and searching lists every business on the
                site, which is a thing people want to do and had no way to ask for. */}
            <option value="">All &mdash; every business on Hyderabad Links</option>
            {categories.map((parent) => (
              <optgroup key={parent.slug} label={parent.name}>
                <option value={parent.slug}>All {parent.name.toLowerCase()}</option>
                {parent.children.map((child) => (
                  <option key={child.slug} value={child.slug}>
                    {child.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>

        {/*
          The one client-side island in this form. It submits the chosen locality's slug in a hidden
          field, so the form stays a plain GET form and every filter still ends up in the URL.
        */}
        <LocalityCombobox
          name="locality"
          labelClassName={labelClass}
          initialSlug={criteria.locality ?? undefined}
          initialName={localityName ?? undefined}
        />

        {hasOwnCoordinates ? (
          <div>
            <label htmlFor="search-radius" className={labelClass}>
              Distance
            </label>
            <select
              id="search-radius"
              name="radiusKm"
              defaultValue={criteria.radiusKm !== undefined ? String(criteria.radiusKm) : ""}
              className={`mt-1.5 ${fieldClass}`}
            >
              <option value="">Any distance</option>
              {RADIUS_CHOICES.map((km) => (
                <option key={km} value={km}>
                  Within {km} km
                </option>
              ))}
            </select>
          </div>
        ) : null}

        {canSortByDistance ? (
          <div>
            <label htmlFor="search-sort" className={labelClass}>
              Sort by
            </label>
            <select id="search-sort" name="sort" defaultValue={effectiveSort} className={`mt-1.5 ${fieldClass}`}>
              <option value="">{showKeyword ? "Best match" : "Default order"}</option>
              <option value="distance">Distance (Nearest First)</option>
            </select>
          </div>
        ) : null}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3.5">
        {/* Without a point to measure from there is nothing to sort by distance, so the offer to
            provide one takes the sort control's place. It navigates with the filters already in the
            URL, which is why it sits outside the fields above rather than pretending to be one. */}
        {hasOwnCoordinates ? (
          <p className="text-sm text-neutral-500">Distances are measured from your location.</p>
        ) : (
          <UseMyLocationButton basePath={action} params={raw} />
        )}
        {!showKeyword ? (
          <button
            type="submit"
            className="cursor-pointer rounded-full bg-brand-700 px-7 py-2.5 text-base font-extrabold text-white hover:bg-brand-800"
          >
            Apply
          </button>
        ) : null}
      </div>
    </form>
  );
}
