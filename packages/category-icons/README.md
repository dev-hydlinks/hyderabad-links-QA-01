# @hl/category-icons

The set of icons a staff member can put on a category, and the shapes that draw them.

## Why this is a package

Two sites need the same shapes. The public homepage draws the icon on each popular-category card,
and the staff curation screen has to *show* staff what they are choosing — a picker that lists
`graduation-cap` as a word is not a picker. Before this package the shapes lived in one inline map
in the public site, which the staff site could not reach.

## Why it is plain JavaScript with a hand-written `.d.ts`

So that neither Next.js app needs a build-config change to import it. A TypeScript source in a
workspace package needs `transpilePackages`; published ESM with types beside it needs nothing. It is
also importable from `node --test` without a loader, which is how `scripts/check-category-icons.test.mjs`
checks it against the API's allow-list.

## Why shapes are data and not JSX

Same reason: the package holds no React, so it can be imported by a test, by a server component and
(if it ever matters) by the API's own tooling. Each site has a four-line renderer that turns a
shape into an SVG element. Nothing here is `dangerouslySetInnerHTML`.

## Adding an icon

1. Add an entry to `CATEGORY_ICONS` in `index.js` — a `key`, a `label` staff will read, and shapes
   drawn on a 24×24 grid, stroke-only, no fills and no colour. They inherit `currentColor`.
2. Add the key to `CategoryIcons.Keys` in `backend/BusinessDirectory.Api/Listings/CategoryIcons.cs`.
   The API refuses a key it does not know, so an icon that is only here cannot be saved.
3. Run `node --test scripts/check-category-icons.test.mjs`. It fails if the two lists disagree.

Keys are named after their [Lucide](https://lucide.dev) equivalents wherever one exists, so the set
can be swapped for the real icon package later without touching a single stored row.
