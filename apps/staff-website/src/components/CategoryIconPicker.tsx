import { CATEGORY_ICONS, DEFAULT_ICON_BY_SLUG } from "@hl/category-icons";
import { CategoryIconSwatch } from "@/components/CategoryIconSwatch";

/**
 * Choosing the icon on a category's homepage card (S0042).
 *
 * ## Why radio buttons and not a dropdown
 *
 * An icon is picked by looking at it. A `<select>` of forty names makes staff read the word
 * "paw-print" and imagine the drawing, which is how a category ends up wearing a scale because
 * somebody expected scales of justice and got a kitchen one. These are radios, so every option is
 * on screen with its drawing beside its name, and the one in force is the one already filled in.
 *
 * ## Why it needs no JavaScript
 *
 * It is a plain form inside a `<details>`: closed until staff open it, submitted by a button, and
 * handled by a server action. No client component, no state, nothing to hydrate — the same shape as
 * the scrolling-strip editor beside it. The cost is that the chosen icon is not previewed until
 * after Save, which is one page load away and is what the swatch at the top of the row shows.
 *
 * ## "No icon" is a real choice
 *
 * It clears the field, and the public site then falls back the way it always did: the icon the slug
 * historically had, then the category's first letter. It is not the same as choosing nothing, which
 * is why it is a radio of its own rather than an absent value.
 */

type Props = {
  categoryId: number;
  slug: string;
  name: string;
  iconKey: string | null;
  /** The server action. Bound to the id by the caller; reads `iconKey` from the form. */
  action: (formData: FormData) => void | Promise<void>;
};

export function CategoryIconPicker({ categoryId, slug, name, iconKey, action }: Props) {
  const fallback = DEFAULT_ICON_BY_SLUG[slug];

  return (
    <details>
      <summary className="btn btn-sm btn-outline-secondary">Change icon</summary>
      <form action={action} className="mt-3">
        <input type="hidden" name="id" value={categoryId} />

        <p className="text-muted font-size-12 mb-2">
          Shown on this category&apos;s card on the public homepage.
        </p>

        <div className="d-flex flex-wrap gap-2 mb-3">
          {/* Clearing comes first, because it is the only option whose effect is not visible in
              the grid: it hands the card back to the site's own fallback. */}
          <label
            className="d-flex align-items-center gap-2 border rounded px-2 py-1"
            style={{ cursor: "pointer" }}
          >
            <input
              type="radio"
              name="iconKey"
              value=""
              defaultChecked={iconKey === null}
              className="form-check-input mt-0"
            />
            <CategoryIconSwatch iconKey={null} slug={slug} name={name} />
            <span className="font-size-12">
              No icon
              {fallback ? <span className="text-muted"> (falls back to {fallback})</span> : null}
            </span>
          </label>

          {CATEGORY_ICONS.map((icon) => (
            <label
              key={icon.key}
              className="d-flex align-items-center gap-2 border rounded px-2 py-1"
              style={{ cursor: "pointer" }}
              title={icon.group}
            >
              <input
                type="radio"
                name="iconKey"
                value={icon.key}
                defaultChecked={iconKey === icon.key}
                className="form-check-input mt-0"
              />
              <CategoryIconSwatch iconKey={icon.key} slug={slug} name={name} />
              <span className="font-size-12">{icon.label}</span>
            </label>
          ))}
        </div>

        <button type="submit" className="btn btn-sm btn-primary">
          Save icon
        </button>
      </form>
    </details>
  );
}
