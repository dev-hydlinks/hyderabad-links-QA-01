import { formatDateTime } from "@hl/dates";
import { redirect } from "next/navigation";
import { readTokens } from "./session";
import type { SessionTokens } from "./session-cookies";
import { messageForStatus } from "./api-failure-message";
import {
  INCOMPLETE_BODY_MESSAGE,
  TIMEOUT_MESSAGE,
  failureMessage,
  isTimeout,
  requestSignal,
} from "./request-timeout";

// Server-side only. The browser never calls the API: server components and server actions do,
// attaching the super-admin token from the httpOnly cookie.
const API_BASE_URL = process.env.API_BASE_URL ?? "http://localhost:5080";

export type SuperAdminProfile = {
  id: number;
  email: string;
  displayName: string;
  roles: string[];
  permissions: string[];
};

export type CountRow = { key: string; count: number };

export type Overview = {
  listingsByStatus: CountRow[];
  listingsByPlan: CountRow[];
  businesses: number;
  owners: number;
  adminAccounts: number;
  pendingReviews: number;
  openReports: number;
  newEnquiries: number;
};

export type AdminAccount = {
  id: number;
  email: string;
  displayName: string;
  status: string;
  roles: string[];
  /** False until the account has set up an authenticator. It cannot sign in without one. */
  mfaEnrolled: boolean;
  unusedRecoveryCodes: number;
  lastSignInAt: string | null;
  createdAt: string;
};

export type Role = {
  slug: string;
  name: string;
  permissions: string[];
  description: string | null;
  /** True for the two roles the reference seed owns. They are always present. */
  isSystem: boolean;
  /** Active accounts holding it. */
  adminCount: number;
  /** Permissions deliberately taken away (S0043). A deployment will not grant these back. */
  revoked: string[];
};

/** One permission, with what the screen needs to warn about it. */
export type Permission = {
  code: string;
  description: string;
  /** "admin" or "super_admin": which surface may check it. */
  surface: string;
  /** True for `admins.manage` only: holding it is what issues a super-admin token. */
  grantsSuperAdmin: boolean;
  /** True when no endpoint checks it any more. */
  obsolete: boolean;
};

export type AuditEntry = {
  id: number;
  occurredAt: string;
  actorType: string;
  /** Null when the account that acted has since been deleted: the log outlives it. */
  actorName: string | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  details: string | null;
};

export type AuditPage = {
  items: AuditEntry[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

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
 * The same reasoning as `readJson` in `admin-api.ts`: a 200 with an empty or truncated body threw
 * out of `send`, past every caller's `result.ok` check, and took the screen down as a
 * `SyntaxError`. It is a failed call, and every caller already knows how to show one.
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
  /* Only a string body is JSON. A `FormData` body -- the staff media upload is the one caller --
     must be left alone: fetch sets `multipart/form-data` with the boundary it generated, and
     overwriting that header with `application/json` produces a request the API cannot parse at all.
     Every other caller builds its body with `json()`, which returns a string, so this is the same
     header they always got. */
  if (typeof init.body === "string") headers.set("Content-Type", "application/json");
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
  let response: Response;
  try {
    /* `signal` after the spread so it takes effect, and built from `init.signal` rather than
       instead of it, so a caller that passed one keeps being able to cancel. */
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      headers,
      cache: "no-store",
      signal: requestSignal(init.signal),
    });
  } catch (error) {
    return { ok: false, status: 0, message: failureMessage(error), fieldErrors: {} };
  }
  if (!response.ok) return toFailure(response);
  if (response.status === 204) return { ok: true, data: undefined as T };
  return readJson<T>(response);
}

/** Calls a super-admin endpoint with the stored token. No token, or a rejected one, means sign in again. */
async function authed<T>(path: string, init: RequestInit = {}): Promise<ApiResult<T>> {
  const { access } = await readTokens("super");
  if (!access) redirect("/login/reset?surface=super");
  const result = await send<T>(path, init, access);
  if (!result.ok && result.status === 401) redirect("/login/reset?surface=super");
  return result;
}

const json = (value: unknown): string => JSON.stringify(value);

// ---- sign in -----------------------------------------------------------------------------------
// Signing in uses the *admin* auth endpoints: there is one staff sign-in, and it is the same
// password and the same authenticator. What differs is which token this site keeps — see
// session-cookies.ts.

export type MfaRequired = { stage: "mfa" | "enroll"; mfaToken: string; expiresInSeconds: number };

export type Enrollment = { secret: string; otpauthUri: string };

