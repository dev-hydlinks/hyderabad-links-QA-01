/** One SVG element of an icon, on a 24x24 grid. Stroke-only: no fill and no colour. */
export type IconShape =
  | { kind: "path"; d: string }
  | { kind: "circle"; cx: number; cy: number; r: number }
  | { kind: "rect"; x: number; y: number; width: number; height: number; rx: number };

export type CategoryIcon = {
  /** Stored in `categories.icon_key`. Named after its Lucide equivalent where one exists. */
  key: string;
  /** What staff read in the picker. */
  label: string;
  /** Orders the picker only; never stored. */
  group: string;
  shapes: IconShape[];
};

export const CATEGORY_ICONS: CategoryIcon[];
export const CATEGORY_ICON_KEYS: string[];
export const DEFAULT_ICON_BY_SLUG: Record<string, string>;
/** The icon for a category this file has never heard of. Always draws something. */
export const GENERIC_DEFAULT_ICON: string;

export function iconShapes(key: string | null | undefined): IconShape[] | null;
/** The automatic default for a slug. Never null: an unknown slug gets the generic icon. */
export function defaultIconFor(slug: string): string;
export function categoryIconShapes(
  iconKey: string | null | undefined,
  slug: string,
): IconShape[] | null;
