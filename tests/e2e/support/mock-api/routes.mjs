/**
 * The mock API's route table: one entry per endpoint the websites call.
 *
 * A handler returns the body to send as JSON, or `{ status, body }` when the status matters, or
 * `null` to mean 404 (which is how the real API says "no such listing", and several pages depend
 * on telling that apart from a failure).
 *
 * Tokens are `mock-<realm>-<id>` and the realm is checked, so a site that sent an owner token to a
 * customer route would be caught here rather than quietly working. That is the one rule of the real
 * API this file reproduces, because it is cheap and because getting it wrong is a real bug.
 */

/** Issued by the sign-in routes and checked by `requireRealm`. Opaque to the websites. */
function issueTokens(realm, id) {
  return {
    accessToken: `mock-${realm}-${id}-access`,
    refreshToken: `mock-${realm}-${id}-refresh`,
    expiresInSeconds: 900,
  };
}

function requireRealm(ctx, realm) {
  const token = ctx.bearer;
  if (!token) return { status: 401, body: { detail: "No token was sent." } };
  if (!token.startsWith(`mock-${realm}-`)) {
    return { status: 403, body: { detail: `A ${realm} token is required; got ${token.split("-")[1]}.` } };
  }
  return null;
}

/**
 * One section of one of the signed-in owner's listings.
 *
 * Null for an id the owner does not hold, which the server turns into a 404 -- the same answer the
 * real API gives, and the same one another owner's listing gets. It is a lookup, not a rule: who
 * may see which listing is decided by the API and tested in live mode.
 */
function ownerSection(ctx, name) {
  const refused = requireRealm(ctx, "owner");
  if (refused) return refused;
  return ctx.state.ownerListingSections[ctx.params.id]?.[name] ?? null;
}

/**
 * The category names a slug covers: the category itself and everything beneath it.
 *
 * The platform's "listings in this category" screens pass a slug, and a listing row carries only
 * its category's name, so the two are joined here through the counts fixture -- which is the only
 * place the tree's slugs and names are written down together.
 */
function categoryNamesUnder(state, slug) {
  const names = new Set();
  const root = state.superAdminCategoryCounts.find((row) => row.slug === slug);
  if (!root) return names;
  names.add(root.name);
  for (const row of state.superAdminCategoryCounts) {
    if (row.parentSlug === slug) names.add(row.name);
  }
  return names;
}

/**
 * Whether a subscription row belongs under one of the screen's tabs.
 *
 * Every branch reads a field the row already carries. This is not the entitlement view being
 * reimplemented: the row states whether it is verified, when it runs out and what it last bought,
 * and the real API worked all of that out. Whether those values are *right* for a given database
 * is a live-mode question.
 */
function matchesPlanState(row, state) {
  switch (state) {
    case "verified":
      return row.verified;
    case "expiring":
      return row.verified && row.daysRemaining !== null && row.daysRemaining <= 30;
    case "lapsed":
      return !row.verified && row.subscribedPlanSlug !== "free";
    case "free":
      return row.subscribedPlanSlug === "free";
    default:
      return true;
  }
}

/** The dummy code every sign-in accepts, matching `Auth:DummyOtpEnabled` in development. */
export const MOCK_OTP = "123456";

const paged = (items, page = 1, pageSize = 20) => ({
  items: items.slice((page - 1) * pageSize, page * pageSize),
  page,
  pageSize,
  total: items.length,
  totalPages: Math.max(1, Math.ceil(items.length / pageSize)),
});

const number = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

/** Metres between two points, good enough to order results by distance. */
function distanceMetres(a, b) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const earthRadius = 6371000;
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * earthRadius * Math.asin(Math.sqrt(h)));
}

/**
 * Search, filter and order, in the order the real endpoint documents: a text match on the name and
 * the category, then the filters, then the sort.
 */
