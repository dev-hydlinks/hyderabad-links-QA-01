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
 * ## Three answers, in order
 *
 * 1. The icon staff chose.
 * 2. Failing that, the icon this slug has always had — so a category nobody has got to yet keeps
 *    the face visitors know.
 * 3. Failing that, the first letter of its name. Not a placeholder box: a letter reads as
 *    deliberate, and it is what an unlisted category has always shown.
 */

type Props = {
  slug: string;
  name: string;
  /** From the API. Undefined where a caller has no icon to pass; both mean "fall back". */
  iconKey?: string | null;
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

export function CategoryIcon({ slug, name, iconKey, className }: Props) {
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
