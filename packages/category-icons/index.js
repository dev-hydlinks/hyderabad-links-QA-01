/**
 * The icons a category may wear, as data.
 *
 * Every shape is drawn on a 24x24 grid, stroke-only, with no fill and no colour of its own, so one
 * icon works on the homepage card, in a dark sidebar and in the staff picker without a variant.
 *
 * Keys carry their Lucide name where there is one. That is not decoration: it means the stored
 * value survives a later move to the real icon package, because `icon_key = 'graduation-cap'`
 * already names the icon it would resolve to.
 *
 * `group` only orders the picker. It is not stored anywhere and may be changed freely.
 */

/** @type {import("./index.d.ts").CategoryIcon[]} */
export const CATEGORY_ICONS = [
  // ---- the seventeen that were already drawn, now named rather than keyed by one category -------
  {
    key: "wrench",
    label: "Spanner",
    group: "Trades",
    shapes: [
      { kind: "circle", cx: 8, cy: 8, r: 3.2 },
      { kind: "path", d: "m10.3 10.3 8.7 8.7" },
    ],
  },
  {
    key: "utensils",
    label: "Cutlery",
    group: "Food and drink",
    shapes: [
      { kind: "path", d: "M7 3v6a2 2 0 0 0 4 0V3" },
      { kind: "path", d: "M9 11v10" },
      { kind: "path", d: "M16.5 21V3c2.2 1.8 2.2 6.2 0 8" },
    ],
  },
  {
    key: "circle-plus",
    label: "Medical cross",
    group: "Health",
    shapes: [
      { kind: "circle", cx: 12, cy: 12, r: 8.5 },
      { kind: "path", d: "M12 8v8M8 12h8" },
    ],
  },
  {
    key: "scissors",
    label: "Scissors",
    group: "Personal care",
    shapes: [
      { kind: "circle", cx: 7, cy: 18, r: 2.5 },
      { kind: "circle", cx: 17, cy: 18, r: 2.5 },
      { kind: "path", d: "M8.8 16.2 18 4M15.2 16.2 6 4" },
    ],
  },
  {
    key: "graduation-cap",
    label: "Graduation cap",
    group: "Education",
    shapes: [
      { kind: "path", d: "M12 5 2.5 9.5 12 14l9.5-4.5L12 5Z" },
      { kind: "path", d: "M6.5 11.8V16c0 1.7 2.5 3 5.5 3s5.5-1.3 5.5-3v-4.2" },
    ],
  },
  {
    key: "car",
    label: "Car",
    group: "Transport",
    shapes: [
      { kind: "path", d: "M3 16v-4l1.8-4.5h14.4L21 12v4Z" },
      { kind: "circle", cx: 7.5, cy: 16.5, r: 1.8 },
      { kind: "circle", cx: 16.5, cy: 16.5, r: 1.8 },
    ],
  },
  {
    key: "home",
    label: "House",
    group: "Property",
    shapes: [{ kind: "path", d: "M3.5 10.5 12 4l8.5 6.5V20h-17Z" }],
  },
  {
    key: "ruler",
    label: "Ruler",
    group: "Trades",
    shapes: [
      { kind: "rect", x: 3, y: 8, width: 18, height: 8, rx: 1.5 },
      { kind: "path", d: "M7.5 8v3M12 8v3M16.5 8v3" },
    ],
  },
  {
    key: "rings",
    label: "Wedding rings",
    group: "Events",
    shapes: [
      { kind: "circle", cx: 9, cy: 14, r: 5 },
      { kind: "circle", cx: 15, cy: 14, r: 5 },
    ],
  },
  {
    key: "shopping-bag",
    label: "Shopping bag",
    group: "Shops",
    shapes: [
      { kind: "path", d: "M5 8h14l-1 12H6Z" },
      { kind: "path", d: "M9 8V6a3 3 0 0 1 6 0v2" },
    ],
  },
  {
    key: "briefcase",
    label: "Briefcase",
    group: "Business",
    shapes: [
      { kind: "rect", x: 3, y: 8, width: 18, height: 11, rx: 2 },
      { kind: "path", d: "M9 8V6.5A1.5 1.5 0 0 1 10.5 5h3A1.5 1.5 0 0 1 15 6.5V8" },
    ],
  },
  {
    key: "laptop",
    label: "Laptop",
    group: "Technology",
    shapes: [
      { kind: "rect", x: 3, y: 5, width: 18, height: 11, rx: 2 },
      { kind: "path", d: "M9 20h6M12 16v4" },
    ],
  },
  {
    key: "send",
    label: "Paper plane",
    group: "Travel",
    shapes: [{ kind: "path", d: "M21 12 3 19l4-7-4-7Z" }],
  },
  {
    key: "paw-print",
    label: "Paw print",
    group: "Pets",
    shapes: [
      { kind: "circle", cx: 8, cy: 8, r: 1.8 },
      { kind: "circle", cx: 12, cy: 6.5, r: 1.8 },
      { kind: "circle", cx: 16, cy: 8, r: 1.8 },
      {
        kind: "path",
        d: "M12 11c-3 0-5 2.2-5 4.6 0 1.7 1.3 2.9 3 2.9h4c1.7 0 3-1.2 3-2.9C17 13.2 15 11 12 11Z",
      },
    ],
  },
  {
    key: "clipboard",
    label: "Clipboard",
    group: "Business",
    shapes: [
      { kind: "rect", x: 5, y: 4, width: 14, height: 17, rx: 2 },
      { kind: "path", d: "M9.5 4h5v2.5h-5Z" },
      { kind: "path", d: "M8.5 11h7M8.5 15h5" },
    ],
  },
  {
    key: "dumbbell",
    label: "Dumbbell",
    group: "Fitness",
    shapes: [{ kind: "path", d: "M4 9v6M7 7v10M17 7v10M20 9v6M7 12h10" }],
  },
  {
    key: "truck",
    label: "Lorry",
    group: "Transport",
    shapes: [
      { kind: "path", d: "M3 16V7h11v9" },
      { kind: "path", d: "M14 11h4l3 3v2h-7" },
      { kind: "circle", cx: 7, cy: 17.5, r: 1.8 },
      { kind: "circle", cx: 17, cy: 17.5, r: 1.8 },
    ],
  },

  // ---- added so that choosing is a real choice -------------------------------------------------
  {
    key: "building",
    label: "Office block",
    group: "Business",
    shapes: [
      { kind: "rect", x: 5, y: 3, width: 14, height: 18, rx: 1.5 },
      { kind: "path", d: "M9 7h2M13 7h2M9 11h2M13 11h2" },
      { kind: "path", d: "M10 21v-3h4v3" },
    ],
  },
  {
    key: "store",
    label: "Shopfront",
    group: "Shops",
    shapes: [
      { kind: "path", d: "M4 10v9h16v-9" },
      { kind: "path", d: "M3 10 5 5h14l2 5Z" },
      { kind: "path", d: "M9.5 19v-5h5v5" },
    ],
  },
  {
    key: "camera",
    label: "Camera",
    group: "Media",
    shapes: [
      { kind: "rect", x: 3, y: 7, width: 18, height: 13, rx: 2 },
      { kind: "path", d: "M8.5 7 10 4h4l1.5 3" },
      { kind: "circle", cx: 12, cy: 13.5, r: 3.2 },
    ],
  },
  {
    key: "music",
    label: "Music notes",
    group: "Media",
    shapes: [
      { kind: "circle", cx: 7, cy: 17.5, r: 2.5 },
      { kind: "circle", cx: 17, cy: 15.5, r: 2.5 },
      { kind: "path", d: "M9.5 17.5V6l10-2v11.5" },
    ],
  },
  {
    key: "book-open",
    label: "Open book",
    group: "Education",
    shapes: [
      { kind: "path", d: "M12 7.5S10 5.5 3.5 5.5V19C10 19 12 21 12 21s2-2 8.5-2V5.5C14 5.5 12 7.5 12 7.5Z" },
      { kind: "path", d: "M12 7.5V21" },
    ],
  },
  {
    key: "heart",
    label: "Heart",
    group: "Health",
    shapes: [
      {
        kind: "path",
        d: "M12 20.5S3.5 15 3.5 9.6A4.1 4.1 0 0 1 12 7.2a4.1 4.1 0 0 1 8.5 2.4c0 5.4-8.5 10.9-8.5 10.9Z",
      },
    ],
  },
  {
    key: "droplet",
    label: "Water drop",
    group: "Trades",
    shapes: [{ kind: "path", d: "M12 3.5 6.8 10.4a6.5 6.5 0 1 0 10.4 0Z" }],
  },
  {
    key: "plug",
    label: "Plug",
    group: "Trades",
    shapes: [
      { kind: "path", d: "M9 3v5M15 3v5" },
      { kind: "path", d: "M6.5 8h11v2.5a5.5 5.5 0 0 1-11 0Z" },
      { kind: "path", d: "M12 16v5" },
    ],
  },
  {
    key: "paintbrush",
    label: "Paintbrush",
    group: "Trades",
    shapes: [
      { kind: "path", d: "M5 20.5c0-2.5 1-3.5 2.5-4.5l9-9 2.5 2.5-9 9c-1 1.5-2 2.5-4.5 2.5Z" },
      { kind: "path", d: "M14.5 5 19 9.5" },
    ],
  },
  {
    key: "sofa",
    label: "Sofa",
    group: "Property",
    shapes: [
      { kind: "rect", x: 3, y: 11, width: 18, height: 7, rx: 2 },
      { kind: "path", d: "M6.5 11V8h11v3" },
      { kind: "path", d: "M6 18v2M18 18v2" },
    ],
  },
  {
    key: "key",
    label: "Key",
    group: "Property",
    shapes: [
      { kind: "circle", cx: 8, cy: 16, r: 3.5 },
      { kind: "path", d: "M10.5 13.5 20 4" },
      { kind: "path", d: "M16.5 7.5 19 10" },
    ],
  },
  {
    key: "landmark",
    label: "Columned building",
    group: "Business",
    shapes: [
      { kind: "path", d: "M3.5 9.5 12 4l8.5 5.5" },
      { kind: "path", d: "M5.5 9.5V19M18.5 9.5V19M10 9.5V19M14 9.5V19" },
      { kind: "path", d: "M3 19h18" },
    ],
  },
  {
    key: "scale",
    label: "Scales",
    group: "Business",
    shapes: [
      { kind: "path", d: "M12 4.5V20" },
      { kind: "path", d: "M7 20h10" },
      { kind: "path", d: "M4.5 8.5h15" },
      { kind: "path", d: "M4.5 8.5 2.5 13h4Z" },
      { kind: "path", d: "M19.5 8.5 17.5 13h4Z" },
    ],
  },
  {
    key: "shirt",
    label: "Shirt",
    group: "Shops",
    shapes: [
      { kind: "path", d: "M9 3 4 6.5 6.5 10 8 8.8V21h8V8.8L17.5 10 20 6.5 15 3" },
      { kind: "path", d: "M9 3a3 3 0 0 0 6 0" },
    ],
  },
  {
    key: "gift",
    label: "Gift box",
    group: "Events",
    shapes: [
      { kind: "rect", x: 3.5, y: 9, width: 17, height: 11, rx: 1.5 },
      { kind: "path", d: "M12 9v11" },
      { kind: "path", d: "M3.5 13.5h17" },
      { kind: "path", d: "M8.5 9A2.5 2.5 0 1 1 12 6.5 2.5 2.5 0 1 1 15.5 9" },
    ],
  },
  {
    key: "cake",
    label: "Cake",
    group: "Food and drink",
    shapes: [
      { kind: "rect", x: 3.5, y: 11, width: 17, height: 9, rx: 2 },
      { kind: "path", d: "M12 11V6.5" },
      { kind: "circle", cx: 12, cy: 4.8, r: 1.2 },
    ],
  },
  {
    key: "coffee",
    label: "Cup",
    group: "Food and drink",
    shapes: [
      { kind: "path", d: "M4.5 7h11v6.5a5.5 5.5 0 0 1-11 0Z" },
      { kind: "path", d: "M15.5 8.5h2a2.5 2.5 0 0 1 0 5h-2" },
      { kind: "path", d: "M4 20h12" },
    ],
  },
  {
    key: "smartphone",
    label: "Phone",
    group: "Technology",
    shapes: [
      { kind: "rect", x: 7, y: 2, width: 10, height: 20, rx: 2.5 },
      { kind: "path", d: "M11 18.5h2" },
    ],
  },
  {
    key: "shield",
    label: "Shield",
    group: "Business",
    shapes: [
      { kind: "path", d: "M12 3.5 4.5 6.5v5.2c0 4.3 3 7.6 7.5 8.8 4.5-1.2 7.5-4.5 7.5-8.8V6.5Z" },
    ],
  },
  {
    key: "leaf",
    label: "Leaf",
    group: "Personal care",
    shapes: [
      { kind: "path", d: "M20 4c0 9-6.5 14-16 14 0-9 6.5-14 16-14Z" },
      { kind: "path", d: "M4 20 14 10" },
    ],
  },
  {
    key: "sparkles",
    label: "Sparkles",
    group: "Personal care",
    shapes: [
      { kind: "path", d: "M12 3.5l1.8 4.7L18.5 10l-4.7 1.8L12 16.5l-1.8-4.7L5.5 10l4.7-1.8Z" },
      { kind: "path", d: "M18 16.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9Z" },
    ],
  },
  {
    key: "star",
    label: "Star",
    group: "Events",
    shapes: [
      { kind: "path", d: "M12 3.5l2.6 5.6 6.1.7-4.5 4.2 1.2 6-5.4-3-5.4 3 1.2-6L3.3 9.8l6.1-.7Z" },
    ],
  },
  {
    key: "sun",
    label: "Sun",
    group: "Travel",
    shapes: [
      { kind: "circle", cx: 12, cy: 12, r: 4 },
      {
        kind: "path",
        d: "M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M18.7 5.3l-1.4 1.4M6.7 17.3l-1.4 1.4",
      },
    ],
  },
];

