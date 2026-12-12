import { PageTitle } from "@/components/minia/PageTitle";
import {
  PERMISSION_SEO,
  getAdminCategories,
  getAdminLocalities,
  getAdminProfile,
  getPageMetaList,
  searchSeoListings,
  type AdminCategory,
  type PageMeta,
} from "@/lib/admin-api";
import { AddConfigCard, ConfigCard } from "./ConfigCard";
import { SavedAndLive } from "./SavedAndLive";
import { TargetBlock } from "./TargetBlock";
import { type StaffSurface, sectionPath } from "@/lib/staff-surface";

type Props = {
  /** Which surface is rendering this: it decides where every link points. */
  surface: StaffSurface;
  
  searchParams: Promise<{
    done?: string;
    error?: string;
    /** What was typed into the listing search box. */
    q?: string;
    /** The id of the listing chosen from those results. */
    listing?: string;
    /** The id of the category or subcategory being worked on. */
    category?: string;
    /** The id of the area being worked on. */
    locality?: string;
  }>;
};

/**
 * The static pages that can carry an override, in the order they are worth seeing: the homepage
 * first, because it is what SEO HOME is named for, then the rest.
 *
 * Every key here is one AdminSeoEndpoints.StaticPageKeys accepts, and each maps to exactly one
 * public route — so a title written here refreshes the page it was written for.
 */
const STATIC_PAGES: { key: string; label: string; path: string }[] = [
  { key: "home", label: "Home page", path: "/" },
  { key: "search", label: "Search results", path: "/search" },
  { key: "listings", label: "All listings", path: "/listings" },
  { key: "categories", label: "All categories", path: "/categories" },
  { key: "areas", label: "All areas", path: "/areas" },
  { key: "trending", label: "Trending", path: "/trending" },
  { key: "verified", label: "Verified businesses", path: "/verified" },
  { key: "blog", label: "Blog index", path: "/blog" },
  { key: "pricing", label: "Pricing", path: "/pricing" },
  { key: "about", label: "About us", path: "/about" },
  { key: "help", label: "Help & feedback", path: "/help" },
  { key: "terms", label: "Terms of use", path: "/terms" },
  { key: "privacy", label: "Privacy policy", path: "/privacy" },
];

const HOME_KEY = "home";

/** A page that can carry overrides, as this screen needs to show it: a name and its public path. */
type Pick = { id: number; label: string; path: string };

/**
 * The category tree as a flat list, parents before their children, each labelled the way the site
 * reads and carrying the path it lives at.
 *
 * A subcategory's page is `/parent/child`, which is why the parent's slug travels with it: an
 * override is addressed by the category's id, and an id is not a path — so without this the save
 * could not refresh the page whose title just changed.
 */
function flatten(categories: AdminCategory[]): Pick[] {
  const out: Pick[] = [];
  for (const parent of categories) {
    out.push({ id: parent.id, label: parent.name, path: `/${parent.slug}` });
    for (const child of parent.children) {
      out.push({
        id: child.id,
        label: `${parent.name} / ${child.name}`,
        path: `/${parent.slug}/${child.slug}`,
      });
    }
  }
  return out;
}

/**
 * Which configurations the public site actually renders.
 *
 * <b>The same order the API applies, worked out here so the panel and the site agree.</b> A page may
 * have several live configurations; it renders the one that wins
 * `priority DESC, updated_at DESC, id DESC` among them. Saved ones never win, because they are
 * filtered out before the comparison rather than ranked below it.
 *
 * If this ever disagrees with PublicPageMetaEndpoints the panel will confidently label the wrong
 * row — so the order is written the same way in both places and
 * `scripts/check-seo-active-rule.test.mjs` asserts they match.
 */
function effectiveIdsFor(items: PageMeta[]): Set<number> {
  const best = new Map<string, PageMeta>();

  for (const meta of items) {
    if (!meta.isActive) continue;
    const page = `${meta.entityType}:${meta.pageKey ?? meta.entityId}`;
    const current = best.get(page);
    if (current === undefined || wins(meta, current)) best.set(page, meta);
  }

  return new Set([...best.values()].map((m) => m.id));
}

/** True when `a` beats `b` on the ordering. Total: ids are unique, so there is never a tie. */
function wins(a: PageMeta, b: PageMeta): boolean {
  if (a.priority !== b.priority) return a.priority > b.priority;
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt;
  return a.id > b.id;
}