/**
 * `superAdminAccessToken` is present only for an account holding `admins.manage`. An ordinary
 * administrator can sign in here and will be told they have no platform access, rather than being
 * shown a site whose every request would then be refused.
 */
export type StaffSession = SessionTokens & { superAdminAccessToken?: string | null };

export type Enrolled = StaffSession & { recoveryCodes: string[] };

export const staffLogin = (email: string, password: string) =>
  send<MfaRequired>("/api/v1/auth/admin/login", { method: "POST", body: json({ email, password }) });

export const startEnrollment = (mfaToken: string) =>
  send<Enrollment>("/api/v1/auth/admin/mfa/enroll/start", { method: "POST" }, mfaToken);

export const confirmEnrollment = (mfaToken: string, code: string) =>
  send<Enrolled>("/api/v1/auth/admin/mfa/enroll/confirm", { method: "POST", body: json({ code }) }, mfaToken);

export const verifyMfa = (mfaToken: string, input: { code?: string; recoveryCode?: string }) =>
  send<StaffSession>("/api/v1/auth/admin/mfa/verify", { method: "POST", body: json(input) }, mfaToken);

export const staffLogout = (refreshToken: string) =>
  send<void>("/api/v1/auth/admin/logout", { method: "POST", body: json({ refreshToken }) });

// ---- platform administration -----------------------------------------------------------------
export const getProfile = () => authed<SuperAdminProfile>("/api/v1/super-admin/me");
export const getOverview = () => authed<Overview>("/api/v1/super-admin/overview");
export const listAdmins = () => authed<AdminAccount[]>("/api/v1/super-admin/admins");
export const listRoles = () => authed<Role[]>("/api/v1/super-admin/roles");

export const listPermissions = () => authed<Permission[]>("/api/v1/super-admin/permissions");

export const createRole = (input: { name: string; description: string; permissions: string[] }) =>
  authed<{ slug: string }>("/api/v1/super-admin/roles", { method: "POST", body: json(input) });

export const updateRole = (slug: string, input: { name: string; description: string }) =>
  authed<void>(`/api/v1/super-admin/roles/${encodeURIComponent(slug)}`, {
    method: "PUT",
    body: json(input),
  });

/**
 * Replaces a role's permissions with the set given.
 *
 * Everything not in the list is revoked, and the API records each removal so the reference seed
 * cannot grant it back on the next deployment -- which is what used to happen, silently.
 */
export const setRolePermissions = (slug: string, permissions: string[]) =>
  authed<void>(`/api/v1/super-admin/roles/${encodeURIComponent(slug)}/permissions`, {
    method: "PUT",
    body: json({ permissions }),
  });

export const setAdminRoles = (id: number, roles: string[]) =>
  authed<void>(`/api/v1/super-admin/admins/${id}/roles`, { method: "PUT", body: json({ roles }) });

export const setAdminStatus = (id: number, status: "active" | "disabled") =>
  authed<void>(`/api/v1/super-admin/admins/${id}/status`, { method: "PUT", body: json({ status }) });

export const resetAdminMfa = (id: number) =>
  authed<void>(`/api/v1/super-admin/admins/${id}/reset-mfa`, { method: "POST" });

export const getAudit = (options: { action?: string; entityType?: string; page?: number } = {}) => {
  const query = new URLSearchParams();
  if (options.action) query.set("action", options.action);
  if (options.entityType) query.set("entityType", options.entityType);
  if (options.page && options.page > 1) query.set("page", String(options.page));
  const suffix = query.toString();
  return authed<AuditPage>("/api/v1/super-admin/audit" + (suffix ? "?" + suffix : ""));
};

/**
 * Short, unambiguous date and time for a reviewer, in India Standard Time.
 *
 * These screens render on the server, so the zone can never be "whatever the runtime is": on
 * Vercel that is UTC, and a reviewer in Hyderabad was reading timestamps 5.5 hours behind their
 * own watch. @hl/dates pins the zone. See that package for the whole story.
 */
export const formatWhen = (value: string | null): string => formatDateTime(value);

// ---- listings: add, correct, archive, delete
// These moved off the admin surface: an admin reviews what owners submit, and writing a listing is
// platform work. Mirrors BusinessDirectory.Api.Endpoints.SuperAdminListingEndpoints.
export const PERMISSION_LISTINGS_CREATE = "listings.create";
export const PERMISSION_LISTINGS_EDIT = "listings.edit";
export const PERMISSION_LISTINGS_DELETE = "listings.delete";