/** Every key, in picker order. */
export const CATEGORY_ICON_KEYS = CATEGORY_ICONS.map((icon) => icon.key);

/**
 * The icon a category gets without anybody choosing one (S0042, widened in Phase 4).
 *
 * Every category in the reference seed is named here, parents and subcategories alike, so a card
 * is drawn from the category it is for rather than from whatever a staff member happened to pick
 * out of a grid. `scripts/check-category-icons.test.mjs` reads
 * `database/sqlserver/seeds/reference/R002_categories.sql` and fails if a seeded slug is missing,
 * which is what stops this list falling behind the tree.
 *
 * The seventeen top-level entries are also what S0042 backfilled into `categories.icon_key`, so
 * those rows and this map agree by construction; the test asserts that too.
 */
export const DEFAULT_ICON_BY_SLUG = {
  // ---- top level ------------------------------------------------------------------------------
  "home-services": "wrench",
  "restaurants-and-food": "utensils",
  healthcare: "circle-plus",
  "beauty-and-salons": "scissors",
  "education-and-training": "graduation-cap",
  automotive: "car",
  "real-estate": "home",
  "construction-and-interiors": "ruler",
  "events-and-weddings": "rings",
  shopping: "shopping-bag",
  "professional-services": "briefcase",
  "it-and-digital": "laptop",
  "travel-and-hotels": "send",
  pets: "paw-print",
  "business-services": "clipboard",
  "fitness-and-sports": "dumbbell",
  "movers-and-transport": "truck",

  // ---- home services ---------------------------------------------------------------------------
  plumbers: "droplet",
  electricians: "plug",
  carpenters: "wrench",
  painters: "paintbrush",
  "ac-repair-and-service": "plug",
  "pest-control": "leaf",
  "house-cleaning": "sparkles",
  "water-purifier-service": "droplet",
  "home-appliance-repair": "wrench",
  "cctv-installation": "shield",
  locksmiths: "key",

  // ---- restaurants and food --------------------------------------------------------------------
  restaurants: "utensils",
  "biryani-restaurants": "utensils",
  cafes: "coffee",
  bakeries: "cake",
  "catering-services": "utensils",
  "tiffin-services": "utensils",
  "sweet-shops": "cake",
  "fast-food": "utensils",
  "ice-cream-parlours": "cake",

  // ---- healthcare ------------------------------------------------------------------------------
  "general-physicians": "circle-plus",
  dentists: "circle-plus",
  "eye-clinics": "circle-plus",
  "skin-clinics": "sparkles",
  pediatricians: "heart",
  gynecologists: "heart",
  "orthopedic-doctors": "circle-plus",
  physiotherapists: "dumbbell",
  "diagnostic-labs": "droplet",
  hospitals: "building",
  pharmacies: "circle-plus",
  "ayurvedic-doctors": "leaf",
  psychologists: "heart",

  // ---- beauty and salons -----------------------------------------------------------------------
  "beauty-salons": "scissors",
  "mens-salons": "scissors",
  "unisex-salons": "scissors",
  spas: "sparkles",
  "bridal-makeup": "sparkles",

  // ---- education and training ------------------------------------------------------------------
  "home-tutors": "book-open",
  "coaching-centres": "graduation-cap",
  schools: "graduation-cap",
  preschools: "star",
  "computer-training-institutes": "laptop",
  "spoken-english-classes": "book-open",
  "music-classes": "music",
  "dance-classes": "music",
  "competitive-exam-coaching": "graduation-cap",
  "ielts-and-abroad-coaching": "send",

  // ---- automotive ------------------------------------------------------------------------------
  "car-repair-and-service": "car",
  "bike-repair-and-service": "car",
  "car-washing-and-detailing": "droplet",
  "driving-schools": "car",
  "tyre-dealers": "car",
  "battery-dealers": "plug",
  "car-accessories": "car",
  "towing-services": "truck",
  "car-dealers": "car",

  // ---- real estate -----------------------------------------------------------------------------
  "real-estate-agents": "home",
  "pg-and-hostels": "building",
  "builders-and-developers": "building",
  "plot-and-land-dealers": "ruler",
  "co-working-spaces": "briefcase",

  // ---- construction and interiors --------------------------------------------------------------
  "interior-designers": "sofa",
  architects: "ruler",
  "civil-contractors": "ruler",
  "building-materials": "building",
  "modular-kitchen-dealers": "home",
  "tiles-and-flooring": "ruler",
  "waterproofing-services": "droplet",
  "false-ceiling-contractors": "ruler",

  // ---- events and weddings ---------------------------------------------------------------------
  "wedding-planners": "rings",
  "event-organisers": "sparkles",
  photographers: "camera",
  videographers: "camera",
  "function-halls": "building",
  decorators: "sparkles",
  "djs-and-sound-systems": "music",
  "mehendi-artists": "paintbrush",
  "tent-houses": "sparkles",

  // ---- shopping --------------------------------------------------------------------------------
  "mobile-shops": "smartphone",
  "electronics-showrooms": "plug",
  "furniture-stores": "sofa",
  "clothing-stores": "shirt",
  "footwear-stores": "shopping-bag",
  "jewellery-shops": "sparkles",
  "supermarkets-and-groceries": "store",
  "stationery-shops": "book-open",
  "sports-shops": "dumbbell",
  "gift-shops": "gift",
  opticals: "sun",

  // ---- professional services -------------------------------------------------------------------
  "chartered-accountants": "clipboard",
  lawyers: "scale",
  "tax-consultants": "clipboard",
  "insurance-agents": "shield",
  "financial-advisors": "landmark",
  "notary-services": "clipboard",
  "company-registration-services": "briefcase",

  // ---- IT and digital --------------------------------------------------------------------------
  "web-designers": "laptop",
  "digital-marketing-agencies": "send",
  "software-companies": "laptop",
  "app-developers": "smartphone",
  "computer-repair": "laptop",
  "mobile-repair": "smartphone",

  // ---- travel and hotels -----------------------------------------------------------------------
  hotels: "building",
  resorts: "sun",
  lodges: "building",
  "travel-agents": "send",
  "tour-operators": "send",
  "visa-consultants": "send",

  // ---- pets ------------------------------------------------------------------------------------
  "veterinary-clinics": "paw-print",
  "pet-shops": "paw-print",
  "pet-grooming": "scissors",
  "pet-boarding": "paw-print",

  // ---- business services -----------------------------------------------------------------------
  "printing-services": "clipboard",
  "packaging-services": "gift",
  "office-supplies": "clipboard",
  "recruitment-agencies": "briefcase",
  "security-services": "shield",
  "housekeeping-services": "sparkles",
  "advertising-agencies": "send",

  // ---- fitness and sports ----------------------------------------------------------------------
  gyms: "dumbbell",
  "yoga-classes": "leaf",
  "zumba-and-aerobics": "music",
  "swimming-pools": "droplet",
  "cricket-coaching": "star",
  "badminton-academies": "star",
  "martial-arts-classes": "shield",
  "personal-trainers": "dumbbell",

  // ---- movers and transport --------------------------------------------------------------------
  "packers-and-movers": "truck",
  "courier-services": "send",
  "car-rental": "car",
  "taxi-services": "car",
  "tempo-and-mini-trucks": "truck",
  "bus-hire": "truck",
};

