import { formatDateTime } from "@hl/dates";
import { redirect } from "next/navigation";
import { readTokens } from "./session";
import { messageForStatus } from "./api-failure-message";
import {
  INCOMPLETE_BODY_MESSAGE,
  TIMEOUT_MESSAGE,
  failureMessage,
  isTimeout,
  requestSignal,
} from "./request-timeout";

// Server-side only. The browser never calls the API: server components and server actions do,
// attaching the admin's token from the httpOnly cookie.
const API_BASE_URL = process.env.API_BASE_URL ?? "http://localhost:5080";

export type AdminProfile = {
  id: number;
  email: string;
  displayName: string;
  roles: string[];
  /** What this admin may do. The API checks every permission again; this only decides what to draw. */
  permissions: string[];
};

export type QueueItem = {
  id: number;
  name: string;
  status: string;
  categoryName: string | null;
  localityName: string;
  addressLine: string | null;
  phonePrimary: string;
  createdAt: string;
  updatedAt: string;
  /** Paid up right now, from the entitlement view — not what the listing once bought. */
  isVerified: boolean;
  paidUntil: string | null;
};

export type QueuePage = {
  items: QueueItem[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

export type AdminListing = {
  id: number;
  slug: string;
  name: string;
  status: string;
  description: string | null;
  addressLine: string | null;
  pincode: string | null;
  phonePrimary: string;
  phoneWhatsapp: string | null;
  email: string | null;
  websiteUrl: string | null;
  latitude: number;
  longitude: number;
  citySlug: string;
  localitySlug: string;
  localityName: string;
  categorySlug: string | null;
  categoryName: string | null;
  submittedByPhone: string | null;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
  reviewNote: string | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  url: string | null;
  /** Paid up right now, from the entitlement view — not what the listing once bought. */
  isVerified: boolean;
  paidUntil: string | null;
};

/** Permission codes used by these screens. They must match BusinessDirectory.Api.Auth.AdminPermissions. */
export const PERMISSION_REVIEW = "listings.review";
/** Categories, subcategories and localities. Adding or editing a listing is super-admin work now. */
export const PERMISSION_TAXONOMY = "taxonomy.manage";
/** The seeded description of this one already reads "Handle abuse reports and reviews". */
export const PERMISSION_REPORTS = "reports.handle";
/** Writing to an owner to ask them to correct something (S0017). Admin work, unlike deleting. */
export const PERMISSION_ALERT = "listings.alert";
/**
 * Correcting the details of a listing that is already on the site.
 *
 * Not `listings.edit`, which is the super admin's whole-listing edit and can rename a business.
 * This one cannot: no name, no status, no contact name. The two codes look alike and mean different
 * things, which is why they are spelled out here rather than built from a prefix.
 */
export const PERMISSION_CORRECT = "listings.edit.moderated";

export type ApiFailure = { ok: false; status: number; message: string; fieldErrors: Record<string, string> };
export type ApiResult<T> = { ok: true; data: T } | ApiFailure;

/**
 * Turns a failed response into something a screen can show.
 *
 * Three body shapes, because the API uses three. `errors` is a validation problem and names its
 * fields; `detail` is a ProblemDetails, which is what `Results.Problem` writes; and `message` is
 * the plain object that eighteen handlers return, among them the one that refuses to delete a
 * listing carrying a subscription. That third shape was not read, so the one refusal written to
 * explain itself — "Archive it instead: that takes it off the site and keeps the records" — reached
 * the screen as "Something went wrong. Please try again.", and a super admin was told nothing at
 * all about why a delete had failed.
 *
 * With no message of any kind, the status picks the wording: a 500 and a gateway timeout are not
 * the same thing to the person waiting, and neither is worth confusing with a refusal.
 */
async function toFailure(response: Response): Promise<ApiFailure> {
  let message = messageForStatus(response.status);
  const fieldErrors: Record<string, string> = {};
  try {
    const body = (await response.json()) as {
      detail?: unknown;
      message?: unknown;
      errors?: Record<string, unknown>;
    };
    if (body.errors && typeof body.errors === "object") {
      for (const [field, messages] of Object.entries(body.errors)) {
        if (Array.isArray(messages) && typeof messages[0] === "string") fieldErrors[field] = messages[0];
      }
      message = Object.values(fieldErrors)[0] ?? "Please fix the fields marked below.";
    } else if (typeof body.detail === "string") {
      message = body.detail;
    } else if (typeof body.message === "string" && body.message !== "") {
      message = body.message;
    }
  } catch {
    // Not JSON: the status is all there is to go on.
  }
  return { ok: false, status: response.status, message, fieldErrors };
}

/**
 * Reads a successful response's body, as a result rather than a throw.
 *
 * **A successful status is not a promise of a readable body.** This used to be
 * `(await response.json()) as T` on the line below, which throws straight out of `send`, past every
 * caller's `result.ok` check, and takes the whole screen down with
 * `SyntaxError: Unexpected end of JSON input` — a message that names the symptom and not the cause.
 *
 * Two ways to get here. The body can be genuinely empty: a 200 or 201 with nothing in it, which
 * `JSON.parse` rejects where a 204 is handled by its caller above. Or it can be cut off mid-read:
 * the bound from `requestSignal` aborts the response stream as well as the connection, so a reply
 * whose headers arrive inside the limit and whose body does not leaves a half-read buffer.
 *
 * Either way it is a failed call, not a crash, and every caller already knows how to show one. The
 * public site reached the same conclusion first; see `readJson` in
 * `apps/main-website/src/lib/api-call.ts`.
 */
async function readJson<T>(response: Response): Promise<ApiResult<T>> {
  try {
    return { ok: true, data: (await response.json()) as T };
  } catch (error) {
    return {
      ok: false,
      status: response.status,
      message: isTimeout(error) ? TIMEOUT_MESSAGE : INCOMPLETE_BODY_MESSAGE,
      fieldErrors: {},
    };
  }
}

async function send<T>(path: string, init: RequestInit, accessToken?: string): Promise<ApiResult<T>> {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  /* Only a string body is JSON. A `FormData` body -- the category icon upload is the one caller --
     must be left alone: `fetch` sets `multipart/form-data` with the boundary it generated, and
     overwriting that header with `application/json` produces a request the API cannot parse at all.
     Every other caller here builds its body with `json()` or `JSON.stringify`, both of which return
     a string, so this is the same header they always got. `super-admin-api.ts` says the same thing
     for the same reason. */
  if (typeof init.body === "string") headers.set("Content-Type", "application/json");
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
  let response: Response;
  try {
    /* `signal` goes after the spread so it is the one that takes effect, and it is built from
       `init.signal` rather than instead of it: a caller that passed a signal keeps being able to
       cancel. See `request-timeout.ts` for why the bound is here at all. */
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      headers,
      cache: "no-store",
      signal: requestSignal(init.signal),
    });
  } catch (error) {
    /* A timeout and an unreachable host are different things and the staff member is told which:
       the status stays 0 either way, because in both cases there was no response to read a code
       from. */
    return { ok: false, status: 0, message: failureMessage(error), fieldErrors: {} };
  }
  if (!response.ok) return toFailure(response);
  if (response.status === 204) return { ok: true, data: undefined as T };
  return readJson<T>(response);
}

