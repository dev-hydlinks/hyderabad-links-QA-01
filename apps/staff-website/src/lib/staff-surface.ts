/**
 * Which staff surface a shared screen is being rendered on.
 *
 * Several management screens — reviews, reports, listing changes, categories, areas, requests,
 * services, SEO, search, the blog and the homepage strips — are needed by both a moderator and the
 * platform owner. They are served by `/api/v1/admin/...`, so they began life only under `/admin`,
 * and `SUPER_ADMIN_NAV` linked straight across to them. Following one of those rows rendered
 * `AdminChrome`: the sidebar changed, the badge read ADMIN, and the platform owner was left looking
 * at a different application than the one they clicked from.
 *
 * The screens are now mounted on both surfaces and rendered once. Each route passes its own
 * surface, and every link, filter tab, pagination target and post-action redirect inside the screen
 * is built from `basePath` rather than written as `/admin/...`. A screen cannot therefore send
 * somebody to the other surface by accident; doing it with a prop rather than by sniffing the
 * request is what makes that checkable, and a test asserts no `/admin/` literal is left behind.
 *
 * <b>This grants nothing.</b> Both mounts call the same `/api/v1/admin/...` endpoints with the same
 * admin token — a super-admin sign-in keeps the admin session as well (see login/actions.ts
 * `keepSession`), which is why the screens were reachable at all. The API checks every permission
 * again on every request, as it did before.
 */
export type StaffSurface = "admin" | "super-admin";

/** The root of the surface, with no trailing slash: `/admin` or `/super-admin`. */
export function basePath(surface: StaffSurface): string {
  return `/${surface}`;
}

/** A path on the given surface: `sectionPath("super-admin", "/reviews")` → `/super-admin/reviews`. */
export function sectionPath(surface: StaffSurface, path: string): string {
  return `${basePath(surface)}${path}`;
}

/** Both mounts of a shared section, for revalidating a cache that serves them both. */
export function bothSurfacePaths(path: string): string[] {
  return (["admin", "super-admin"] as const).map((surface) => sectionPath(surface, path));
}

/**
 * Where the moderation queue is mounted on each surface.
 *
 * It needs a helper of its own because the two mounts do not share a section name, and the reason
 * is worth stating. `/super-admin/listings` is already the platform owner's listing *management*
 * screen -- create, edit, delete, feature, drill down by category -- which is a different job from
 * triaging what owners have submitted. Mounting the queue there would collide with a screen that
 * exists, so on the super-admin surface the queue is called what it is.
 *
 * `moderationPath("admin")` is `/admin/listings`, unchanged: that address is in people's history,
 * in `ADMIN_NAV`, and in the redirect the admin dashboard performs.
 */
export function moderationPath(surface: StaffSurface, path = ""): string {
  return surface === "admin" ? `/admin/listings${path}` : `/super-admin/moderation${path}`;
}

/**
 * The surface's **Listings** page: what its sidebar's Listings row opens, and what the status tabs
 * on the staged-edit screen come back to.
 *
 * The two surfaces answer "every listing" with different screens, and neither is a copy of the
 * other. On the admin surface it is the moderation queue at `/admin/listings` — a moderator's list
 * of listings is the queue, filtered. On the super-admin surface it is the directory at
 * `/super-admin/listings`, where a listing is created, corrected, featured and deleted; its queue
 * is `moderationPath("super-admin")` and is a different job.
 *
 * So `listingsPath("admin") === moderationPath("admin")` and the two differ on the super surface.
 * That is not a coincidence to be tidied away: it is why both helpers exist.
 */
export function listingsPath(surface: StaffSurface, path = ""): string {
  return surface === "admin" ? `/admin/listings${path}` : `/super-admin/listings${path}`;
}

/**
 * Both mounts of the moderation queue, for revalidating a cache that serves them both.
 *
 * `bothSurfacePaths` cannot do this: it assumes the section has the same name on each surface, and
 * this one does not. Revalidating only the caller's mount is the mistake the homepage actions made
 * -- the two mounts are separate cache entries over the same rows, so the other surface was left a
 * decision behind, showing a listing still waiting that somebody had already approved.
 */
export function bothModerationPaths(path = ""): string[] {
  return (["admin", "super-admin"] as const).map((surface) => moderationPath(surface, path));
}
