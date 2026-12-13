import { cache } from "react";
import { redirect } from "next/navigation";
import { readTokens } from "./session";
import { API_BASE_URL } from "./api-base";
import { json, readJson, send, toFailure, type ApiResult } from "./api-call";
import { UPLOAD_TIMEOUT_MS, failureMessage, requestSignal } from "./request-timeout";
import type { SessionTokens } from "./session-cookies";
import type { CashfreeMode } from "@cashfreepayments/cashfree-js";

// Server-side only. The browser never calls the API: server components and server actions do,
// attaching the owner's token from the httpOnly cookie.
//
// Favourites and reviews are NOT here. They belong to a customer, not to a business owner, and
// live in customer-api.ts against /api/v1/customer.
export type OwnerListing = {
  id: number;
  slug: string;
  name: string;
  description: string | null;
  addressLine: string | null;
  pincode: string | null;
  phonePrimary: string;
  phoneWhatsapp: string | null;
  websiteUrl: string | null;
  latitude: number;
  longitude: number;
  citySlug: string;
  localitySlug: string;
  localityName: string;
  /** Null until the owner picks one: a listing started but not yet filled in has no category. */
  categorySlug: string | null;
  categoryName: string | null;
  status: string;
  /** Why a reviewer rejected it. Shown to the owner so they know what to fix. */
  reviewNote: string | null;
  reviewedAt: string | null;
  /** Null when there is no category, because then the listing has no public path. */
  url: string | null;

  /**
   * Who to ask for (S0041). The stored value, so an owner whose plan has lapsed still sees what
   * they wrote — whether it reaches the public page is the API's decision, not this screen's.
   * Only a Verified listing may change it.
   */
  managedBy: string | null;

  /**
   * The contact person a customer should ask for (S0049). Asked of every listing on every plan,
   * and published on every plan — which is what separates it from `managedBy`, a Verified field.
   */
  contactName: string | null;
  contactPhone: string | null;
  contactRole: string | null;

  /**
   * The plan this one listing is on. Each listing is paid for separately, so a user with three
   * businesses can hold a Verified plan on two and leave the third Free — which is why this is on
   * the listing and not on the account.
   */
  planSlug: string;
  planName: string;
  verified: boolean;
  paidUntil: string | null;

  /** Staff requests to correct something that the owner has not marked read yet. */
  openAlerts: number;

  /**
   * The owner's edit to this listing, waiting to go live (S0034). Null when there is none.
   *
   * Everything above is what the public sees. The edit is a listing of its own -- a complete copy,
   * with its own photos, opening hours, questions and links -- and `listingId` is the one the
   * editor opens. Saving a published listing no longer takes it off the site; the copy is reviewed
   * and published in one go.
   */
  pendingChanges?: PendingChanges | null;

  /**
   * The published listing this row is a staged copy of, or null for an ordinary listing.
   *
   * Set on the copy itself, so a screen handed one knows it is looking at a proposal: the editor
   * says so, Submit sends it for review, and nothing it contains is public.
   */
  stagedForListingId?: number | null;

  /**
   * True for a new listing that has been started and never saved (S0034).
   *
   * It exists so photos, opening times and questions -- all of which belong to a listing -- can be
   * added before anything is saved. It is kept out of the five-listing limit, and the first save
   * clears it.
   */
  isPlaceholder?: boolean;
};

/** An edit to a published listing, held aside until it is approved (S0034). */
export type PendingChanges = {
  /** The staged copy's own listing id: what the editor opens. */
  listingId: number;
  /** `draft` saved privately, `pending_review` in the queue, `rejected` with a note to read. */
  status: "draft" | "pending_review" | "rejected";
  /** Why a moderator refused it. The owner reads this and changes something. */
  reviewNote: string | null;
  reviewedAt: string | null;
  updatedAt: string;
};

/** What the owner's screens say about a staged edit, in one place so they cannot disagree. */
export function describePendingChanges(pending: PendingChanges): { label: string; help: string } {
  switch (pending.status) {
    case "pending_review":
      return {
        label: "Changes in review",
        help: "We are checking every section you changed. Your listing stays on the site exactly as it is until they are approved.",
      };
    case "rejected":
      return {
        label: "Changes need work",
        help: "We could not publish these changes. Your listing is still on the site as it was; change what you need to and send it again.",
      };
    default:
      return {
        label: "Unsent changes",
        help: "Your changes are saved in a copy only you can see, across every section. Your listing is on the site as it was. Press Submit when you want us to review them.",
      };
  }
}