/** Calls an admin endpoint with the signed-in admin's token. No token, or a rejected token, means sign in again. */
async function authed<T>(path: string, init: RequestInit = {}): Promise<ApiResult<T>> {
  const { access } = await readTokens("admin");
  if (!access) redirect("/login/reset?surface=admin");
  const result = await send<T>(path, init, access);
  if (!result.ok && result.status === 401) redirect("/login/reset?surface=admin");
  return result;
}

const json = (value: unknown): string => JSON.stringify(value);

/* ---- sign out
 *
 * Signing *in* is not here any more. There is one staff sign-in page for both surfaces now, and it
 * goes through lib/staff-auth.ts — so the password, enrollment and MFA-verify calls that used to
 * sit here were a second, unreachable copy of the live ones. A spare implementation of a sign-in is
 * exactly the kind that drifts out of step with the real one and is believed anyway, so it is gone
 * rather than kept for symmetry.
 *
 * Signing out stays, because it belongs to this surface: it revokes the admin session and nothing
 * else, and the super-admin surface has its own in super-admin-api.ts.
 */
export const adminLogout = (refreshToken: string) =>
  send<void>("/api/v1/auth/admin/logout", { method: "POST", body: json({ refreshToken }) });

// ---- signed-in admin
export const getAdminProfile = () => authed<AdminProfile>("/api/v1/admin/me");

/** Every status at once, for the All Listings row. Mirrors ModerationQueueQuery.AllStatuses. */
export const ALL_STATUSES = "all";

/** The plan filters behind Free Listings and Verified Listings. */
export const LISTING_PLANS = ["free", "verified"] as const;
export type ListingPlan = (typeof LISTING_PLANS)[number];

/**
 * The moderation queue.
 *
 * `q` matches a name, a slug or a phone number -- the three things somebody has to hand when a
 * business rings up about its listing. The API trims it and ignores a blank one, so an empty box
 * means "no search" rather than "match nothing".
 */