export async function SeoScreen({ surface, searchParams }: Props) {
  const {
    done,
    error,
    q,
    listing: pickedListing,
    category: pickedCategory,
    locality: pickedLocality,
  } = await searchParams;

  const search = (q ?? "").trim();
  const [result, me, categories, localities, listingResults, pickedResults] = await Promise.all([
    getPageMetaList(),
    getAdminProfile(),
    getAdminCategories(),
    getAdminLocalities(),
    search.length >= 2 ? searchSeoListings(search) : Promise.resolve(null),
    pickedListing ? searchSeoListings(pickedListing) : Promise.resolve(null),
  ]);

  const mayEdit = me.ok && me.data.permissions.includes(PERMISSION_SEO);
  const all: PageMeta[] = result.ok ? result.data.items : [];

  const staticConfigs = all.filter((m) => m.entityType === "static");
  const listingConfigs = all.filter((m) => m.entityType === "listing");
  const categoryConfigs = all.filter((m) => m.entityType === "category");
  const localityConfigs = all.filter((m) => m.entityType === "locality");

  /* Both are small enough to list in a dropdown — seventeen categories with their children, and a
     hundred areas — which is why these are pickers and listings are a search box. */
  const flatCategories = categories.ok ? flatten(categories.data) : [];
  const flatLocalities = localities.ok
    ? localities.data.map((l) => ({ id: l.id, label: l.name, path: `/areas/${l.slug}` }))
    : [];

  /* Matched against what came back from the API, not merely parsed from the address: the id in a
     URL is as untrusted as any other parameter, and this is what stops a configuration being
     written against a row that does not exist. */
  const chosenCategory = flatCategories.find((c) => String(c.id) === pickedCategory);
  const chosenLocality = flatLocalities.find((l) => String(l.id) === pickedLocality);

  /* Shown beside each name in the dropdowns, so a target that already has configurations is
     findable without opening every one in turn. */
  const countFor = (entityType: string, id: number) =>
    all.filter((m) => m.entityType === entityType && m.entityId === id).length;

  /* Worked out over every row at once: a page's winner depends only on its own rows, but doing it
     in one pass keeps the two sections consistent with each other and with the site. */
  const effectiveIds = effectiveIdsFor(all);

  const configsFor = (key: string) => staticConfigs.filter((m) => m.pageKey === key);

  /* A listing is only "chosen" when the API returned it under exactly that id. The id in the
     address is as untrusted as any other parameter, and this is what stops a configuration being
     written against a row that does not exist. */
  const chosenRow =
    pickedResults?.ok && pickedListing
      ? pickedResults.data.items.find((item) => String(item.id) === pickedListing)
      : undefined;
  /* Only once it has a public page. A listing with no primary category has no page for a title to
     be about, so the form is not offered and the panel says what to fix instead. */
  const chosen = chosenRow && chosenRow.url ? chosenRow : undefined;

  const chosenConfigs = chosen ? listingConfigs.filter((m) => m.entityId === chosen.id) : [];

  /** The listing behind "listing #412" in the overview, when this page happens to know it. */
  const listingName = (id: number) =>
    (listingResults?.ok ? listingResults.data.items : []).find((i) => i.id === id)?.name ??
    (pickedResults?.ok ? pickedResults.data.items : []).find((i) => i.id === id)?.name;

  const listingPath = (id: number) =>
    (pickedResults?.ok ? pickedResults.data.items : []).find((i) => i.id === id)?.url ??
    (listingResults?.ok ? listingResults.data.items : []).find((i) => i.id === id)?.url ??
    "";

  return (
    <>
      <PageTitle title="SEO" breadcrumb={[{ label: "SEO" }, { label: "Titles and descriptions" }]} />

      {done ? (
        <div role="status" className="alert alert-success">
          {done}
        </div>
      ) : null}
      {error ? (
        <div role="alert" className="alert alert-danger">
          {error}
        </div>
      ) : null}
      {!result.ok ? (
        <div role="alert" className="alert alert-danger">
          {result.message}
        </div>
      ) : null}
      {!mayEdit ? (
        <div role="alert" className="alert alert-warning">
          You can see what is set here, but changing it needs the SEO permission.
        </div>
      ) : null}

      {/* ---------------------------------------------------------------- SEO HOME */}
      <div className="card">
        <div className="card-body">
          <h4 className="card-title mb-1">SEO HOME</h4>
          <p className="text-muted font-size-13 mb-4">
            The homepage and every other fixed page. Keep as many configurations as you like for
            each — a main one, a campaign one — and publish as many as you like. When several are
            live for one page, the site shows the one with the highest priority.
          </p>

          {/* The homepage first and in the open: it is what this section is named for, and the
              other pages are a long tail nobody edits weekly. Each of those is its own collapsible
              group — the main sections stay plain containers, which is the whole point of putting
              the grouping one level down. */}
          {STATIC_PAGES.map((page) => {
            const configs = configsFor(page.key);
            const body = (
              <>
                {configs.map((meta) => (
                  <ConfigCard
            surface={surface}
                    key={meta.id}
                    meta={meta}
                    entityType="static"
                    entityKey={page.key}
                    publicPath={page.path}
                    effective={effectiveIds.has(meta.id)}
                  />
                ))}

                {mayEdit ? (
                  <AddConfigCard
            surface={surface}
                    entityType="static"
                    entityKey={page.key}
                    publicPath={page.path}
                    pageHasLive={configs.some((m) => m.isActive)}
                    label={page.label}
                  />
                ) : null}
              </>
            );

            if (page.key === HOME_KEY) {
              return (
                <div key={page.key} className="mb-4">
                  <h5 className="font-size-15 mb-1">{page.label}</h5>
                  <p className="text-muted font-size-12 mb-3">{page.path}</p>
                  {body}
                </div>
              );
            }

            return (
              <details key={page.key} className="border rounded mb-2">
                <summary className="d-flex align-items-center gap-2 p-3" style={{ cursor: "pointer" }}>
                  <span className="fw-semibold">{page.label}</span>
                  <span className="text-muted font-size-12">{page.path}</span>
                  <span className="ms-auto text-muted font-size-12">
                    {configs.length === 0
                      ? "none"
                      : `${configs.length} configuration${configs.length === 1 ? "" : "s"}`}
                  </span>
                </summary>
                <div className="border-top p-3">{body}</div>
              </details>
            );
          })}

          <SavedAndLive
            surface={surface}
            title="Saved & Live SEO"
            items={staticConfigs}
            targetFor={(meta) =>
              STATIC_PAGES.find((pg) => pg.key === meta.pageKey)?.label ?? meta.pageKey ?? "—"
            }
            pathFor={(meta) => STATIC_PAGES.find((pg) => pg.key === meta.pageKey)?.path ?? "/"}
            effectiveIds={effectiveIds}
          />
        </div>
      </div>

      {/* ---------------------------------------------------------------- SEO LISTINGS */}
      <div className="card mt-4">
        <div className="card-body">
          <h4 className="card-title mb-1">SEO LISTINGS</h4>
          <p className="text-muted font-size-13 mb-4">
            Category, subcategory, area and listing pages. Choose a target, then keep as many
            configurations for it as you like. A target can hold several live at once; the site
            shows the one with the highest priority.
          </p>

          {/* ------------------------------------------------ category and area pages
              Both are chosen from a dropdown rather than searched: there are seventeen categories
              with their children and about a hundred areas, which a select handles and a search box
              would only get in the way of. Listings are searched below for the opposite reason. */}
          <div className="row g-3 mb-4">
            <div className="col-md-6">
              <form method="get">
                <label htmlFor="seo-category" className="form-label">
                  Category or subcategory page
                </label>
                <div className="d-flex gap-2">
                  <select
                    id="seo-category"
                    name="category"
                    defaultValue={chosenCategory ? String(chosenCategory.id) : ""}
                    className="form-select"
                  >
                    <option value="">Choose a category…</option>
                    {flatCategories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                        {countFor("category", c.id) > 0 ? ` (${countFor("category", c.id)})` : ""}
                      </option>
                    ))}
                  </select>
                  <button type="submit" className="btn btn-outline-primary">
                    Open
                  </button>
                </div>
              </form>
            </div>

            <div className="col-md-6">
              <form method="get">
                <label htmlFor="seo-locality" className="form-label">
                  Area page
                </label>
                <div className="d-flex gap-2">
                  <select
                    id="seo-locality"
                    name="locality"
                    defaultValue={chosenLocality ? String(chosenLocality.id) : ""}
                    className="form-select"
                  >
                    <option value="">Choose an area…</option>
                    {flatLocalities.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.label}
                        {countFor("locality", l.id) > 0 ? ` (${countFor("locality", l.id)})` : ""}
                      </option>
                    ))}
                  </select>
                  <button type="submit" className="btn btn-outline-primary">
                    Open
                  </button>
                </div>
              </form>
            </div>
          </div>

          {chosenCategory ? (
            <TargetBlock
            surface={surface}
              label={chosenCategory.label}
              path={chosenCategory.path}
              entityType="category"
              entityId={chosenCategory.id}
              configs={categoryConfigs.filter((m) => m.entityId === chosenCategory.id)}
              effectiveIds={effectiveIds}
              mayEdit={mayEdit}
            />
          ) : null}

          {chosenLocality ? (
            <TargetBlock
            surface={surface}
              label={chosenLocality.label}
              path={chosenLocality.path}
              entityType="locality"
              entityId={chosenLocality.id}
              configs={localityConfigs.filter((m) => m.entityId === chosenLocality.id)}
              effectiveIds={effectiveIds}
              mayEdit={mayEdit}
            />
          ) : null}

          {/* A plain GET form: the chosen listing lives in the address, so a reload or a shared
              link reopens the same one. */}
          <form method="get" className="row g-2 align-items-end mb-4" style={{ maxWidth: "40rem" }}>
            <div className="col">
              <label htmlFor="seo-listing-q" className="form-label">
                Find a listing
              </label>
              <input
                id="seo-listing-q"
                name="q"
                defaultValue={search}
                placeholder="Business name, or an id"
                className="form-control"
              />
            </div>
            <div className="col-auto">
              <button type="submit" className="btn btn-primary">
                Search
              </button>
            </div>
          </form>

          {search.length >= 2 && listingResults?.ok ? (
            listingResults.data.items.length === 0 ? (
              <p className="text-muted font-size-13">Nothing matched “{search}”.</p>
            ) : (
              <div className="mb-4">
                <p className="text-muted font-size-12 mb-2">
                  {listingResults.data.total} match{listingResults.data.total === 1 ? "" : "es"}
                  {listingResults.data.truncated ? " — type more to narrow it down" : ""}
                </p>
                <div className="d-flex flex-wrap gap-2">
                  {listingResults.data.items.map((item) => (
                    <a
                      key={item.id}
                      href={`${sectionPath(surface, "/seo")}?q=${encodeURIComponent(search)}&listing=${item.id}`}
                      className={`btn btn-sm ${
                        chosen?.id === item.id ? "btn-primary" : "btn-outline-secondary"
                      }`}
                    >
                      {item.name}
                      <span className="opacity-75 ms-1">#{item.id}</span>
                    </a>
                  ))}
                </div>
              </div>
            )
          ) : null}

          {chosenRow && !chosenRow.url ? (
            <div role="alert" className="alert alert-warning font-size-13">
              <strong>{chosenRow.name}</strong> has no primary category, so it has no public page yet
              and there is nothing for a title to be about. Give it a category first.
            </div>
          ) : null}

          {chosen ? (
            <TargetBlock
            surface={surface}
              label={chosen.name}
              path={chosen.url ?? ""}
              entityType="listing"
              entityId={chosen.id}
              configs={chosenConfigs}
              effectiveIds={effectiveIds}
              mayEdit={mayEdit}
            />
          ) : (
            <p className="text-muted font-size-13">
              Search for a listing above to see and edit its configurations.
            </p>
          )}

          {/* Every target this section manages, not only listings: a category override is as
              invisible as a listing one if the overview leaves it out. */}
          <SavedAndLive
            surface={surface}
            title="Saved & Live SEO"
            items={[...listingConfigs, ...categoryConfigs, ...localityConfigs]}
            targetFor={(meta) =>
              meta.entityType === "category"
                ? flatCategories.find((c) => c.id === meta.entityId)?.label ?? `Category #${meta.entityId}`
                : meta.entityType === "locality"
                  ? flatLocalities.find((l) => l.id === meta.entityId)?.label ?? `Area #${meta.entityId}`
                  : listingName(meta.entityId) ?? `Listing #${meta.entityId}`
            }
            pathFor={(meta) =>
              meta.entityType === "category"
                ? flatCategories.find((c) => c.id === meta.entityId)?.path ?? ""
                : meta.entityType === "locality"
                  ? flatLocalities.find((l) => l.id === meta.entityId)?.path ?? ""
                  : listingPath(meta.entityId)
            }
            effectiveIds={effectiveIds}
          />
        </div>
      </div>
    </>
  );
}