function search(state, query) {
  const q = (query.get("q") ?? "").trim().toLowerCase();
  const locality = query.get("locality");
  const category = query.get("category");
  const verified = query.get("verified");
  const lat = query.get("lat");
  const lng = query.get("lng");
  const sort = query.get("sort") ?? "relevance";
  const page = Math.max(1, number(query.get("page"), 1));
  const pageSize = Math.min(50, Math.max(1, number(query.get("pageSize"), 20)));

  let matches = state.listings.slice();
  if (q) {
    matches = matches.filter((listing) =>
      [listing.name, listing.categoryName, listing.localityName, listing.description ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }
  if (locality) matches = matches.filter((listing) => listing.localitySlug === locality);
  if (category) {
    matches = matches.filter(
      (listing) => listing.categorySlug === category || listing.parentCategorySlug === category,
    );
  }
  if (verified === "1" || verified === "true") matches = matches.filter((listing) => listing.isVerified);

  const origin = lat && lng ? { latitude: Number(lat), longitude: Number(lng) } : null;
  let cards = matches.map((listing) =>
    cardFor(listing, origin ? distanceMetres(origin, listing) : null),
  );
  if (sort === "name") cards.sort((a, b) => a.name.localeCompare(b.name));
  if (sort === "distance" && origin) cards.sort((a, b) => (a.distanceMetres ?? 0) - (b.distanceMetres ?? 0));

  return paged(cards, page, pageSize);
}

/** Kept here rather than imported from data.mjs so it reads from the live (resettable) state. */
function cardFor(listing, metres) {
  return {
    slug: listing.slug,
    name: listing.name,
    citySlug: listing.citySlug,
    localitySlug: listing.localitySlug,
    localityName: listing.localityName,
    categorySlug: listing.categorySlug,
    categoryName: listing.categoryName,
    distanceMetres: metres,
    addressLine: listing.addressLine,
    phonePrimary: listing.phonePrimary,
    phoneWhatsapp: listing.phoneWhatsapp,
    url: listing.url,
    logoUrl: listing.media.find((item) => item.kind === "logo")?.url ?? null,
    photoUrl: listing.media.find((item) => item.kind === "photo")?.url ?? null,
    isVerified: listing.isVerified,
  };
}

/**
 * Every route, as "METHOD /path/with/:params". Longest-literal wins is not needed: the patterns
 * below never overlap, because /listings/highlights has one segment where a listing address has
 * three.
 */
export const routes = {
  // ---- public directory ------------------------------------------------------------------------
  "GET /api/v1/public/segments": (ctx) => ctx.state.segments,
  "GET /api/v1/public/categories": (ctx) => ctx.state.categories,
  "GET /api/v1/public/plans": (ctx) => ctx.state.plans,
  "GET /api/v1/public/page-meta": (ctx) => ctx.state.pageMeta,
  "GET /api/v1/public/search-placeholders": (ctx) => ctx.state.searchPlaceholders,
  "GET /api/v1/public/homepage": (ctx) => ctx.state.homepageCuration,
  "GET /api/v1/public/sitemap": (ctx) => ctx.state.sitemap,

  "GET /api/v1/public/cities/:city/localities": (ctx) =>
    ctx.params.city === ctx.state.city.slug ? ctx.state.localities : null,

  "GET /api/v1/public/localities/search": (ctx) => {
    const q = (ctx.query.get("q") ?? "").toLowerCase();
    return ctx.state.localities
      .filter((locality) => locality.name.toLowerCase().includes(q))
      .map((locality) => ({
        slug: locality.slug,
        name: locality.name,
        cityName: ctx.state.city.name,
        state: "Telangana",
      }));
  },

  "GET /api/v1/public/localities/nearest": (ctx) => {
    const lat = Number(ctx.query.get("lat"));
    const lng = Number(ctx.query.get("lng"));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return { status: 400, body: { detail: "lat and lng are required." } };
    }
    const origin = { latitude: lat, longitude: lng };
    const nearest = ctx.state.localities
      .map((locality) => ({ locality, metres: distanceMetres(origin, locality) }))
      .sort((a, b) => a.metres - b.metres)[0];
    return {
      slug: nearest.locality.slug,
      name: nearest.locality.name,
      cityName: ctx.state.city.name,
      state: "Telangana",
      distanceMetres: nearest.metres,
    };
  },

  "GET /api/v1/public/listings/highlights": (ctx) => ctx.state.highlights,
  "GET /api/v1/public/listings/search": (ctx) => search(ctx.state, ctx.query),

  /*
   * A listing detail is addressed by its category path -- {parentCategory}/{category}/{slug} -- and
   * not by {city}/{locality}/{slug}. (CLAUDE.md still says the latter; only the reviews route below
   * works that way now.) The real endpoint looks the listing up by **slug alone** and ignores the
   * two category segments, leaving the website to redirect when the path is not the canonical one,
   * so this does the same: being stricter here would hide that behaviour rather than test it.
   */
  "GET /api/v1/public/listings/:parentCategory/:category/:slug": (ctx) =>
    ctx.state.listings.find((listing) => listing.slug === ctx.params.slug) ?? null,

  /* Reviews are still addressed by city and locality, which is why the slug is read positionally. */
  "GET /api/v1/public/listings/:city/:locality/:slug/reviews": (ctx) =>
    ctx.state.reviews[ctx.params.slug] ?? { average: null, count: 0, items: [] },

  "GET /api/v1/public/blog": (ctx) => paged(ctx.state.blogPosts.map(summarise), 1, 10),
  "GET /api/v1/public/blog/:slug": (ctx) =>
    ctx.state.blogPosts.find((post) => post.slug === ctx.params.slug) ?? null,

  // ---- owner sign-in and account ---------------------------------------------------------------
  "POST /api/v1/auth/owner/otp/request": () => ({ expiresInSeconds: 300, resendAfterSeconds: 30 }),
  "POST /api/v1/auth/owner/otp/verify": (ctx) =>
    ctx.body?.code === MOCK_OTP
      ? issueTokens("owner", ctx.state.owner.profile.id)
      : { status: 400, body: { detail: "That code is wrong or has expired." } },
  "POST /api/v1/auth/owner/refresh": (ctx) => issueTokens("owner", ctx.state.owner.profile.id),
  "POST /api/v1/auth/owner/logout": () => ({ status: 204 }),

  "GET /api/v1/me": (ctx) => requireRealm(ctx, "owner") ?? ctx.state.owner.profile,
  "GET /api/v1/me/overview": (ctx) => requireRealm(ctx, "owner") ?? ctx.state.owner.overview,
  "GET /api/v1/me/listings": (ctx) => requireRealm(ctx, "owner") ?? ctx.state.owner.listings,
  "GET /api/v1/me/listings/:id": (ctx) =>
    requireRealm(ctx, "owner") ??
    ctx.state.owner.listings.find((listing) => String(listing.id) === ctx.params.id) ??
    null,

  // ---- customer sign-in and account ------------------------------------------------------------
  "POST /api/v1/auth/customer/otp/request": () => ({ expiresInSeconds: 300, resendAfterSeconds: 30 }),
  "POST /api/v1/auth/customer/otp/verify": (ctx) =>
    ctx.body?.code === MOCK_OTP
      ? issueTokens("customer", ctx.state.customer.profile.id)
      : { status: 400, body: { detail: "That code is wrong or has expired." } },
  "POST /api/v1/auth/customer/refresh": (ctx) => issueTokens("customer", ctx.state.customer.profile.id),
  "POST /api/v1/auth/customer/logout": () => ({ status: 204 }),

  "GET /api/v1/customer": (ctx) => requireRealm(ctx, "customer") ?? ctx.state.customer.profile,
  "GET /api/v1/customer/favourites": (ctx) =>
    requireRealm(ctx, "customer") ?? ctx.state.customer.favourites,
  "GET /api/v1/customer/reviews": (ctx) => requireRealm(ctx, "customer") ?? ctx.state.customer.reviews,
  "PUT /api/v1/customer/profile": (ctx) => {
    const refused = requireRealm(ctx, "customer");
    if (refused) return refused;
    ctx.state.customer.profile.name = ctx.body?.name ?? null;
    ctx.state.customer.profile.email = ctx.body?.email ?? null;
    return { status: 204 };
  },
  "POST /api/v1/customer/favourites": (ctx) => requireRealm(ctx, "customer") ?? { status: 204 },
  "DELETE /api/v1/customer/favourites/:city/:locality/:slug": (ctx) => {
    const refused = requireRealm(ctx, "customer");
    if (refused) return refused;
    ctx.state.customer.favourites = ctx.state.customer.favourites.filter(
      (favourite) => !favourite.url.endsWith(`/${ctx.params.slug}`),
    );
    return { status: 204 };
  },

  // ---- staff sign-in ---------------------------------------------------------------------------
  // One sign-in for both surfaces, as the real API has. Which account signed in decides whether a
  // super-admin token comes back, which is exactly how the real one decides it (admins.manage).
  "POST /api/v1/auth/admin/login": (ctx) => {
    const email = String(ctx.body?.email ?? "").toLowerCase();
    const password = String(ctx.body?.password ?? "");
    const known = [ctx.state.admin.profile.email, ctx.state.superAdmin.profile.email].map((value) =>
      value.toLowerCase(),
    );
    if (!known.includes(email) || password.length < 8) {
      return { status: 401, body: { detail: "That email address and password do not match." } };
    }
    return { stage: "mfa", mfaToken: `mock-mfa-${email}`, expiresInSeconds: 300 };
  },

  "POST /api/v1/auth/admin/mfa/verify": (ctx) => {
    const token = ctx.bearer ?? "";
    if (!token.startsWith("mock-mfa-")) {
      return { status: 401, body: { detail: "Sign in again." } };
    }
    const email = token.slice("mock-mfa-".length);
    const code = String(ctx.body?.code ?? ctx.body?.recoveryCode ?? "");
    if (!/^\d{6}$/.test(code) && code.length < 8) {
      return { status: 401, body: { detail: "That code is wrong." } };
    }
    const isSuper = email === ctx.state.superAdmin.profile.email.toLowerCase();
    const tokens = issueTokens("admin", isSuper ? ctx.state.superAdmin.profile.id : ctx.state.admin.profile.id);
    return {
      ...tokens,
      superAdminAccessToken: isSuper ? `mock-super-${ctx.state.superAdmin.profile.id}-access` : null,
    };
  },

  "POST /api/v1/auth/admin/refresh": (ctx) => {
    const isSuper = String(ctx.body?.refreshToken ?? "").includes(`-${ctx.state.superAdmin.profile.id}-`);
    const tokens = issueTokens("admin", isSuper ? ctx.state.superAdmin.profile.id : ctx.state.admin.profile.id);
    return {
      ...tokens,
      superAdminAccessToken: isSuper ? `mock-super-${ctx.state.superAdmin.profile.id}-access` : null,
    };
  },

  "POST /api/v1/auth/admin/logout": () => ({ status: 204 }),

  // ---- admin (moderation) ----------------------------------------------------------------------
  "GET /api/v1/admin/me": (ctx) => requireRealm(ctx, "admin") ?? ctx.state.admin.profile,
  "GET /api/v1/admin/listings": (ctx) => {
    const refused = requireRealm(ctx, "admin");
    if (refused) return refused;
    const status = ctx.query.get("status") ?? "all";
    const rows =
      status === "all" ? ctx.state.admin.queue : ctx.state.admin.queue.filter((row) => row.status === status);
    return paged(rows, Math.max(1, number(ctx.query.get("page"), 1)), 20);
  },

  // ---- super admin -----------------------------------------------------------------------------
  "GET /api/v1/super-admin/me": (ctx) => requireRealm(ctx, "super") ?? ctx.state.superAdmin.profile,
  "GET /api/v1/super-admin/overview": (ctx) => requireRealm(ctx, "super") ?? ctx.state.superAdmin.overview,
  "GET /api/v1/super-admin/admins": (ctx) => requireRealm(ctx, "super") ?? ctx.state.superAdmin.admins,
  "GET /api/v1/super-admin/roles": (ctx) => requireRealm(ctx, "super") ?? ctx.state.superAdmin.roles,
  "GET /api/v1/super-admin/audit": (ctx) => requireRealm(ctx, "super") ?? ctx.state.superAdmin.audit,

  // ---- the owner's listing sections ------------------------------------------------------------
  /* Each of these is one lookup, and answers 404 for an id the signed-in owner does not hold --
     which is also what another owner's listing looks like from here, and what the real API does.
     Nothing in them decides who may see what: that is the API's job, and suites/api tests it. */
  "GET /api/v1/me/listings/:id/hours": (ctx) => ownerSection(ctx, "hours"),
  "GET /api/v1/me/listings/:id/faqs": (ctx) => ownerSection(ctx, "faqs"),
  "GET /api/v1/me/listings/:id/content": (ctx) => ownerSection(ctx, "content"),
  "GET /api/v1/me/listings/:id/attributes": (ctx) => ownerSection(ctx, "attributes"),
  "GET /api/v1/me/listings/:id/links": (ctx) => ownerSection(ctx, "links"),
  "GET /api/v1/me/listings/:id/media": (ctx) => ownerSection(ctx, "media"),
  "GET /api/v1/me/listings/:id/alerts": (ctx) => ownerSection(ctx, "alerts"),
  "GET /api/v1/me/listings/:id/subscription": (ctx) => ownerSection(ctx, "subscription"),

  "GET /api/v1/me/subscriptions": (ctx) => requireRealm(ctx, "owner") ?? ctx.state.ownerSubscriptions,

  "GET /api/v1/me/enquiries": (ctx) => {
    const refused = requireRealm(ctx, "owner");
    if (refused) return refused;
    const inbox = ctx.state.ownerEnquiries;
    const status = ctx.query.get("status");
    /* Filtering a list by a field each row carries. Nothing is being decided here -- the row says
       what its status is, and the screen asked for one. */
    const items = status && status !== "all" ? inbox.items.filter((row) => row.status === status) : inbox.items;
    const page = Math.max(1, number(ctx.query.get("page"), 1));
    return { ...paged(items, page, inbox.pageSize), newCount: inbox.newCount };
  },

  // ---- admin (moderation) ----------------------------------------------------------------------
  "GET /api/v1/admin/me/password": (ctx) => requireRealm(ctx, "admin") ?? ctx.state.staffPasswordState,

  "GET /api/v1/admin/listings/:id/alerts": (ctx) =>
    requireRealm(ctx, "admin") ?? ctx.state.staffListingAlerts[ctx.params.id] ?? null,
  "GET /api/v1/admin/listings/:id": (ctx) =>
    requireRealm(ctx, "admin") ?? ctx.state.adminListingDetails[ctx.params.id] ?? null,

  "GET /api/v1/admin/reviews": (ctx) => {
    const refused = requireRealm(ctx, "admin");
    if (refused) return refused;
    /* The fixture holds reviews waiting for a decision, so the other two tabs are empty rather
       than being handed pending rows under the wrong heading. What happens when one is approved
       is a moderation outcome, which belongs to the API and to live mode. */
    const status = ctx.query.get("status") ?? "pending";
    const items = status === "pending" ? ctx.state.adminReviews.items : [];
    return paged(items, Math.max(1, number(ctx.query.get("page"), 1)), 20);
  },

  "GET /api/v1/admin/reports": (ctx) => {
    const refused = requireRealm(ctx, "admin");
    if (refused) return refused;
    // As above: the fixture's report is open, so `actioned` and `dismissed` are empty.
    const status = ctx.query.get("status") ?? "open";
    const items = ctx.state.adminReports.items.filter((row) => row.status === status);
    return paged(items, Math.max(1, number(ctx.query.get("page"), 1)), 20);
  },

  "GET /api/v1/admin/suggestions": (ctx) => {
    const refused = requireRealm(ctx, "admin");
    if (refused) return refused;
    const status = ctx.query.get("status");
    return status && status !== "all"
      ? ctx.state.adminSuggestions.filter((row) => row.status === status)
      : ctx.state.adminSuggestions;
  },

  "GET /api/v1/admin/listing-changes": (ctx) => {
    const refused = requireRealm(ctx, "admin");
    if (refused) return refused;
    const status = ctx.query.get("status");
    return status && status !== "all"
      ? ctx.state.adminListingChanges.filter((row) => row.status === status)
      : ctx.state.adminListingChanges;
  },

  "GET /api/v1/admin/categories": (ctx) => requireRealm(ctx, "admin") ?? ctx.state.adminCategories,
  "GET /api/v1/admin/segments": (ctx) => requireRealm(ctx, "admin") ?? ctx.state.adminSegments,
  "GET /api/v1/admin/cities": (ctx) => requireRealm(ctx, "admin") ?? ctx.state.adminCities,
  "GET /api/v1/admin/localities": (ctx) => requireRealm(ctx, "admin") ?? ctx.state.adminLocalities,

  "GET /api/v1/admin/blog": (ctx) => {
    const refused = requireRealm(ctx, "admin");
    if (refused) return refused;
    const page = Math.max(1, number(ctx.query.get("page"), 1));
    const items = ctx.state.adminBlog.items;
    return { items: items.slice((page - 1) * 20, page * 20), page, totalPages: Math.max(1, Math.ceil(items.length / 20)), total: items.length };
  },

  "GET /api/v1/admin/seo": (ctx) => requireRealm(ctx, "admin") ?? ctx.state.adminSeo,
  "GET /api/v1/admin/search": (ctx) => requireRealm(ctx, "admin") ?? ctx.state.adminSearchTuning,
  "GET /api/v1/admin/popular-categories": (ctx) =>
    requireRealm(ctx, "admin") ?? ctx.state.adminPopularCategories,
  "GET /api/v1/admin/scrolling-text": (ctx) => requireRealm(ctx, "admin") ?? ctx.state.adminScrollingText,

  // ---- super admin (platform) --------------------------------------------------------------
  /* Order matters here and the matcher takes the first entry that fits: `/listings/featured`,
     `/admins/page` and `/admins/summary` are registered before the `:id` patterns that would
     otherwise swallow them. */
  "GET /api/v1/super-admin/me/password": (ctx) => requireRealm(ctx, "super") ?? ctx.state.staffPasswordState,

  "GET /api/v1/super-admin/listings/featured": (ctx) =>
    requireRealm(ctx, "super") ?? ctx.state.superAdminFeatured,

  "GET /api/v1/super-admin/listings": (ctx) => {
    const refused = requireRealm(ctx, "super");
    if (refused) return refused;
    let rows = ctx.state.superAdminListingRows.slice();

    const q = (ctx.query.get("q") ?? "").trim().toLowerCase();
    if (q) rows = rows.filter((row) => `${row.name} ${row.localityName}`.toLowerCase().includes(q));

    const status = ctx.query.get("status");
    if (status && status !== "all") rows = rows.filter((row) => row.status === status);

    /* `plan` reads the row's own `isVerified`, which the fixture states. It is not this file
       working out whether a period is still in force -- that is the entitlement view's job, and a
       test of it is a live-mode test. */
    const plan = ctx.query.get("plan");
    if (plan === "verified") rows = rows.filter((row) => row.isVerified);
    if (plan === "free") rows = rows.filter((row) => !row.isVerified);

    const category = ctx.query.get("category");
    if (category) {
      const names = categoryNamesUnder(ctx.state, category);
      rows = rows.filter((row) => row.categoryName && names.has(row.categoryName));
    }

    return paged(rows, Math.max(1, number(ctx.query.get("page"), 1)), 20);
  },

  "GET /api/v1/super-admin/listings/:id/alerts": (ctx) =>
    requireRealm(ctx, "super") ?? ctx.state.staffListingAlerts[ctx.params.id] ?? null,
  "GET /api/v1/super-admin/listings/:id/faqs": (ctx) =>
    requireRealm(ctx, "super") ?? ctx.state.superAdminListingContent[ctx.params.id]?.faqs ?? null,
  "GET /api/v1/super-admin/listings/:id/content": (ctx) =>
    requireRealm(ctx, "super") ?? ctx.state.superAdminListingContent[ctx.params.id]?.content ?? null,
  "GET /api/v1/super-admin/listings/:id/links": (ctx) =>
    requireRealm(ctx, "super") ?? ctx.state.superAdminListingContent[ctx.params.id]?.links ?? null,
  "GET /api/v1/super-admin/listings/:id": (ctx) =>
    requireRealm(ctx, "super") ?? ctx.state.superAdminListingDetails[ctx.params.id] ?? null,

  "GET /api/v1/super-admin/category-counts": (ctx) =>
    requireRealm(ctx, "super") ?? ctx.state.superAdminCategoryCounts,
  "GET /api/v1/super-admin/homepage-groups": (ctx) =>
    requireRealm(ctx, "super") ?? ctx.state.superAdminHomepageGroups,

  "GET /api/v1/super-admin/accounts/:id": (ctx) => {
    const refused = requireRealm(ctx, "super");
    if (refused) return refused;
    const account = ctx.state.superAdminAccounts.find((row) => String(row.id) === ctx.params.id);
    if (!account) return null;
    return { account, listings: ctx.state.superAdminAccountListings[ctx.params.id] ?? [] };
  },

  "GET /api/v1/super-admin/accounts": (ctx) => {
    const refused = requireRealm(ctx, "super");
    if (refused) return refused;
    let rows = ctx.state.superAdminAccounts.slice();
    const q = (ctx.query.get("q") ?? "").trim().toLowerCase();
    if (q) rows = rows.filter((row) => `${row.name ?? ""} ${row.phoneE164} ${row.email ?? ""}`.toLowerCase().includes(q));
    const status = ctx.query.get("status");
    if (status && status !== "all") rows = rows.filter((row) => row.status === status);
    return paged(rows, Math.max(1, number(ctx.query.get("page"), 1)), 20);
  },

  "GET /api/v1/super-admin/admins/summary": (ctx) =>
    requireRealm(ctx, "super") ?? ctx.state.superAdminAdminSummary,

  "GET /api/v1/super-admin/admins/page": (ctx) => {
    const refused = requireRealm(ctx, "super");
    if (refused) return refused;
    let rows = ctx.state.superAdminAdminRows.slice();
    const search = (ctx.query.get("search") ?? "").trim().toLowerCase();
    if (search) rows = rows.filter((row) => `${row.email} ${row.displayName}`.toLowerCase().includes(search));
    const role = ctx.query.get("role");
    if (role && role !== "all") rows = rows.filter((row) => row.roles.includes(role));
    const status = ctx.query.get("status");
    if (status && status !== "all") rows = rows.filter((row) => row.status === status);
    return paged(rows, Math.max(1, number(ctx.query.get("page"), 1)), 20);
  },

  "GET /api/v1/super-admin/admins/:id": (ctx) => {
    const refused = requireRealm(ctx, "super");
    if (refused) return refused;
    const account = ctx.state.superAdminAdminRows.find((row) => String(row.id) === ctx.params.id);
    if (!account) return null;
    const sessions = ctx.state.superAdminAdminSessions[ctx.params.id] ?? [];
    return {
      account,
      activeSessions: sessions.filter((session) => !session.revoked).length,
      lockedUntil: null,
      failedLoginCount: 0,
      invitedByName: account.id === 1 ? "Test Super Admin" : null,
      recentSessions: sessions,
    };
  },

  "GET /api/v1/super-admin/subscriptions": (ctx) => {
    const refused = requireRealm(ctx, "super");
    if (refused) return refused;
    const whole = ctx.state.superAdminSubscriptions;
    const state = ctx.query.get("state") ?? "all";
    const page = Math.max(1, number(ctx.query.get("page"), 1));
    const items = whole.items.filter((row) => matchesPlanState(row, state));
    return {
      ...paged(items, page, whole.pageSize),
      state,
      /* The figures are the whole set's, not the filtered page's, which is what the screen shows
         above its tabs. They are fixture numbers: nothing here counts revenue. */
      summary: whole.summary,
      plans: whole.plans,
      canWrite: whole.canWrite,
    };
  },
};

function summarise(post) {
  const { bodyMarkdown, ...summary } = post;
  return summary;
}
