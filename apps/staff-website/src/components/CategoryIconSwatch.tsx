import { categoryIconShapes, type IconShape } from "@hl/category-icons";

/**
 * One icon, drawn the same way the public site draws it.
 *
 * The shapes come from `@hl/category-icons`, which both sites import, so a picker here cannot
 * show staff something other than what a visitor sees. The four lines that turn a shape into an
 * element are written twice — once here and once in the public site's `CategoryIcon` — because the
 * package deliberately holds no React: that is what lets a test import it without a loader, and
 * what keeps the shapes usable from anywhere. Duplicating the renderer is the price, and it is four
 * lines that cannot drift in a way anyone would notice.
 */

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

type Props = {
  iconKey: string | null;
  /** The category's slug, so an unchosen icon shows the one the public site would fall back to. */
  slug: string;
  /** Shown when there is no icon at all: the letter a visitor would see. */
  name: string;
  size?: number;
};

export function CategoryIconSwatch({ iconKey, slug, name, size = 22 }: Props) {
  const shapes = categoryIconShapes(iconKey, slug);

  if (!shapes) {
    return (
      <span
        aria-hidden="true"
        className="d-inline-flex align-items-center justify-content-center fw-bold text-muted"
        style={{ width: size, height: size }}
      >
        {name.charAt(0)}
      </span>
    );
  }

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {shapes.map(shapeElement)}
    </svg>
  );
}