/** A staff request to correct something on a listing. */
export type ListingAlert = {
  id: number;
  reason: string;
  reasonLabel: string;
  message: string;
  sentByName: string;
  createdAt: string;
  acknowledgedAt: string | null;
};

/** `needsOnboarding` is the API's own rule (an owner with no name has not registered yet), not ours. */
export type OwnerProfile = {
  id: number;
  phone: string;
  name: string | null;
  email: string | null;
  needsOnboarding: boolean;
};

/**
 * The dashboard's figures. Every number is counted from the owner's own rows; there is deliberately
 * nothing here about views, leads or ratings, because no table records them.
 */
export type OwnerOverview = {
  listings: {
    total: number;
    active: number;
    pendingReview: number;
    draft: number;
    rejected: number;
    suspended: number;
  };
  profile: {
    completed: number;
    total: number;
    steps: { key: string; label: string; done: boolean }[];
  };
};

/** What the one-time registration form sends. */
export type OnboardingInput = {
  name: string;
  email: string;
  businessName: string;
  localitySlug: string;
  categorySlug: string;
};

/** `created` is false when the request was a repeat and the account already existed. */
export type OnboardingResult = { name: string; email: string; listingId: number | null; created: boolean };

/** What the listing form sends. The API trims and validates everything again. */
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
  /** Who to ask for. A Verified field; the API ignores it on a listing that may not set one. */
  managedBy?: string;
  /** The contact person (S0049). Every plan, so nothing here is dropped by the API. */
  contactName?: string;
  contactPhone?: string;
  contactRole?: string;
  /** True when the owner pressed Submit. Absent or false is Save Changes. */
  submitForReview?: boolean;
};

// The HTTP helper and the result types live in api-call.ts, shared with customer-api.ts.
// Re-exported here because many pages already import them from this module.
export type { ApiFailure, ApiResult } from "./api-call";

/** Calls an owner endpoint with the signed-in owner's token. No token or a rejected token sends the person to sign in again. */
async function authed<T>(path: string, init: RequestInit = {}): Promise<ApiResult<T>> {
  const { access } = await readTokens();
  if (!access) redirect("/login/reset");
  const result = await send<T>(path, init, access);
  if (!result.ok && result.status === 401) redirect("/login/reset");
  return result;
}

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
    managedBy: orNull(input.managedBy),
    contactName: orNull(input.contactName),
    contactPhone: orNull(input.contactPhone),
    contactRole: orNull(input.contactRole),
    /* Which button was pressed. The API creates a draft and leaves an existing listing where
       it is unless this is true, so omitting it is the safe default rather than a silent
       submission. */
    submitForReview: input.submitForReview === true,
  };
}

// ---- sign in (no token needed)
export const requestOtp = (phone: string) =>
  send<{ expiresInSeconds: number; resendAfterSeconds: number }>("/api/v1/auth/owner/otp/request", {
    method: "POST",
    body: json({ phone }),
  });

/**
 * Account deletion: asking for it, and taking it back.
 *
 * Each step sends its own OTP under its own purpose, so a code is only ever usable for the thing it
 * was sent for -- a sign-in code cannot delete an account, and a delete code cannot revoke one.
 */

/** What the API says once a deletion is recorded, and what a pending sign-in is told instead. */
/**
 * Signs in, or reports that the account is waiting to be deleted.
 *
 * One request, not two. `verifyOtp` cannot answer this — a pending account gets 409 with the
 * deadline in the body, and `toFailure` reads only `detail` and `errors`, so the one fact the next
 * screen needs would be thrown away. Retrying through a second call is not an option either: the
 * first attempt consumes the code, so the second would always fail. So this reads the response
 * itself.
 *
 * The code is consumed either way. A pending account has proved it owns the number; it simply gets
 * no session for it.
 */
export async function verifyOtpOrDeletionPending(
  phone: string,
  code: string,
): Promise<
  | { kind: "session"; tokens: SessionTokens }
  | { kind: "deletionPending"; pending: DeletionPending }
  | { kind: "failed"; message: string }
> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/api/v1/auth/owner/otp/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: json({ phone, code }),
      cache: "no-store",
      signal: requestSignal(null),
    });
  } catch (error) {
    return { kind: "failed", message: failureMessage(error) };
  }

  if (response.status === 409) {
    const pending = await readJson<DeletionPending>(response);
    if (pending.ok) return { kind: "deletionPending", pending: pending.data };
    return { kind: "failed", message: pending.message };
  }

  if (!response.ok) {
    const failure = await toFailure(response);
    return { kind: "failed", message: failure.message };
  }

  const tokens = await readJson<SessionTokens>(response);
  return tokens.ok
    ? { kind: "session", tokens: tokens.data }
    : { kind: "failed", message: tokens.message };
}


export type DeletionPending = { deletionRequestedAt: string; deletionScheduledFor: string };

/** Sends the code that confirms a deletion request. Signed in: the number comes from the account. */
export const requestDeletionCode = () =>
  authed<void>("/api/v1/me/deletion/otp/request", { method: "POST" });

/** Confirms the request. Only after this is the account marked, and every session revoked. */
export const confirmDeletion = (code: string) =>
  authed<DeletionPending>("/api/v1/me/deletion", { method: "POST", body: json({ code }) });

/** Sends the code that cancels a deletion. No session exists by now, so the number identifies it. */
export const requestRevokeCode = (phone: string) =>
  send<void>("/api/v1/auth/owner/deletion/revoke/otp/request", {
    method: "POST",
    body: json({ phone }),
  });

/** Cancels the deletion and signs the owner back in, in one step. */
export const revokeDeletion = (phone: string, code: string) =>
  send<SessionTokens>("/api/v1/auth/owner/deletion/revoke", {
    method: "POST",
    body: json({ phone, code }),
  });

export const verifyOtp = (phone: string, code: string) =>
  send<SessionTokens>("/api/v1/auth/owner/otp/verify", { method: "POST", body: json({ phone, code }) });

export const logoutSession = (refreshToken: string) =>
  send<void>("/api/v1/auth/owner/logout", { method: "POST", body: json({ refreshToken }) });

// ---- signed-in owner
/**
 * The signed-in owner.
 *
 * `cache` is React's per-render memoisation, and it is load-bearing rather than tidy: /account is
 * two nested layouts and both call this, so an authenticated page asked the API who you are twice
 * on every render before the site had drawn anything.
 *
 * Next's own request memoisation used to collapse those, but a `fetch` carrying an `AbortSignal`
 * opts out of it — and `send` now attaches one to bound the call. So the bound quietly turned one
 * round trip into two. `cache` restores the dedupe at this level, where it does not depend on how
 * the fetch underneath is configured.
 */
export const getMe = cache(() => authed<OwnerProfile>("/api/v1/me"));

/**
 * The signed-in owner, or null when nobody is signed in.
 *
 * `getMe` above redirects to sign-in when there is no usable token, which is right on an owner
 * page and wrong in the site header: every public page would bounce a logged-out visitor to the
 * login screen. This one answers the question instead of acting on it, and never throws — a header
 * must render even when the API is down, so an unreachable API reads as "signed out" rather than
 * taking the whole page with it.
 */
export const getMeIfSignedIn = cache(async function getMeIfSignedIn(): Promise<OwnerProfile | null> {
  const { access } = await readTokens();
  if (!access) return null;
  const result = await send<OwnerProfile>("/api/v1/me", {}, access);
  return result.ok ? result.data : null;
});

/**
 * Reads the profile with a token passed in directly, for the moment just after sign-in when the
 * cookie has been set but we would rather not depend on reading back what we only just wrote.
 */
export const getMeWithToken = (accessToken: string) => send<OwnerProfile>("/api/v1/me", {}, accessToken);

/**
 * What came back from asking for an area or a category that is not in the list (S0032).
 *
 * `pending` means it is now in the staff queue. `already_exists` means the directory has it under
 * `existingName` and nothing was stored -- which is the useful answer, not a failure.
 */
export type SuggestionResult = {
  id: number | null;
  kind: "locality" | "category";
  suggestedName: string;
  status: "pending" | "already_exists";
  existingName: string | null;
  /** True when somebody had already asked for this. The same answer, not a second request. */
  alreadyRequested: boolean;
};