/**
 * The icon for a category nobody has named: a shopfront.
 *
 * Staff may add a category this file has never heard of, and before Phase 4 that card drew the
 * first letter of its name in a circle. A letter is legible but it is not an icon, and the row of
 * cards under the search box stopped looking like a set the moment one of them was a "D". A
 * shopfront is the one drawing that is true of every business in a directory, so it is the floor
 * rather than a placeholder.
 */
export const GENERIC_DEFAULT_ICON = "store";

/**
 * The shapes for a key, or null when nothing matches.
 *
 * Null is a normal answer, not a failure: a key stored by a newer deployment and removed from this
 * file later lands here, and the caller falls back rather than drawing an empty box.
 */
export function iconShapes(key) {
  if (!key) return null;
  const found = CATEGORY_ICONS.find((icon) => icon.key === key);
  return found ? found.shapes : null;
}

/**
 * The icon a category gets automatically: the one its slug is named with, else the shopfront.
 *
 * Never null, which is the point. "Automatic default icons for every category" means every
 * category, including one added next week.
 */
export function defaultIconFor(slug) {
  return DEFAULT_ICON_BY_SLUG[slug] ?? GENERIC_DEFAULT_ICON;
}

/**
 * The shapes for a category: the icon staff uploaded or chose, else its automatic default.
 *
 * `iconKey` is still honoured first, because S0042's rows are real and the "use the default" button
 * is how a category goes back to this. The null branch stays reachable only if the generic icon is
 * ever deleted from the registry, and the two renderers still draw a letter if it is.
 */
export function categoryIconShapes(iconKey, slug) {
  return iconShapes(iconKey) ?? iconShapes(defaultIconFor(slug));
}