export const getQueue = (
  status: string,
  page: number,
  plan?: ListingPlan,
  q?: string,
  /**
   * How many rows to return. Omitted, the API's own default (20) applies, which is what the queue
   * screen wants.
   *
   * The dashboard asks for `pageSize=1` instead: it needs the `total` this endpoint already returns
   * and not the rows, so a tile counting 4,000 listings reads one of them. Where a tile also feeds
   * a list it asks for five. The API clamps anything above 50 (`ModerationQueueQuery.MaxPageSize`),
   * so this cannot be used to ask for the whole table.
   */
  pageSize?: number,
) => {
  const query = new URLSearchParams({ status, page: String(page) });
  if (plan) query.set("plan", plan);
  if (q) query.set("q", q);
  if (pageSize) query.set("pageSize", String(pageSize));
  return authed<QueuePage>(`/api/v1/admin/listings?${query.toString()}`);
};

/**
 * A correction to a listing that is already on the site. Needs `listings.edit.moderated`.
 *
 * Deliberately has no name, no status and no managed-by: renaming a business moves its public URL
 * and is super-admin work, the status has its own four routes, and the contact name is part of what
 * the Verified plan sells. The API does not read those fields from the body at all, so adding them
 * here would be a form that silently does nothing.
 */
export type ListingCorrection = {
  description?: string | null;
  addressLine?: string | null;
  pincode?: string | null;
  phonePrimary?: string | null;
  phoneWhatsapp?: string | null;
  websiteUrl?: string | null;
  categorySlug?: string | null;
};

export const correctListing = (id: number, body: ListingCorrection) =>
  authed<AdminListing>(`/api/v1/admin/listings/${id}`, { method: "PUT", body: json(body) });

export const getListing = (id: number) => authed<AdminListing>(`/api/v1/admin/listings/${id}`);

export const approveListing = (id: number) =>
  authed<AdminListing>(`/api/v1/admin/listings/${id}/approve`, { method: "POST" });

export const rejectListing = (id: number, reason: string) =>
  authed<AdminListing>(`/api/v1/admin/listings/${id}/reject`, { method: "POST", body: json({ reason }) });

/** The statuses an admin can filter by, in the order the tabs appear. Mirrors ModerationQueueQuery. */
/** One review waiting on a moderator. The reviewer is identified by phone, which is not public. */
export type ModerationReview = {
  id: number;
  listingId: number;
  listingName: string;
  rating: number;
  body: string;
  reviewerPhone: string;
  createdAt: string;
  /** The listing's public page, or null when it has no primary category and so has no page. */
  listingUrl: string | null;
};