/**
 * Records a request for an area or a category that does not exist yet.
 *
 * Nothing public is created by this: an area decides a listing's web address and a category decides
 * where it is filed, so both are added by a person through the admin screens. What this changes is
 * that the request is in a queue instead of in an email somebody may not have sent.
 */
export const suggestTaxonomy = (input: {
  kind: "locality" | "category";
  name: string;
  listingId?: number;
}) =>
  authed<SuggestionResult>("/api/v1/me/taxonomy-suggestions", { method: "POST", body: json(input) });

export const onboard = (input: OnboardingInput) =>
  authed<OnboardingResult>("/api/v1/me/onboarding", { method: "POST", body: json(input) });
/** One customer enquiry as its owner sees it. The phone is private customer data. */
export type OwnerEnquiry = {
  id: number;
  listingId: number;
  listingName: string;
  name: string;
  phone: string;
  email: string | null;
  message: string;
  status: string;
  createdAt: string;
};

export type OwnerEnquiryPage = {
  items: OwnerEnquiry[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  /** Unread across every listing, not just this page. */
  newCount: number;
};

export const getOverview = () => authed<OwnerOverview>("/api/v1/me/overview");

export const updateProfile = (input: { name: string; email: string }) =>
  authed<{ phone: string; name: string; email: string }>("/api/v1/me/profile", { method: "PUT", body: json(input) });

export const listEnquiries = (options: { status?: string; page?: number } = {}) => {
  const query = new URLSearchParams();
  if (options.status) query.set('status', options.status);
  if (options.page && options.page > 1) query.set('page', String(options.page));
  const suffix = query.toString();
  return authed<OwnerEnquiryPage>('/api/v1/me/enquiries' + (suffix ? '?' + suffix : ''));
};

export const setEnquiryStatus = (id: number, status: string) =>
  authed<void>('/api/v1/me/enquiries/' + id + '/status', { method: 'PUT', body: json({ status }) });

export const listMyListings = () => authed<OwnerListing[]>("/api/v1/me/listings");
export const getMyListing = (id: number) => authed<OwnerListing>(`/api/v1/me/listings/${id}`);
export const createListing = (input: ListingFormInput) =>
  authed<OwnerListing>("/api/v1/me/listings", { method: "POST", body: json(toPayload(input)) });
/* The area goes with the save now. It used to be stripped here, because an existing listing's
   area was fixed and sending it could only confuse the request. A new listing is started as a
   draft before its owner has said where it is (S0034), so the area has to be changeable for as
   long as no moderator has seen it -- the API decides that, and refuses the change on anything
   else, so this call sends what the form holds and lets it answer. */
export const updateListing = (id: number, input: ListingFormInput) =>
  authed<OwnerListing>(`/api/v1/me/listings/${id}`, { method: "PUT", body: json(toPayload(input)) });
/* The /submit endpoint is still there and still serves an older client; nothing on this site
   calls it, because Submit is a button on the listing form now and goes through the same
   create/update call as Save with the intent set. */

/**
 * Takes a copy of a published listing for its owner to edit (S0034).
 *
 * The copy includes every section -- photos, opening hours, questions, content, amenities, links --
 * so the whole listing is edited and reviewed together, and the published one keeps serving every
 * part of itself in the meantime. Returns the copy, whose `id` is what the editor opens.
 *
 * Idempotent: called twice, it returns the copy that already exists.
 */
export const startPendingChanges = (id: number) =>
  authed<OwnerListing>(`/api/v1/me/listings/${id}/pending-changes`, { method: "POST" });

/**
 * Throws away a staged edit, so the editor shows the published version again. Takes the published
 * listing's id, because that is what the owner is looking at.
 */
export const discardPendingChanges = (id: number) =>
  authed<OwnerListing>(`/api/v1/me/listings/${id}/pending-changes`, { method: "DELETE" });

/**
 * The owner's unsaved new listing, created if they do not have one (S0034).
 *
 * This is what lets somebody fill all five sections of a new business before saving anything: a
 * photo, an opening time and a question all belong to a listing, so the listing exists from the
 * moment they press Add. It is a draft, so nobody else can see it, and pressing Add twice returns
 * the same one rather than leaving a trail of empty drafts.
 */
/** What the API did: a clean removal, or an archive because there were records worth keeping. */
export type ListingDeleted = { outcome: "deleted" | "archived"; message: string };

/**
 * Removes one of the owner's listings.
 *
 * The id is checked against the caller's own memberships on the server, so this cannot reach
 * somebody else's listing however it is called. A listing that is already gone answers 404, which
 * is why pressing the button twice is safe.
 */
export const deleteListing = (id: number) =>
  authed<ListingDeleted>(`/api/v1/me/listings/${id}`, { method: "DELETE" });

export const startNewListing = () =>
  authed<OwnerListing>("/api/v1/me/listings/placeholder", { method: "POST" });

export const listListingAlerts = (id: number) => authed<ListingAlert[]>(`/api/v1/me/listings/${id}/alerts`);
export const acknowledgeListingAlert = (id: number, alertId: number) =>
  authed<void>(`/api/v1/me/listings/${id}/alerts/${alertId}/acknowledge`, { method: "POST" });

/** One photo, logo, video or award on a listing. `url` is the address the browser loads the file from. */
export type ListingMediaItem = {
  id: number;
  kind: "logo" | "photo" | "video" | "award";
  url: string;
  contentType: string;
  byteSize: number;
  width: number | null;
  height: number | null;
  sortOrder: number;
  /** Hidden after a downgrade: kept, but not shown on the public page (decision D10). */
  isHidden: boolean;
  createdAt: string;
  /** The heading an award carries (S0041). Null for the other three kinds. */
  label: string | null;
};

/**
 * What the listing's plan allows and what it has used.
 * `limitsConfirmed` is false while the per-tier allowances are still provisional, and the screen
 * says so rather than presenting an unconfirmed number as a promise.
 */
export type ListingMediaAllowance = {
  planSlug: string;
  planName: string;
  photoLimit: number;
  videoLimit: number;
  logoLimit: number;
  /** Awards and certifications (S0041). Its own allowance, never shared with the banners'. */
  awardLimit: number;
  photosUsed: number;
  videosUsed: number;
  logosUsed: number;
  awardsUsed: number;
  limitsConfirmed: boolean;
  uploadsAvailable: boolean;
};

export type ListingMedia = { allowance: ListingMediaAllowance; items: ListingMediaItem[] };

export const getListingMedia = (id: number) => authed<ListingMedia>(`/api/v1/me/listings/${id}/media`);

/** Moves one photo one place earlier or later within its own kind. */
export const moveListingMedia = (id: number, mediaId: number, direction: "up" | "down") =>
  authed<void>(`/api/v1/me/listings/${id}/media/${mediaId}/move?direction=${direction}`, { method: "POST" });

export const deleteListingMedia = (id: number, mediaId: number) =>
  authed<void>(`/api/v1/me/listings/${id}/media/${mediaId}`, { method: "DELETE" });

/** One website or social link on a listing. */
export type ListingLinkItem = {
  id: number;
  linkType: ListingLinkType;
  /** As stored: the owner's own name on a paid listing, the position on a free one. */
  label: string;
  /**
   * What a visitor sees — the stored name while the plan is in force, `Link 1`, `Link 2`, … while
   * it is not. Optional because an API deployed before S0029 does not send it; fall back to
   * `label`, which is what that API was publishing anyway.
   */
  displayLabel?: string;
  url: string;
  sortOrder: number;
};

export type ListingLinkType =
  | "website"
  | "instagram"
  | "facebook"
  | "youtube"
  | "linkedin"
  | "x"
  | "other";

/**
 * What this listing may do with links right now.
 *
 * Since S0029 every plan may add as many links as it likes, so `limit` is `null` — "no limit" is a
 * state this side has to handle rather than a number it can print. What the paid plan buys is
 * `canNameLinks`: a free listing's links are named after their position by the API, and a Verified
 * one's are the owner's own words.
 *
 * Both come from the API, which works them out from the subscription period against the clock — so
 * a lapsed listing reports `canNameLinks: false` without anything on this side having to reason
 * about expiry. `paidUntil` is what lets the screen say when it runs out.
 */
export type ListingLinkAllowance = {
  planSlug: string;
  planName: string;
  /**
   * Legacy, and still a number. Before S0029 this was the allowance; it is kept so that a website
   * build from before this change keeps rendering what it always did during a rollout. Read
   * `unlimited` instead.
   */
  limit: number;
  /**
   * Whether there is no cap at all. Optional because an API deployed before S0029 does not send it,
   * and in that case there genuinely is a cap — so `undefined` must read as `false`, not as
   * "probably unlimited".
   */
  unlimited?: boolean;
  used: number;
  verified: boolean;
  /**
   * Whether this listing may choose its own link names — the "Make your own field" feature.
   * Optional for the same reason: against an older API it is absent, and the honest fallback is
   * `verified`, which is what that API used to decide the same thing.
   */
  canNameLinks?: boolean;
  paidUntil: string | null;
};

export type ListingLinks = { allowance: ListingLinkAllowance; items: ListingLinkItem[] };

export const getListingLinks = (id: number) =>
  authed<ListingLinks>(`/api/v1/me/listings/${id}/links`);

/**
 * `label` is optional because a free listing has no label field to fill in: the API names the link
 * after its position instead. Sending one from a free listing is not an error, it is simply
 * ignored, so the form can leave it out rather than inventing a value.
 */
export const addListingLink = (
  id: number,
  link: { linkType: string; label?: string; url: string },
) =>
  authed<ListingLinkItem>(`/api/v1/me/listings/${id}/links`, {
    method: "POST",
    body: json(link),
  });

/**
 * Renames a link the listing already has. Only the label changes — the API will not let this move,
 * repoint or retype a link — and it refuses with 402 unless the listing may name its own links.
 */
export const renameListingLink = (id: number, linkId: number, label: string) =>
  authed<ListingLinkItem>(`/api/v1/me/listings/${id}/links/${linkId}`, {
    method: "PUT",
    body: json({ label }),
  });

export const deleteListingLink = (id: number, linkId: number) =>
  authed<void>(`/api/v1/me/listings/${id}/links/${linkId}`, { method: "DELETE" });

/** The paid plan as the database has it. The price is in paise, so Rs 399 arrives as 39900. */
export type PaidPlan = {
  slug: string;
  name: string;
  pricePaise: number;
  photoLimit: number;
  videoLimit: number;
  /** Legacy: the old link allowance. Kept for websites deployed before S0029; read `canNameLinks`. */
  linkLimit?: number;
  /**
   * Whether the plan lets an owner name their own links. Links themselves are unlimited. Optional
   * because an API from before S0029 does not send it; the fallback is the plan being a paid one.
   */
  canNameLinks?: boolean;
  periodMonths: number;
  /* The rest of the allowances, so the plan screens can quote them instead of hard-coding a
     number the database might disagree with. Optional: a website build can be served while the
     API in front of it is still the one from before S0041, and `?? 0` reads as "not sent" rather
     than as a promise of nothing. */
  logoLimit?: number;
  awardLimit?: number;
  faqLimit?: number;
  contentSectionLimit?: number;
  languageLimit?: number;
};

/**
 * What this listing has, and what it could buy.
 *
 * `planSlug` is what is in force right now — it reads `free` the moment a period lapses, with no
 * job having run — while `subscribedPlanSlug` remembers what was last bought, which is what lets
 * the screen say "your Verified plan ended on the 3rd" instead of silently showing less.
 *
 * `paymentsAvailable` is false when no payment provider is configured. The plan and its price are
 * still shown; only the pay button is not, so nobody is sent into a checkout that cannot finish.
 */
export type ListingSubscription = {
  planSlug: string;
  planName: string;
  verified: boolean;
  paidUntil: string | null;
  subscribedPlanSlug: string;
  paidPlan: PaidPlan | null;
  paymentsAvailable: boolean;
};

export const getListingSubscription = (id: number) =>
  authed<ListingSubscription>(`/api/v1/me/listings/${id}/subscription`);

// ---- services (S0044) ---------------------------------------------------------------------------

/** One thing we can be asked for. The words come from the API, not from the page. */
export type OwnerService = {
  key: string;
  name: string;
  summary: string;
  detail: string;
  needs: string;
  /** "enquire" (ask us) or "planned" (described, not open yet). */
  status: string;
  verifiedOnly: boolean;
  openToRequests: boolean;
};

export type ServiceRequest = {
  id: number;
  serviceKey: string;
  serviceName: string;
  listingId: number | null;
  listingName: string | null;
  /** new, in_review, accepted, declined or withdrawn. */
  status: string;
  note: string | null;
  /** What staff wrote back. Null until somebody answers. */
  adminNote: string | null;
  createdAt: string;
  updatedAt: string;
};

export type Services = { services: OwnerService[]; requests: ServiceRequest[] };

export const getServices = () => authed<Services>("/api/v1/me/services");

export const requestService = (input: { serviceKey: string; listingId: number | null; note: string }) =>
  authed<{ id: number }>("/api/v1/me/services/requests", { method: "POST", body: json(input) });

export const withdrawServiceRequest = (id: number) =>
  authed<void>(`/api/v1/me/services/requests/${id}/withdraw`, { method: "POST" });

/** One row per listing on the dashboard's plans screen. */
export type SubscriptionSummary = {
  listingId: number;
  listingName: string;
  listingStatus: string;
  planSlug: string;
  planName: string;
  verified: boolean;
  paidUntil: string | null;
  subscribedPlanSlug: string;
};

/**
 * One payment, as the dashboard lists it.
 *
 * Every attempt is here, not only the ones that worked: `status` is created, pending, paid, failed
 * or refunded. An owner looking for "did my payment go through" is usually looking for the one
 * that did not. There is no card or bank detail in this — the API stores none.
 */
export type OwnerPayment = {
  id: number;
  listingId: number;
  listingName: string;
  amountPaise: number;
  currency: string;
  status: string;
  provider: string;
  providerPaymentId: string | null;
  paidAt: string | null;
  createdAt: string;
};

export type Subscriptions = {
  items: SubscriptionSummary[];
  paidPlan: PaidPlan | null;
  paymentsAvailable: boolean;
  /** The last twenty across every listing, newest first. Empty until something is bought. */
  recentPayments: OwnerPayment[];
};

/** Every listing's plan in one request, rather than one request per listing. */
export const getSubscriptions = () => authed<Subscriptions>("/api/v1/me/subscriptions");

/**
 * Cashfree checkout session created by our API.
 * The client secret stays on the server; the browser receives only the session ID.
 */
export type PaymentOrder = {
  orderId: string;
  amountPaise: number;
  currency: string;
  paymentSessionId: string;
  planName: string;
  businessName: string;
  /**
   * Which Cashfree environment the session belongs to. Sent by the API, never chosen here: a
   * payment session is only valid on the host that created it, so the website picking its own mode
   * could open production checkout against a sandbox session and fail with nothing to show.
   */
  mode: CashfreeMode;
};

/**
 * Creates a Cashfree order and records the payment attempt on the API.
 * Payment confirmation is handled server-side, never by trusting the browser.
 */
export const startSubscriptionPayment = (id: number) =>
  authed<PaymentOrder>(`/api/v1/me/listings/${id}/subscription/order`, { method: "POST" });

/**
 * Sends the file to the API. Written out rather than going through `send`, because that sets a JSON
 * content type: a multipart body must keep the boundary fetch generates for it.
 */
export async function uploadListingMedia(
  id: number,
  kind: "logo" | "photo" | "video" | "award",
  file: File,
  label?: string,
): Promise<ApiResult<ListingMediaItem>> {
  const { access } = await readTokens();
  if (!access) redirect("/login/reset");

  const body = new FormData();
  body.set("kind", kind);
  body.set("file", file);
  /* Only an award has a heading, and the API requires one for an award. Sent whenever it is
     supplied and ignored by the API for the other kinds, so this helper does not have to know
     which is which. */
  if (label !== undefined) body.set("label", label);

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/api/v1/me/listings/${id}/media`, {
      method: "POST",
      headers: { Accept: "application/json", Authorization: `Bearer ${access}` },
      body,
      cache: "no-store",
      /* The longer allowance: there is a file on the wire, so this is not comparable to a JSON
         read. It is still bounded, which is the point. */
      signal: requestSignal(null, UPLOAD_TIMEOUT_MS),
    });
  } catch (error) {
    return { ok: false, status: 0, message: failureMessage(error), fieldErrors: {} };
  }

  if (response.status === 401) redirect("/login/reset");
  if (!response.ok) return toFailure(response);

  /* Same guard as the JSON path: an upload that is cut off mid-reply is a failed upload, not a
     crashed page. See readJson. */
  return readJson<ListingMediaItem>(response);
}

/** Plain-language status for the owner. */
export function describeStatus(status: string): { label: string; tone: "grey" | "amber" | "green" | "red"; help: string } {
  switch (status) {
    case "draft":
      return { label: "Draft", tone: "grey", help: "Only you can see this. Add the address and a description, and saving will send it for review." };
    case "pending_review":
      return { label: "In review", tone: "amber", help: "We are checking your listing. It will appear on the site once approved." };
    case "active":
      return { label: "Live", tone: "green", help: "Visible to everyone on the site. Editing it sends it back for review, so it comes off the site until we approve the change." };
    case "rejected":
      return { label: "Needs changes", tone: "red", help: "We could not publish it as it is. Make the change below and save; that sends it back to us." };
    case "suspended":
      return { label: "Suspended", tone: "red", help: "This listing is hidden. Please contact support." };
    default:
      return { label: status, tone: "grey", help: "" };
  }
}

// ---------------------------------------------------------------- opening hours
/** `dayOfWeek` is 0 for Monday through 6 for Sunday; times are "HH:mm" in Hyderabad. */
export type OpeningInterval = { dayOfWeek: number; opens: string; closes: string };

export type OpeningWeek = { intervals: OpeningInterval[] };

export const getOpeningHours = (id: number) =>
  authed<OpeningWeek>(`/api/v1/me/listings/${id}/hours`);

/** The whole week replaces what was there: hours are edited as a week, not a row at a time. */
export const saveOpeningHours = (id: number, intervals: OpeningInterval[]) =>
  authed<OpeningWeek>(`/api/v1/me/listings/${id}/hours`, {
    method: "PUT",
    body: json({ intervals }),
  });

// ---------------------------------------------------------------- FAQs and content sections
export type ListingFaq = { id: number; question: string; answer: string; sortOrder: number };

export type ListingContentSection = { id: number; heading: string; body: string; sortOrder: number };

/**
 * `limit` is what the current plan allows and `used` how many exist — including any over the
 * allowance, which are kept and hidden rather than deleted when a plan lapses.
 */
export type OwnerCollection<T> = { items: T[]; limit: number; used: number; planName: string };

export const getListingFaqs = (id: number) =>
  authed<OwnerCollection<ListingFaq>>(`/api/v1/me/listings/${id}/faqs`);

export const addListingFaq = (id: number, question: string, answer: string) =>
  authed<ListingFaq>(`/api/v1/me/listings/${id}/faqs`, {
    method: "POST",
    body: json({ question, answer }),
  });

export const deleteListingFaq = (id: number, faqId: number) =>
  authed<void>(`/api/v1/me/listings/${id}/faqs/${faqId}`, { method: "DELETE" });

export const getListingContent = (id: number) =>
  authed<OwnerCollection<ListingContentSection>>(`/api/v1/me/listings/${id}/content`);

export const addListingContent = (id: number, heading: string, body: string) =>
  authed<ListingContentSection>(`/api/v1/me/listings/${id}/content`, {
    method: "POST",
    body: json({ heading, body }),
  });

export const deleteListingContent = (id: number, sectionId: number) =>
  authed<void>(`/api/v1/me/listings/${id}/content/${sectionId}`, { method: "DELETE" });

// ---------------------------------------------------------------- offerings, languages, amenities
export type ListingAttribute = { id: number; kind: string; label: string; sortOrder: number };

/**
 * The three lists, plus what to call each and what to suggest. The kinds and suggestions come from
 * the API so the form offers exactly what the database will accept.
 */
export type ListingAttributes = {
  items: ListingAttribute[];
  kinds: Record<string, string>;
  suggestions: Record<string, string[]>;
  /** The flat cap on offerings and amenities, which no plan changes. */
  maxPerKind: number;
  /** What the plan allows in the languages list (S0041). 0 on Free. */
  languageLimit: number;
  planName: string;
};

export const getListingAttributes = (id: number) =>
  authed<ListingAttributes>(`/api/v1/me/listings/${id}/attributes`);

export const addListingAttribute = (id: number, kind: string, label: string) =>
  authed<ListingAttribute>(`/api/v1/me/listings/${id}/attributes`, {
    method: "POST",
    body: json({ kind, label }),
  });

export const deleteListingAttribute = (id: number, attributeId: number) =>
  authed<void>(`/api/v1/me/listings/${id}/attributes/${attributeId}`, { method: "DELETE" });
