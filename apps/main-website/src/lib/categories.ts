import type { Category, SearchCategory, SubCategory } from "./types";

export function toSearchCategories(tree: Category[]): SearchCategory[] {
  const children = tree.flatMap((p) =>
    p.children.map((c) => ({ slug: c.slug, name: c.name, terms: c.searchTerms, parentSlug: p.slug })),
  );
  const parents = tree.map((p) => ({ slug: p.slug, name: p.name, terms: [] as string[], parentSlug: null }));
  return [...children, ...parents];
}

/**
 * Shorter labels for the header bar only.
 *
 * The real names are what a category is called everywhere else — on its own page, in search, in the
 * admin screens — and they are long on purpose ("Construction and Interiors" says more than
 * "Interiors"). But seventeen of them, five words wide, will not share one row with a logo and an
 * account button at any screen size, and dropping some so the rest fit hides whole sections of the
 * directory behind "All categories".
 *
 * So the bar abbreviates rather than omits. Keyed by slug, so renaming a category's display name in
 * the admin screens does not silently change what the bar says; a category with no entry here falls
 * back to its full name, which is the right default for one that was added later.
 */
const NAV_SHORT_NAMES: Record<string, string> = {
  "home-services": "Home",
  "restaurants-and-food": "Food",
  healthcare: "Health",
  "beauty-and-salons": "Beauty",
  "education-and-training": "Education",
  automotive: "Auto",
  "real-estate": "Property",
  "construction-and-interiors": "Interiors",
  "events-and-weddings": "Events",
  "professional-services": "Professional",
  "it-and-digital": "IT",
  "travel-and-hotels": "Travel",
  "business-services": "Business",
  "fitness-and-sports": "Fitness",
  "movers-and-transport": "Movers",
};

/** What the header bar calls this category. The full name stays available for the accessible one. */
export function navLabel(category: { slug: string; name: string }): string {
  return NAV_SHORT_NAMES[category.slug] ?? category.name;
}

/*
 * `categoryPath` used to live here, taking a `{ slug, parentSlug }` pair because a subcategory's
 * page lived under its parent. It is in `lib/urls.ts` now and takes a slug and a city, because the
 * parent left the path at the city-first cutover: every tier sits one segment under the city, and
 * a caller that still had to supply a parent could supply the wrong one.
 */

/** Finds a category (parent or sub-category) by slug. */
export function findCategory(tree: Category[], slug: string): { slug: string; name: string } | null {
  for (const parent of tree) {
    if (parent.slug === slug) return { slug: parent.slug, name: parent.name };
    const child = parent.children.find((c) => c.slug === slug);
    if (child) return { slug: child.slug, name: child.name };
  }
  return null;
}

/** A top-level category by slug, with its subcategories. Null when the slug is not one. */
export function findTopCategory(tree: Category[], slug: string): Category | null {
  return tree.find((parent) => parent.slug === slug) ?? null;
}

/**
 * Resolves /food/cafes: the subcategory *and* the parent it is actually filed under.
 *
 * The parent is checked rather than ignored. `findCategory` above finds "cafes" wherever it sits,
 * which would let /shopping/cafes and /food/cafes both answer with the same page — two URLs for
 * one thing, which is the duplicate-content problem canonical tags exist to clean up after. Null
 * when the pair does not match, and the caller sends a 404.
 */
export function findSubCategory(
  tree: Category[],
  parentSlug: string,
  subSlug: string,
): { parent: Category; sub: SubCategory } | null {
  const parent = findTopCategory(tree, parentSlug);
  const sub = parent?.children.find((c) => c.slug === subSlug);
  return parent && sub ? { parent, sub } : null;
}

/**
 * A category only when the text *is* one — its name or one of its search terms, exactly.
 *
 * This replaced a resolver that also accepted partial matches, which is right for "did they mean a
 * category?" and wrong for "should I filter by one?". A business name that happens to contain a
 * category word was turned into a filter that hid the very business being looked for: searching
 * "Dental Delights" for a restaurant of that name matched the Dentists category and returned
 * nothing.
 *
 * Nothing is lost by being strict here. The API matches the typed text against category search
 * terms as well as business names and descriptions, so a partial like "plumb" still finds plumbers
 * — it just does it by searching rather than by silently narrowing.
 */
export function exactCategory(text: string, categories: SearchCategory[]): SearchCategory | null {
  const q = text.trim().toLowerCase();
  if (!q) return null;
  return (
    categories.find((c) => c.name.toLowerCase() === q) ??
    categories.find((c) => c.terms.some((t) => t.toLowerCase() === q)) ??
    null
  );
}


/**
 * A subcategory by its own slug alone, with the parent it is filed under.
 *
 * The city-first path no longer carries the parent — `/hyderabad/restaurants`, not
 * `/hyderabad/restaurants-and-food/restaurants` — so the parent is looked up rather than read from
 * the URL. That is strictly better than `findSubCategory` above, which checks a parent the visitor
 * typed: there is now one URL per subcategory and no pair to get wrong, and the breadcrumb says
 * what the database says rather than what somebody put in the address bar.
 *
 * Returns the first match. Slugs are unique across the whole taxonomy (decision D4) and
 * `dbo.url_slugs` refuses a duplicate at write time, so there is never a second.
 */
export function findSubcategoryBySlug(
  tree: Category[],
  slug: string,
): { parent: Category; sub: SubCategory } | null {
  for (const parent of tree) {
    const sub = parent.children.find((c) => c.slug === slug);
    if (sub) return { parent, sub };
  }
  return null;
}