export type ListingRow = {
  id: number;
  name: string;
  slug: string;
  status: string;
  localityName: string;
  categoryName: string | null;
  phonePrimary: string;
  /** Paid up right now, from the entitlement view — not what the listing once bought. */
  isVerified: boolean;
  paidUntil: string | null;
  createdAt: string;
  /** When a super admin put this on the homepage Featured shelf, or null (S0017). */
  featuredAt: string | null;
  /**
   * Whether a subscription or a payment points at this listing: the exact condition the API's
   * delete blocks on, so the row's confirmation cannot promise something the API will refuse.
   */
  hasFinancialHistory: boolean;
};

export type ListingPage = {
  items: ListingRow[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

/** The same shape the admin site reads, because both surfaces describe a listing identically. */
export type ListingDetail = {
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
  isVerified: boolean;
  paidUntil: string | null;
  /** When a super admin put this on the homepage Featured shelf, or null (S0017). */
  featuredAt: string | null;
  /** The person a visitor is told to ask for (S0041), or null. */
  managedBy: string | null;
  /** Whether a subscription or a payment points at it. Decides which deletion is being confirmed. */
  hasFinancialHistory: boolean;
};

export const LISTING_STATUSES = ["pending_review", "active", "rejected", "draft", "suspended", "archived"] as const;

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
    case "archived":
      return { label: "Archived", tone: "grey" };
    default:
      return { label: status, tone: "grey" };
  }
}

/** The plan filters behind Free Listings and Verified Listings. */
export const LISTING_PLANS = ["free", "verified"] as const;
export type ListingPlan = (typeof LISTING_PLANS)[number];

export const listListings = (
  options: { q?: string; status?: string; plan?: string; page?: number } = {},
) => {
  const query = new URLSearchParams();
  if (options.q) query.set("q", options.q);
  if (options.status) query.set("status", options.status);
  if (options.plan) query.set("plan", options.plan);
  query.set("page", String(options.page ?? 1));
  return authed<ListingPage>(`/api/v1/super-admin/listings?${query.toString()}`);
};

export const getListing = (id: number) => authed<ListingDetail>(`/api/v1/super-admin/listings/${id}`);

/** Takes a listing off the public site and keeps everything attached to it. Always available. */
export const archiveListing = (id: number) =>
  authed<void>(`/api/v1/super-admin/listings/${id}/archive`, { method: "POST" });

/**
 * Removes the listing outright.
 *
 * `acknowledgeFinancialHistory` is what the second confirmation dialog sends. Without it the API
 * still refuses a listing carrying a subscription or a payment, with a 409 and the counts -- that
 * safeguard is unchanged, and this flag does not weaken it: `listings.delete` is still checked
 * against a super-admin token on every call, so the flag only says that the person was told what
 * the listing carries. With it, the API copies each subscription period into
 * `dbo.retained_subscriptions` and takes every payment row out of the delete's cascade before the
 * listing goes (S0046), so nothing financial is erased either way.
 */
export const deleteListing = (id: number, acknowledgeFinancialHistory = false) =>
  authed<void>(
    `/api/v1/super-admin/listings/${id}` +
      (acknowledgeFinancialHistory ? "?acknowledgeFinancialHistory=true" : ""),
    { method: "DELETE" },
  );

// ---- reference data for the listing form (public endpoints, no token needed)
export type SubCategory = { slug: string; name: string };
export type Category = { slug: string; name: string; children: SubCategory[] };
export type Locality = { slug: string; name: string };

/** The city the directory covers today. Localities are listed per city. */
export const DEFAULT_CITY = "hyderabad";

async function getPublic<T>(path: string, fallback: T): Promise<T> {
  const result = await send<T>(path, { method: "GET" });
  return result.ok ? result.data : fallback;
}

export const getCategories = () => getPublic<Category[]>("/api/v1/public/categories", []);
export const getLocalities = () => getPublic<Locality[]>(`/api/v1/public/cities/${DEFAULT_CITY}/localities`, []);

/** What the listing form sends. The API trims and validates every field again. */
export type ListingFormInput = {
  name: string;
  description: string;
  categorySlug: string;
  localitySlug?: string;
  addressLine: string;
  pincode: string;
  phonePrimary: string;
  phoneWhatsapp: string;
  websiteUrl: string;
  managedBy: string;
};

const orNull = (value: string | undefined) => (value && value.trim() !== "" ? value.trim() : null);

function toPayload(input: ListingFormInput) {
  return {
    name: orNull(input.name),
    description: orNull(input.description),
    categorySlug: orNull(input.categorySlug),
    localitySlug: orNull(input.localitySlug),
    addressLine: orNull(input.addressLine),
    pincode: orNull(input.pincode),
    phonePrimary: orNull(input.phonePrimary),
    phoneWhatsapp: orNull(input.phoneWhatsapp),
    websiteUrl: orNull(input.websiteUrl),
    /* Sent on every save, blank included, because the API takes this field as given rather than
       merging it -- which is what lets a super admin clear a name as well as set one. */
    managedBy: orNull(input.managedBy),
  };
}