export type ModerationReviewPage = {
  items: ModerationReview[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

export const REVIEW_STATUSES = ["pending", "approved", "rejected"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export const getReviewQueue = (status: string, page: number) =>
  authed<ModerationReviewPage>(
    '/api/v1/admin/reviews?status=' + encodeURIComponent(status) + '&page=' + page,
  );

export const approveReview = (id: number) =>
  authed<void>('/api/v1/admin/reviews/' + id + '/approve', {
    method: 'POST',
    body: JSON.stringify({ note: null }),
  });

/** The note is what the reviewer reads, so a rejection should always carry one. */
export const rejectReview = (id: number, note: string) =>
  authed<void>('/api/v1/admin/reviews/' + id + '/reject', {
    method: 'POST',
    body: JSON.stringify({ note: note.trim() === '' ? null : note.trim() }),
  });

/** Takes a live listing off the public site. The reason is shown to the owner. */
export const suspendListing = (id: number, reason: string) =>
  authed<AdminListing>('/api/v1/admin/listings/' + id + '/suspend', {
    method: 'POST',
    body: JSON.stringify({ reason }),
  });

export const reinstateListing = (id: number) =>
  authed<AdminListing>('/api/v1/admin/listings/' + id + '/reinstate', { method: 'POST' });

/** One abuse report. `subjectName` is the business it is about, whichever kind of subject it is. */
export type AbuseReport = {
  id: number;
  subjectType: "listing" | "review";
  subjectId: number;
  subjectName: string;
  reviewBody: string | null;
  reason: string;
  details: string | null;
  status: string;
  resolutionNote: string | null;
  createdAt: string;
};

export type AbuseReportPage = {
  items: AbuseReport[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

export const REPORT_STATUSES = ["open", "actioned", "dismissed"] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

/** The API's reason codes, in plain words for the queue. */
export const REPORT_REASON_LABELS: Record<string, string> = {
  not_a_real_business: "Not a real business",
  wrong_details: "The details are wrong",
  closed_down: "Closed down",
  offensive_content: "Offensive content",
  spam: "Spam",
  other: "Something else",
};

export const getReportQueue = (status: string, page: number) =>
  authed<AbuseReportPage>(
    '/api/v1/admin/reports?status=' + encodeURIComponent(status) + '&page=' + page,
  );

/** Records that something was done about the subject. Acting on it is a separate, audited action. */
export const actionReport = (id: number, note: string) =>
  authed<void>('/api/v1/admin/reports/' + id + '/action', {
    method: 'POST',
    body: JSON.stringify({ note: note.trim() === '' ? null : note.trim() }),
  });

export const dismissReport = (id: number, note: string) =>
  authed<void>('/api/v1/admin/reports/' + id + '/dismiss', {
    method: 'POST',
    body: JSON.stringify({ note: note.trim() === '' ? null : note.trim() }),
  });

export const QUEUE_STATUSES = ["pending_review", "active", "rejected", "draft", "suspended"] as const;

export function describeStatus(status: string): { label: string; tone: "grey" | "amber" | "green" | "red" } {
  switch (status) {
    case "pending_review":
      return { label: "Waiting for review", tone: "amber" };
    case "active":
      return { label: "Live", tone: "green" };
    case "rejected":
      return { label: "Rejected", tone: "red" };
    case "draft":
      return { label: "Draft", tone: "grey" };
    case "suspended":
      return { label: "Suspended", tone: "red" };
    default:
      return { label: status, tone: "grey" };
  }
}

/**
 * Short, unambiguous date and time for a reviewer, in India Standard Time.
 *
 * These screens render on the server, so the zone can never be "whatever the runtime is": on
 * Vercel that is UTC, and a reviewer in Hyderabad was reading timestamps 5.5 hours behind their
 * own watch. @hl/dates pins the zone. See that package for the whole story.
 */
export const formatWhen = (value: string | null): string => formatDateTime(value);

// ---- the taxonomy: categories, subcategories and Hyderabad's localities
// These are admin endpoints, not the public ones: they list inactive rows too, because this is the
// screen where an admin turns one back on, and they carry the listing counts the delete button needs.
export type AdminCategory = {
  id: number;
  level: number;
  parentId: number | null;
  slug: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  /** Listings on this category right now. Any at all, and it cannot be deleted. */
  listingCount: number;
  children: AdminCategory[];
};

export type AdminCity = { id: number; slug: string; name: string; state: string; isActive: boolean };

export type AdminLocality = {
  id: number;
  cityId: number;
  citySlug: string;
  slug: string;
  name: string;
  latitude: number;
  longitude: number;
  pincode: string | null;
  isActive: boolean;
  listingCount: number;
};

/**
 * One segment: the top tier of the taxonomy (Segment > Category > Subcategory, S0030).
 *
 * It is a row in the same table as categories, at level 0, which is why renaming, reordering,
 * retiring and deleting one all go through the category endpoints -- those work on a row at any
 * tier. Only creating one and moving a category between segments need their own routes.
 */
export type AdminSegment = {
  id: number;
  slug: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  categoryCount: number;
};

/**
 * An owner's edit to a listing that is already published, waiting for a decision (S0031).
 *
 * The listing itself is untouched while this exists: the public page serves the approved version,
 * so approving publishes the change and rejecting leaves the site exactly as it is.
 */
export type ListingChangeQueueItem = {
  listingId: number;
  listingName: string;
  listingStatus: string;
  localityName: string;
  /** `pending_review` is in the queue; `rejected` is waiting on its owner; `draft` is private. */
  status: "draft" | "pending_review" | "rejected";
  submittedAt: string | null;
  updatedAt: string;
  /** How many detail fields differ from what is published, so a queue can be triaged. */
  fieldsChanged: number;
  /** How many of the four other sections differ: photos, hours, about, links (S0034). */
  sectionsChanged: number;
};

/** One item within a section, and what the proposed version does to it. */
export type ListingChangeSectionItem = {
  label: string;
  detail: string | null;
  /** `same`, `added`, `removed` or `moved`. Only the first means nothing happens to it. */
  state: "same" | "added" | "removed" | "moved";
};

/**
 * One section of the listing, compared.
 *
 * `changes` counts the items added, removed or moved; zero means the section is untouched and the
 * screen can collapse it. The items are the proposed version plus anything that would stop being
 * there -- a moderator has to be able to see what an approval would remove.
 */
export type ListingChangeSection = {
  section: string;
  label: string;
  changes: number;
  items: ListingChangeSectionItem[];
};

export type ListingChangeField = {
  field: string;
  label: string;
  current: string | null;
  proposed: string | null;
  changed: boolean;
};

export type ListingChangeComparison = {
  listingId: number;
  listingName: string;
  listingStatus: string;
  url: string | null;
  status: "draft" | "pending_review" | "rejected";
  submittedAt: string | null;
  reviewNote: string | null;
  fields: ListingChangeField[];
  /** Photos and video, opening hours, about, and links -- every section, every time (S0034). */
  sections: ListingChangeSection[];
};

export const PERMISSION_REVIEW_CHANGES = "listings.review";

export const listListingChanges = (status?: string) =>
  authed<ListingChangeQueueItem[]>(
    "/api/v1/admin/listing-changes" + (status ? "?status=" + encodeURIComponent(status) : ""),
  );

export const getListingChanges = (listingId: number) =>
  authed<ListingChangeComparison>("/api/v1/admin/listing-changes/" + listingId);

/**
 * Publishes an owner's staged edit, and answers with the listing as it now stands.
 *
 * The listing is what the caller needs: an approval can change the category, and therefore the
 * public URL, so the pages to refresh cannot be worked out from what the screen was showing before
 * the decision. This endpoint answered 204 until that was fixed.
 */
export const approveListingChanges = (listingId: number) =>
  authed<AdminListing>("/api/v1/admin/listing-changes/" + listingId + "/approve", { method: "POST" });

export const rejectListingChanges = (listingId: number, reason: string) =>
  authed<void>("/api/v1/admin/listing-changes/" + listingId + "/reject", {
    method: "POST",
    body: json({ reason }),
  });

/**
 * An owner's request for an area or a category that does not exist yet (S0032).
 *
 * Approving one creates the row, through the same INSERT the taxonomy screens use, with the facts
 * only a person has: where an area is on the map, and which category a new subcategory belongs
 * under. `already_exists` is not a rejection -- the owner was right to ask and the note names what
 * to use instead.
 */
export type TaxonomySuggestion = {
  id: number;
  kind: "locality" | "category";
  suggestedName: string;
  status: "pending" | "approved" | "rejected" | "already_exists";
  note: string | null;
  requestedByPhone: string | null;
  requestedByName: string | null;
  listingId: number | null;
  listingName: string | null;
  /** What it became, once approved. */
  resolvedName: string | null;
  createdAt: string;
  reviewedAt: string | null;
  reviewedBy: string | null;
};

export const listSuggestions = (status?: string) =>
  authed<TaxonomySuggestion[]>(
    "/api/v1/admin/suggestions" + (status ? "?status=" + encodeURIComponent(status) : ""),
  );

/** For an area: citySlug, latitude, longitude and an optional pincode. For a category: parentId. */
export const approveSuggestion = (
  id: number,
  input: {
    name?: string;
    citySlug?: string;
    latitude?: number;
    longitude?: number;
    pincode?: string;
    parentId?: number;
    sortOrder?: number;
  },
) => authed<void>("/api/v1/admin/suggestions/" + id + "/approve", { method: "POST", body: json(input) });

export const rejectSuggestion = (id: number, note: string) =>
  authed<void>("/api/v1/admin/suggestions/" + id + "/reject", { method: "POST", body: json({ note }) });

export const markSuggestionExists = (id: number, note: string) =>
  authed<void>("/api/v1/admin/suggestions/" + id + "/already-exists", {
    method: "POST",
    body: json({ note }),
  });

export const getAdminCategories = () => authed<AdminCategory[]>("/api/v1/admin/categories");
export const getAdminSegments = () => authed<AdminSegment[]>("/api/v1/admin/segments");

export const createSegment = (input: { name: string; sortOrder: number }) =>
  authed<AdminSegment>("/api/v1/admin/segments", { method: "POST", body: json(input) });

/** Moves a category under a segment, or out from under one with null. */
export const assignCategorySegment = (id: number, segmentId: number | null) =>
  authed<void>("/api/v1/admin/categories/" + id + "/segment", {
    method: "PUT",
    body: json({ segmentId }),
  });
export const getAdminCities = () => authed<AdminCity[]>("/api/v1/admin/cities");
export const getAdminLocalities = () => authed<AdminLocality[]>("/api/v1/admin/localities");

/** The slug is built from the name by the API and never changes afterwards: see AdminTaxonomyEndpoints. */
export const createCategory = (input: { name: string; parentId: number | null; sortOrder: number }) =>
  authed<AdminCategory>("/api/v1/admin/categories", { method: "POST", body: json(input) });

/** Any field left out keeps its current value. */
export const updateCategory = (
  id: number,
  input: { name?: string; sortOrder?: number; isActive?: boolean },
) => authed<void>("/api/v1/admin/categories/" + id, { method: "PUT", body: json(input) });

export const deleteCategory = (id: number) =>
  authed<void>("/api/v1/admin/categories/" + id, { method: "DELETE" });

export const createLocality = (input: {
  citySlug: string;
  name: string;
  latitude: number;
  longitude: number;
  pincode: string | null;
}) => authed<AdminLocality>("/api/v1/admin/localities", { method: "POST", body: json(input) });

export const updateLocality = (
  id: number,
  input: { name?: string; latitude?: number; longitude?: number; pincode?: string | null; isActive?: boolean },
) => authed<void>("/api/v1/admin/localities/" + id, { method: "PUT", body: json(input) });

export const deleteLocality = (id: number) =>
  authed<void>("/api/v1/admin/localities/" + id, { method: "DELETE" });

// ---------------------------------------------------------------- alerts to business owners
/** A correction request sent to an owner. */
export type ListingAlert = {
  id: number;
  reason: string;
  reasonLabel: string;
  message: string;
  sentByName: string;
  createdAt: string;
  acknowledgedAt: string | null;
};

/**
 * The alerts on a listing, plus the reasons the API will accept.
 *
 * `reasons` is sent by the API rather than listed here so the dropdown is built from the same list
 * the API validates against and the database constrains. A reason hard-coded in this app would be
 * refused at the moment of sending, after the admin had written the whole message.
 */
export type ListingAlerts = { items: ListingAlert[]; reasons: Record<string, string> };

export const getListingAlerts = (id: number) =>
  authed<ListingAlerts>(`/api/v1/admin/listings/${id}/alerts`);

export const sendListingAlert = (id: number, reason: string, message: string) =>
  authed<ListingAlert>(`/api/v1/admin/listings/${id}/alerts`, {
    method: "POST",
    body: json({ reason, message }),
  });

// ---------------------------------------------------------------- blog
export const PERMISSION_BLOG = "blog.manage";
export const PERMISSION_SEO = "seo.manage";

export type BlogSummary = {
  id: number;
  slug: string;
  title: string;
  excerpt: string | null;
  coverImageUrl: string | null;
  authorName: string;
  publishedAt: string | null;
  status: string;
};

export type BlogPost = BlogSummary & { bodyMarkdown: string };

export type BlogPage = { items: BlogSummary[]; page: number; totalPages: number; total: number };

export const getBlogPosts = (page: number) =>
  authed<BlogPage>(`/api/v1/admin/blog?page=${page}`);

export const getBlogPost = (id: number) => authed<BlogPost>(`/api/v1/admin/blog/${id}`);

export const createBlogPost = (input: {
  title: string;
  excerpt: string;
  bodyMarkdown: string;
  coverImageUrl: string;
  publish: boolean;
}) => authed<{ id: number; slug: string }>("/api/v1/admin/blog", { method: "POST", body: json(input) });

/** The slug is never changed by an edit: a published post whose URL moves is a broken link. */
export const updateBlogPost = (
  id: number,
  input: { title: string; excerpt: string; bodyMarkdown: string; coverImageUrl: string },
) => authed<void>(`/api/v1/admin/blog/${id}`, { method: "PUT", body: json({ ...input, publish: false }) });

export const setBlogPostPublished = (id: number, published: boolean) =>
  authed<void>(`/api/v1/admin/blog/${id}/${published ? "publish" : "unpublish"}`, { method: "POST" });

// ---------------------------------------------------------------- SEO metadata
export type PageMeta = {
  id: number;
  /** What staff called this configuration. Several may exist for one page; this tells them apart. */
  name: string;
  /** Whether this configuration is published. Several per page may be (S0036). */
  isActive: boolean;
  /**
   * The first key of the order that decides which live configuration a page renders:
   * `priority DESC, updated_at DESC, id DESC`. Higher wins; 0 means no opinion.
   */
  priority: number;
  entityType: string;
  entityId: number;
  pageKey: string | null;
  metaTitle: string | null;
  metaDescription: string | null;
  metaKeywords: string | null;
  ogImageUrl: string | null;
  noindex: boolean;
  updatedAt: string;
};

/** `staticPages` is the fixed list of page keys the API accepts, so the form cannot offer more. */
export type PageMetaList = { items: PageMeta[]; staticPages: string[] };

export const getPageMetaList = () => authed<PageMetaList>("/api/v1/admin/seo");

/** One listing a title can be written for. `url` is null until it has a primary category. */
export type SeoListing = {
  id: number;
  name: string;
  status: string;
  localityName: string;
  categoryName: string | null;
  url: string | null;
  hasOverride: boolean;
};

/** `truncated` is true when more matched than were returned, so the screen can say "narrow it". */
export type SeoListingSearch = { items: SeoListing[]; total: number; truncated: boolean };

/**
 * Listings matching a name, or the one whose id was typed.
 *
 * Listings are the one entity type the SEO panel could not address: there are thousands, so the
 * dropdown the categories and areas use does not work, and a text box that takes an id would let
 * somebody write a title onto a listing that does not exist. This searches on the SEO permission
 * rather than on listings.view, so writing a title does not require the right to review listings.
 */
export const searchSeoListings = (q: string) =>
  authed<SeoListingSearch>(`/api/v1/admin/seo/listings?q=${encodeURIComponent(q)}`);

export type MetaFields = {
  priority: number;
  metaTitle: string;
  metaDescription: string;
  metaKeywords: string;
  ogImageUrl: string;
  noindex: boolean;
};

/**
 * Adds a configuration to a page.
 *
 * `activate` publishes it. It does not unpublish anything else: a page may have several live
 * configurations, and the one it renders is decided by priority.
 */
export const createPageMeta = (
  input: MetaFields & { entityType: string; key: string; name: string; activate: boolean },
) => authed<PageMeta>("/api/v1/admin/seo", { method: "POST", body: json(input) });

/**
 * Edits one configuration, by its own id.
 *
 * It updates that row in place: the id stays the same and no duplicate is created, which is the
 * difference from the page-addressed endpoint this replaced.
 */
export const updatePageMeta = (id: number, input: MetaFields & { name: string }) =>
  authed<PageMeta>(`/api/v1/admin/seo/${id}`, { method: "PUT", body: json(input) });

/** Publishes this configuration. Nothing else changes. */
export const activatePageMeta = (id: number) =>
  authed<PageMeta>(`/api/v1/admin/seo/${id}/activate`, { method: "POST" });

/** Unpublishes it, keeping it saved. */
export const deactivatePageMeta = (id: number) =>
  authed<PageMeta>(`/api/v1/admin/seo/${id}/deactivate`, { method: "POST" });

/** Removes one configuration. The page keeps the others, or goes back to its own title. */
export const deletePageMeta = (id: number) =>
  authed<void>(`/api/v1/admin/seo/${id}`, { method: "DELETE" });

// ---------------------------------------------------------------- search tuning
export type SearchSynonym = { id: number; term: string; mapsTo: string; isActive: boolean };

export type SearchPlaceholder = { id: number; text: string; sortOrder: number; isActive: boolean };

export type SearchTuning = { synonyms: SearchSynonym[]; placeholders: SearchPlaceholder[] };

export const getSearchTuning = () => authed<SearchTuning>("/api/v1/admin/search");

export const addSynonym = (term: string, mapsTo: string) =>
  authed<SearchSynonym>("/api/v1/admin/search/synonyms", {
    method: "POST",
    body: json({ term, mapsTo, isActive: true }),
  });

export const deleteSynonym = (id: number) =>
  authed<void>(`/api/v1/admin/search/synonyms/${id}`, { method: "DELETE" });

export const addPlaceholder = (text: string, sortOrder: number) =>
  authed<SearchPlaceholder>("/api/v1/admin/search/placeholders", {
    method: "POST",
    body: json({ text, sortOrder, isActive: true }),
  });

export const deletePlaceholder = (id: number) =>
  authed<void>(`/api/v1/admin/search/placeholders/${id}`, { method: "DELETE" });

// ---- the homepage, as staff curate it (S0025) -------------------------------------------------

export type PopularCategory = {
  id: number;
  level: number;
  slug: string;
  name: string;
  /** The top-level category above it, so two subcategories with the same name can be told apart. */
  parentName: string | null;
  sortOrder: number;
  isActive: boolean;
  isPopular: boolean;
  /** Live listings on it. A popular category with none would be an empty shelf. */
  listingCount: number;
  /** The icon name on its homepage card (S0042), or null for the automatic default. */
  iconKey: string | null;
  /**
   * The address of the image staff uploaded for this category (S0047), or null when there is none.
   * It wins over `iconKey` and over the automatic default.
   */
  iconUrl: string | null;
  /** What that image weighs, so the screen can show it against the 100 KB limit. */
  iconByteSize: number | null;
};

export type ScrollingText = {
  id: number;
  message: string;
  /** A site-relative path, or null for a line that is only an announcement. */
  url: string | null;
  sortOrder: number;
  isActive: boolean;
  updatedAt: string;
};

// ---- service requests (S0044) -------------------------------------------------------------------

/** One thing an owner asked us for. */
export type ServiceRequest = {
  id: number;
  serviceKey: string;
  serviceName: string;
  listingId: number | null;
  listingName: string | null;
  userId: number;
  ownerName: string | null;
  ownerPhone: string | null;
  /** new, in_review, accepted, declined or withdrawn. */
  status: string;
  /** What the owner told us. */
  note: string | null;
  /** What we wrote back. The owner is shown this. */
  adminNote: string | null;
  handledBy: string | null;
  createdAt: string;
  updatedAt: string;
};

export const getServiceRequests = (status?: string) =>
  authed<ServiceRequest[]>(
    `/api/v1/admin/service-requests${status && status !== "all" ? `?status=${encodeURIComponent(status)}` : ""}`,
  );

/**
 * Answers a request.
 *
 * `withdrawn` is deliberately not sendable: changing your mind is the owner's to do, and staff
 * recording it for them would put words in somebody's mouth. The API refuses it too.
 */
export const decideServiceRequest = (
  id: number,
  input: { status: "in_review" | "accepted" | "declined"; adminNote: string },
) =>
  authed<void>(`/api/v1/admin/service-requests/${id}`, { method: "PUT", body: json(input) });

export const PERMISSION_SERVICES = "services.manage";

export const getPopularCategories = () =>
  authed<PopularCategory[]>("/api/v1/admin/popular-categories");

export const setCategoryPopular = (id: number, isPopular: boolean) =>
  authed<void>(`/api/v1/admin/popular-categories/${id}`, {
    method: "PUT",
    body: json({ isPopular }),
  });

export const setCategorySortOrder = (id: number, sortOrder: number) =>
  authed<void>(`/api/v1/admin/popular-categories/${id}`, {
    method: "PUT",
    body: json({ sortOrder }),
  });

/**
 * Sets or clears a category's icon.
 *
 * An empty string is sent deliberately, not omitted: the API reads a blank `iconKey` as "take the
 * icon off" and a missing one as "leave it alone", and the picker's "No icon" radio has to be able
 * to mean the first. It refuses a key it does not know, so the panel's own list of icons is a
 * convenience and never the control.
 */
export const setCategoryIcon = (id: number, iconKey: string) =>
  authed<void>(`/api/v1/admin/popular-categories/${id}`, {
    method: "PUT",
    body: json({ iconKey }),
  });

/**
 * Sends one image to be this category's icon.
 *
 * `FormData`, not JSON, so the bytes are not base64'd through a string -- and `send` leaves a
 * non-string body's Content-Type alone for exactly this call. The browser has already checked the
 * size and the signature; the API checks both again from the file's own bytes, and that is the
 * check that decides.
 */
export const uploadCategoryIcon = (id: number, form: FormData) =>
  authed<{ iconUrl: string; iconByteSize: number }>(
    `/api/v1/admin/popular-categories/${id}/icon-image`,
    { method: "POST", body: form },
  );

/** Takes the uploaded image off, so the category goes back to its automatic default icon. */
export const removeCategoryIcon = (id: number) =>
  authed<void>(`/api/v1/admin/popular-categories/${id}/icon-image`, { method: "DELETE" });

export const getScrollingText = () => authed<ScrollingText[]>("/api/v1/admin/scrolling-text");

export const addScrollingText = (message: string, url: string | null, sortOrder: number) =>
  authed<{ id: number }>("/api/v1/admin/scrolling-text", {
    method: "POST",
    body: json({ message, url, sortOrder, isActive: true }),
  });

export const setScrollingTextActive = (id: number, isActive: boolean) =>
  authed<void>(`/api/v1/admin/scrolling-text/${id}`, { method: "PUT", body: json({ isActive }) });

/**
 * Corrects a line's wording, its link or its position.
 *
 * `PUT /scrolling-text/{id}` has accepted all four fields since S0025 and every field on it is
 * optional, so switching a line off never meant retyping it. Nothing here ever sent the other
 * three, though: staff could add a line and delete a line but not fix a typo in one, which is the
 * one thing a strip of announcements most needs.
 *
 * `url` is sent as given, empty string included, because the API tells an empty one from an absent
 * one on purpose: empty removes the link, absent leaves it alone. So this is the call that can also
 * take a link off a line.
 */
export const updateScrollingText = (
  id: number,
  fields: { message: string; url: string; sortOrder: number },
) =>
  authed<void>(`/api/v1/admin/scrolling-text/${id}`, {
    method: "PUT",
    body: json({ message: fields.message, url: fields.url, sortOrder: fields.sortOrder }),
  });

export const deleteScrollingText = (id: number) =>
  authed<void>(`/api/v1/admin/scrolling-text/${id}`, { method: "DELETE" });

/** Curating the homepage: popular categories and the scrolling strip (S0025). */
export const PERMISSION_HOMEPAGE = "homepage.manage";

// ---- your own password -------------------------------------------------------------------------
// Mounted on both staff surfaces, because a session carries one audience or the other. Neither the
// current nor the new password is stored anywhere on this side; they go straight up in the body.

export type PasswordState = { mustChangePassword: boolean };

export const getPasswordState = () => authed<PasswordState>("/api/v1/admin/me/password");

export const changeMyPassword = (input: {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}) => authed<PasswordState>("/api/v1/admin/me/password", { method: "POST", body: json(input) });
