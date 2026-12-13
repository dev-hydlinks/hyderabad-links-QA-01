import { categoryIconShapes, type IconShape } from "@hl/category-icons";

/**
 * The icon on a category.
 *
 * ## Why the shapes are not in this file any more
 *
 * They were: seventeen inline SVGs keyed by category slug, which meant the icon on the homepage was
 * a fact about the code and not about the category. Staff could choose which categories led the
 * homepage but not what any of them looked like, and adding a category left a letter in a circle
 * until somebody opened an editor and drew something.
 *
 * S0042 moved that choice into `categories.icon_key`, and the shapes into
 * `@hl/category-icons` — a workspace package rather than a file here, because the staff panel's
 * picker has to draw the same forty icons to be worth using. Nothing about how they look changed:
 * the same seventeen drawings, now named, and the migration gave each of those categories its own
 * name so the page is identical the moment it ran.
 *
 * ## Four answers, in order
 *
 * 1. The image staff uploaded for this category (S0047). A file beats a drawing: somebody chose it
 *    for this one category, which is more than any of the drawings can claim.
 * 2. Failing that, the icon staff chose by name (S0042).
 * 3. Failing that, the automatic default for the slug — which every category in the directory has,
 *    and which a category added next week gets as a shopfront rather than as nothing.
 * 4. Failing that, the first letter of its name. Reachable only if the generic icon is deleted from
 *    the registry; kept because a letter reads as deliberate and an empty square does not.
 */

type Props = {
  slug: string;
  name: string;
  /** From the API. Undefined where a caller has no icon to pass; both mean "fall back". */
  iconKey?: string | null;
  /** The uploaded image's address, from the API. Undefined where a caller has none to pass. */
  iconUrl?: string | null;
  className?: string;
};

/** One shape as an SVG element. Stroke, colour and size come from the `svg` around it. */
function shapeElement(shape: IconShape, index: number) {
  switch (shape.kind) {
    case "path":
      return <path key={index} d={shape.d} />;
    case "circle":
      return <circle key={index} cx={shape.cx} cy={shape.cy} r={shape.r} />;
    case "rect":
      return (
        <rect
          key={index}
          x={shape.x}
          y={shape.y}
          width={shape.width}
          height={shape.height}
          rx={shape.rx}
        />
      );
  }
}

export function CategoryIcon({ slug, name, iconKey, iconUrl, className }: Props) {
  if (iconUrl) {
    /* A plain `img`, not `next/image`. The file is at most 100 KB -- smaller than the optimiser's
       own request would be worth -- and it is served from the media bucket with a year-long
       immutable cache header already on it. `object-contain` because an uploaded icon keeps the
       shape it was saved in; cropping somebody's logo to a square is not this component's call. */
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={iconUrl} alt="" aria-hidden="true" className={`${className ?? ""} object-contain`} />
    );
  }

  const shapes = categoryIconShapes(iconKey, slug);

  if (!shapes) {
    return (
      <span aria-hidden="true" className={className}>
        {name.charAt(0)}
      </span>
    );
  }

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      {shapes.map(shapeElement)}
    </svg>
  );
}