export const createListing = (input: ListingFormInput) =>
  authed<ListingDetail>("/api/v1/super-admin/listings", { method: "POST", body: JSON.stringify(toPayload(input)) });

/** The area is fixed after creation — it is part of the public URL — so it is never sent on an edit. */
export const updateListing = (id: number, input: ListingFormInput) =>
  authed<ListingDetail>(`/api/v1/super-admin/listings/${id}`, {
    method: "PUT",
    body: JSON.stringify(toPayload({ ...input, localitySlug: undefined })),
  });

// ---------------------------------------------------------------- alerts and the Featured shelf
/** Choosing the homepage Featured shelf. Super-admin only, and the admin role does not hold it. */
export const PERMISSION_LISTINGS_FEATURE = "listings.feature";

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
 * The alerts on a listing, plus the reasons the API accepts.
 *
 * `reasons` comes from the API so the dropdown is built from the same list the API validates
 * against and the database constrains. A reason hard-coded here would be refused at the moment of
 * sending, after the whole message had been written.
 */
export type ListingAlerts = { items: ListingAlert[]; reasons: Record<string, string> };

export const getListingAlerts = (id: number) =>
  authed<ListingAlerts>(`/api/v1/super-admin/listings/${id}/alerts`);

export const sendListingAlert = (id: number, reason: string, message: string) =>
  authed<ListingAlert>(`/api/v1/super-admin/listings/${id}/alerts`, {
    method: "POST",
    body: json({ reason, message }),
  });

/** One listing on the homepage Featured shelf. */
export type FeaturedRow = {
  id: number;
  name: string;
  status: string;
  url: string | null;
  featuredAt: string;
  /** Null when the admin who chose it has since been removed. */
  featuredBy: string | null;
  /** The shelf it is on, or null for the default Featured strip. */
  homepageGroupId: number | null;
};

/** `remaining` is sent so a full shelf disables the button rather than offering a refused action. */
export type FeaturedList = { items: FeaturedRow[]; max: number; remaining: number };

export const getFeatured = () => authed<FeaturedList>("/api/v1/super-admin/listings/featured");

/** Featuring one that is already featured moves it to the front, which is the only ordering there is. */
export const featureListing = (id: number) =>
  authed<void>(`/api/v1/super-admin/listings/${id}/featured`, { method: "PUT" });

export const unfeatureListing = (id: number) =>
  authed<void>(`/api/v1/super-admin/listings/${id}/featured`, { method: "DELETE" });

// ---------------------------------------------------------------- homepage groups
export type HomepageGroup = {
  id: number;
  slug: string;
  title: string;
  subtitle: string | null;
  sortOrder: number;
  isActive: boolean;
  listingCount: number;
};

/** `maxActive` is the cap the API enforces, so the UI can say so before a save is refused. */
export type HomepageGroupList = { items: HomepageGroup[]; maxActive: number };

export const getHomepageGroups = () =>
  authed<HomepageGroupList>("/api/v1/super-admin/homepage-groups");

export const createHomepageGroup = (input: {
  title: string;
  subtitle: string;
  sortOrder: number;
  isActive: boolean;
}) => authed<HomepageGroup>("/api/v1/super-admin/homepage-groups", { method: "POST", body: json(input) });

/** The slug never changes: it is how the group is addressed, like a listing's or a post's. */
export const updateHomepageGroup = (
  id: number,
  input: { title: string; subtitle: string; sortOrder: number; isActive: boolean },
) => authed<void>(`/api/v1/super-admin/homepage-groups/${id}`, { method: "PUT", body: json(input) });

/** Listings in a deleted group stay featured and fall back to the default shelf. */
export const deleteHomepageGroup = (id: number) =>
  authed<void>(`/api/v1/super-admin/homepage-groups/${id}`, { method: "DELETE" });

/** Moves a featured listing onto a named shelf. Group 0 means the default shelf. */
export const featureListingInGroup = (listingId: number, groupId: number) =>
  authed<void>(`/api/v1/super-admin/listings/${listingId}/featured/group/${groupId}`, { method: "PUT" });

// ---- listings by category, and the people who own them ----------------------------------------

export const PERMISSION_USERS_VIEW = "users.view";
export const PERMISSION_ADMINS_MANAGE = "admins.manage";

/** One category or subcategory with what is filed under it. `parentSlug` is null at the top level. */
export type CategoryCount = {
  id: number;
  level: number;
  slug: string;
  name: string;
  parentSlug: string | null;
  parentName: string | null;
  isActive: boolean;
  /** Live listings whose primary category this is. */
  activeCount: number;
  /** Listings filed here in any status, drafts and suspended ones included. */
  totalCount: number;
};

export type AccountRow = {
  id: number;
  phoneE164: string;
  name: string | null;
  email: string | null;
  status: string;
  phoneVerified: boolean;
  listingCount: number;
  createdAt: string;
};

export type AccountPage = {
  items: AccountRow[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

export type AccountListing = {
  id: number;
  name: string;
  slug: string;
  status: string;
  localityName: string;
};

export type AccountDetail = { account: AccountRow; listings: AccountListing[] };

export const getCategoryCounts = () =>
  authed<CategoryCount[]>("/api/v1/super-admin/category-counts");

/** The listings filed under one category, for the drill-in from a count. */
export const listListingsInCategory = (category: string, page = 1) => {
  const query = new URLSearchParams({ category, page: String(page) });
  return authed<ListingPage>(`/api/v1/super-admin/listings?${query.toString()}`);
};

export const listAccounts = (options: { q?: string; status?: string; page?: number } = {}) => {
  const query = new URLSearchParams();
  if (options.q) query.set("q", options.q);
  if (options.status) query.set("status", options.status);
  query.set("page", String(options.page ?? 1));
  return authed<AccountPage>(`/api/v1/super-admin/accounts?${query.toString()}`);
};

export const getAccount = (id: number) =>
  authed<AccountDetail>(`/api/v1/super-admin/accounts/${id}`);

export const setAccountStatus = (id: number, status: "active" | "suspended") =>
  authed<void>(`/api/v1/super-admin/accounts/${id}/status`, {
    method: "PUT",
    body: json({ status }),
  });

// ---- staff editing a listing's written content -------------------------------------------------

/** A collection with the plan's allowance beside it, so a screen can say why a slot is refused. */
export type Allowanced<T> = { items: T[]; limit: number; used: number; planName: string };

/**
 * The links collection, which is the one with no allowance.
 *
 * Links became unlimited on every plan in S0029, so the API sends `limit: null` here. It has a type
 * of its own rather than widening `Allowanced` because FAQs and content sections still have real
 * numeric limits, and making their screens handle a null that cannot happen would be the wrong
 * trade.
 */
export type UnlimitedAllowanced<T> = {
  items: T[];
  /** Null means unlimited, which is every plan today. */
  limit: number | null;
  used: number;
  planName: string;
};

export type ListingFaq = { id: number; question: string; answer: string; sortOrder: number };

export type ListingContentSection = {
  id: number;
  heading: string;
  body: string;
  sortOrder: number;
};

export type ListingLink = {
  id: number;
  linkType: string;
  label: string;
  url: string;
  sortOrder: number;
};

export const getListingFaqs = (id: number) =>
  authed<Allowanced<ListingFaq>>(`/api/v1/super-admin/listings/${id}/faqs`);

export const addListingFaq = (id: number, question: string, answer: string) =>
  authed<ListingFaq>(`/api/v1/super-admin/listings/${id}/faqs`, {
    method: "POST",
    body: json({ question, answer }),
  });

export const deleteListingFaq = (id: number, faqId: number) =>
  authed<void>(`/api/v1/super-admin/listings/${id}/faqs/${faqId}`, { method: "DELETE" });

export const getListingContent = (id: number) =>
  authed<Allowanced<ListingContentSection>>(`/api/v1/super-admin/listings/${id}/content`);

export const addListingContent = (id: number, heading: string, body: string) =>
  authed<ListingContentSection>(`/api/v1/super-admin/listings/${id}/content`, {
    method: "POST",
    body: json({ heading, body }),
  });

export const deleteListingContent = (id: number, sectionId: number) =>
  authed<void>(`/api/v1/super-admin/listings/${id}/content/${sectionId}`, { method: "DELETE" });

export const getListingLinks = (id: number) =>
  authed<UnlimitedAllowanced<ListingLink>>(`/api/v1/super-admin/listings/${id}/links`);

export const addListingLink = (id: number, linkType: string, label: string, url: string) =>
  authed<ListingLink>(`/api/v1/super-admin/listings/${id}/links`, {
    method: "POST",
    body: json({ linkType, label, url }),
  });

export const deleteListingLink = (id: number, linkId: number) =>
  authed<void>(`/api/v1/super-admin/listings/${id}/links/${linkId}`, { method: "DELETE" });

/** The link types `listing_links_type_check` allows, for the picker. */
export const LINK_TYPES = [
  "website",
  "instagram",
  "facebook",
  "youtube",
  "linkedin",
  "x",
  "other",
] as const;

// ---- admin account management ------------------------------------------------------------------
// The Admin Accounts screen (S0028). Creating, editing, resetting a password and ending sessions;
// roles, status and reset-MFA are above, unchanged.
//
// A password only ever travels one way: up, in the body of a request. The one exception is the
// temporary password the API echoes back when it is set, so it can be handed to the person once.
// Nothing here stores it, and no response ever carries a hash.

export type AdminSummary = {
  total: number;
  active: number;
  superAdmins: number;
  disabled: number;
};

export type AdminRow = {
  id: number;
  email: string;
  displayName: string;
  status: string;
  roles: string[];
  mfaEnrolled: boolean;
  unusedRecoveryCodes: number;
  mustChangePassword: boolean;
  locked: boolean;
  lastLoginAt: string | null;
  passwordChangedAt: string | null;
  createdAt: string;
};

export type AdminPage = {
  items: AdminRow[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

export type AdminSession = {
  createdAt: string;
  expiresAt: string;
  revoked: boolean;
  ip: string | null;
};

export type AdminDetail = {
  account: AdminRow;
  activeSessions: number;
  lockedUntil: string | null;
  failedLoginCount: number;
  invitedByName: string | null;
  recentSessions: AdminSession[];
};

export type AdminFilters = {
  search?: string;
  role?: string;
  status?: string;
  sort?: string;
  page?: number;
};

export const getAdminSummary = () => authed<AdminSummary>("/api/v1/super-admin/admins/summary");

export function listAdminPage(filters: AdminFilters = {}) {
  const query = new URLSearchParams();
  if (filters.search) query.set("search", filters.search);
  if (filters.role && filters.role !== "all") query.set("role", filters.role);
  if (filters.status && filters.status !== "all") query.set("status", filters.status);
  if (filters.sort) query.set("sort", filters.sort);
  if (filters.page && filters.page > 1) query.set("page", String(filters.page));
  const suffix = query.toString();
  return authed<AdminPage>(`/api/v1/super-admin/admins/page${suffix ? `?${suffix}` : ""}`);
}

export const getAdminDetail = (id: number) => authed<AdminDetail>(`/api/v1/super-admin/admins/${id}`);

/** The response carries the temporary password once. Show it, then forget it. */
export const createAdmin = (input: {
  email: string;
  displayName: string;
  password: string;
  confirmPassword: string;
  role: string;
}) => authed<{ id: number; temporaryPassword: string }>("/api/v1/super-admin/admins", {
  method: "POST",
  body: json(input),
});

export const editAdmin = (id: number, input: { email: string; displayName: string }) =>
  authed<void>(`/api/v1/super-admin/admins/${id}`, { method: "PUT", body: json(input) });

export const resetAdminPassword = (id: number, input: { password: string; confirmPassword: string }) =>
  authed<{ id: number; temporaryPassword: string }>(`/api/v1/super-admin/admins/${id}/password`, {
    method: "POST",
    body: json(input),
  });

export const revokeAdminSessions = (id: number) =>
  authed<void>(`/api/v1/super-admin/admins/${id}/revoke-sessions`, { method: "POST" });

// ---- your own password -------------------------------------------------------------------------
// Mounted on both staff surfaces, because a session carries one audience or the other. Neither the
// current nor the new password is stored anywhere on this side; they go straight up in the body.

export type PasswordState = { mustChangePassword: boolean };

export const getPasswordState = () => authed<PasswordState>("/api/v1/super-admin/me/password");

export const changeMyPassword = (input: {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}) => authed<PasswordState>("/api/v1/super-admin/me/password", { method: "POST", body: json(input) });

// ---- subscriptions -----------------------------------------------------------------------------
/**
 * Who is paying, what for, and until when.
 *
 * Read-only, because the API is: there is no endpoint to grant a plan, extend a period, change a
 * price or refund a payment. Each of those is money, and nothing in this project changes payment
 * behaviour without the owner's say-so. `canWrite` comes back false for that reason, and the screen
 * says so in one place rather than drawing buttons that would be refused.
 */
export const PERMISSION_PLANS_MANAGE = "plans.manage";

export type SubscriptionRow = {
  listingId: number;
  listingName: string;
  listingStatus: string;
  localityName: string;
  ownerPhone: string | null;
  /** What is in force now: 'free' the moment a period lapses, worked out against the clock. */
  effectivePlanSlug: string;
  effectivePlanName: string;
  verified: boolean;
  paidUntil: string | null;
  /** Whole days left, negative once past, null when nothing was ever bought. */
  daysRemaining: number | null;
  /** What was last bought, which is what lets a lapsed listing say which plan it had. */
  subscribedPlanSlug: string;
  lastPaymentAt: string | null;
  lastPaymentStatus: string | null;
  lastPaymentPaise: number | null;
  /** The provider's reference, for reconciliation. An identifier, not a credential. */
  lastPaymentReference: string | null;

  /**
   * How the period in force came about: `payment` or `complimentary` (S0033). Null when there is
   * none.
   *
   * This is what keeps a gift from being read as revenue. A complimentary period grants exactly
   * what a paid one grants -- the entitlements view does not care how a subscription arrived -- so
   * without this the two are indistinguishable in any report.
   */
  source: "payment" | "complimentary" | null;
  /** Why it was granted, for a complimentary period. */
  grantReason: string | null;
  /** Who granted it. Null when that admin account has since been removed. */
  grantedBy: string | null;
  /** The listing's public page, so an action can refresh what it may show. Null without a category. */
  url: string | null;
};

export type SubscriptionSummary = {
  listings: number;
  verified: number;
  expiring: number;
  lapsed: number;
  neverPaid: number;
  paidPayments: number;
  paidPaiseAllTime: number;
  paidPaiseLast30Days: number;
  refundedPayments: number;
  failedPayments: number;
  /** Periods in force that nobody paid for. Counted apart from `verified` deliberately. */
  complimentary: number;
};

export type PlanRow = {
  slug: string;
  name: string;
  pricePaise: number;
  photoLimit: number;
  videoLimit: number;
  logoLimit: number;
  faqLimit: number;
  contentSectionLimit: number;
  grantsVerifiedBadge: boolean;
  mediaLimitsConfirmed: boolean;
  isActive: boolean;
  listingsOnPlan: number;
};

export type SubscriptionsPage = {
  items: SubscriptionRow[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  state: string;
  summary: SubscriptionSummary;
  plans: PlanRow[];
  canWrite: boolean;
};

export const listSubscriptions = (input: { state?: string; page?: number }) => {
  const query = new URLSearchParams();
  if (input.state) query.set("state", input.state);
  if (input.page && input.page > 1) query.set("page", String(input.page));
  const suffix = query.toString();
  return authed<SubscriptionsPage>("/api/v1/super-admin/subscriptions" + (suffix ? "?" + suffix : ""));
};

/**
 * Granting, extending, moving and ending a period by hand (S0033).
 *
 * Every one of these needs a reason, which is stored on the subscription and read months later.
 * None of them writes a payment record: a complimentary period is a subscription with no payment
 * behind it, and `source` says so. Ending a *paid* period is refused by the API -- that would be a
 * refund, which is an operation for the payment provider and one this project does not perform.
 */
export const grantSubscription = (
  listingId: number,
  input: { planSlug: string; months: number; reason: string },
) =>
  authed<void>("/api/v1/super-admin/subscriptions/" + listingId + "/grant", {
    method: "POST",
    body: json(input),
  });

export const extendSubscription = (listingId: number, input: { months: number; reason: string }) =>
  authed<void>("/api/v1/super-admin/subscriptions/" + listingId + "/extend", {
    method: "POST",
    body: json(input),
  });

export const changeSubscriptionPlan = (
  listingId: number,
  input: { planSlug: string; reason: string },
) =>
  authed<void>("/api/v1/super-admin/subscriptions/" + listingId + "/plan", {
    method: "POST",
    body: json(input),
  });

export const revokeSubscription = (listingId: number, input: { reason: string }) =>
  authed<void>("/api/v1/super-admin/subscriptions/" + listingId + "/revoke", {
    method: "POST",
    body: json(input),
  });

/** Paise to rupees, the way the pricing page does it: no paise are ever shown. */
export const rupees = (paise: number) => "₹" + Math.round(paise / 100).toLocaleString("en-IN");

// ---- opening hours, and what a business offers --------------------------------------------------
/* Staff editing the two parts of a listing that a visitor reads before deciding to call. Both exist
   for the same reason the About and FAQ editors do: a business added by staff has no account to
   write its own. */

/** One opening interval. `opens` and `closes` are "HH:mm"; the column is time(0). */
export type OpeningInterval = { dayOfWeek: number; opens: string; closes: string };

export type OpeningWeek = { intervals: OpeningInterval[] };

export const getListingHours = (id: number) =>
  authed<OpeningWeek>(`/api/v1/super-admin/listings/${id}/hours`);

/**
 * Replaces the whole week.
 *
 * The week is sent at once rather than a row at a time, because the rules that matter -- no
 * overlaps, at most one overnight interval a day -- can only be checked against a whole day. A
 * per-row API lets a caller build an invalid week one valid request at a time.
 */
export const replaceListingHours = (id: number, intervals: OpeningInterval[]) =>
  authed<OpeningWeek>(`/api/v1/super-admin/listings/${id}/hours`, {
    method: "PUT",
    body: json({ intervals }),
  });

export type ListingAttribute = { id: number; kind: string; label: string; sortOrder: number };

export type ListingAttributes = {
  items: ListingAttribute[];
  /** Kind to its display name, from the API, so a new kind needs no change here. */
  kinds: Record<string, string>;
  /** Labels to offer per kind, for the datalist on the form. */
  suggestions: Record<string, string[]>;
  /** The flat cap on offerings and amenities, which no plan changes. */
  maxPerKind: number;
  /** What this listing's plan allows in the languages list: 0 on Free (S0041). */
  languageLimit: number;
  planName: string;
};

export const getListingAttributes = (id: number) =>
  authed<ListingAttributes>(`/api/v1/super-admin/listings/${id}/attributes`);

export const addListingAttribute = (id: number, kind: string, label: string) =>
  authed<ListingAttribute>(`/api/v1/super-admin/listings/${id}/attributes`, {
    method: "POST",
    body: json({ kind, label }),
  });

export const deleteListingAttribute = (id: number, attributeId: number) =>
  authed<void>(`/api/v1/super-admin/listings/${id}/attributes/${attributeId}`, { method: "DELETE" });

// ---- a listing's logo, photos, video and awards -------------------------------------------------

export type MediaItem = {
  id: number;
  kind: string;
  url: string;
  contentType: string;
  byteSize: number;
  width: number | null;
  height: number | null;
  sortOrder: number;
  /** Taken off the public page by staff or by an owner, and kept (S0012). */
  isHidden: boolean;
  createdAt: string;
  /** The heading an award carries (S0041). Null for a logo, a photo and a video. */
  label: string | null;
};

export type MediaAllowance = {
  planSlug: string;
  planName: string;
  photoLimit: number;
  videoLimit: number;
  logoLimit: number;
  awardLimit: number;
  photosUsed: number;
  videosUsed: number;
  logosUsed: number;
  awardsUsed: number;
  limitsConfirmed: boolean;
  /** False when the deployment has no media storage configured; the screen then says so. */
  uploadsAvailable: boolean;
  paidUntil: string | null;
  verified: boolean;
};

export type ListingMedia = { allowance: MediaAllowance; items: MediaItem[] };

export const getListingMedia = (id: number) =>
  authed<ListingMedia>(`/api/v1/super-admin/listings/${id}/media`);

/**
 * Sends one file.
 *
 * The body is `FormData`, not JSON, so the bytes are not base64'd through a string. `send` leaves a
 * non-string body's Content-Type alone for exactly this call.
 */
export const uploadListingMedia = (id: number, form: FormData) =>
  authed<MediaItem>(`/api/v1/super-admin/listings/${id}/media`, { method: "POST", body: form });

export const moveListingMedia = (id: number, mediaId: number, direction: "up" | "down") =>
  authed<void>(
    `/api/v1/super-admin/listings/${id}/media/${mediaId}/move?direction=${direction}`,
    { method: "POST" },
  );

/**
 * Takes one file off the public page, or puts it back.
 *
 * Not a delete. `listing_media.is_hidden` keeps the row and the bytes, and
 * `dbo.listing_visible_media` stops publishing it -- so a photo pulled after a complaint can be
 * restored if the complaint turns out to be wrong.
 */
export const setListingMediaHidden = (id: number, mediaId: number, hidden: boolean) =>
  authed<void>(`/api/v1/super-admin/listings/${id}/media/${mediaId}/visibility`, {
    method: "PUT",
    body: json({ hidden }),
  });

/** Corrects an award's heading. Only an award carries one, and the API refuses any other kind. */
export const setListingMediaLabel = (id: number, mediaId: number, label: string) =>
  authed<void>(`/api/v1/super-admin/listings/${id}/media/${mediaId}/label`, {
    method: "PUT",
    body: json({ label }),
  });

export const deleteListingMedia = (id: number, mediaId: number) =>
  authed<void>(`/api/v1/super-admin/listings/${id}/media/${mediaId}`, { method: "DELETE" });
