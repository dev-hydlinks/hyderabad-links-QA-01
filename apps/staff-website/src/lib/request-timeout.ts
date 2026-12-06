// Server-side only, like every other module here that talks to the API.
//
// **Why this exists, and why it is a copy of the public site's.** `apps/main-website` has the same
// file, written when every server-side `fetch` in that app turned out to be unbounded: a slow or
// wedged API did not produce an error, it produced a page that never finished rendering, and the
// visitor saw nothing at all until the hosting platform gave up and returned a generic 504 that the
// application never got to explain. That reasoning is written out in
// `apps/main-website/src/lib/request-timeout.ts`.
//
// The staff website is the same architecture with the same failure mode and was simply missed. All
// four of its outbound calls were unbounded — `admin-api.ts`, `super-admin-api.ts`, `proxy.ts` and
// `revalidate.ts` — and the middleware one is the worst of them: `proxy.ts` runs *before* every
// signed-in staff page, so a wedged API there does not make one screen slow, it makes every
// navigation to `/admin/**` and `/super-admin/**` hang with nothing rendered.
//
// A timeout does not make the API faster. What it buys is that slowness becomes a *handled failure*
// with a message this app chose, at a moment this app picked, instead of an unbounded stall ended by
// somebody else's limit.
//
// It is a second copy rather than a shared package on purpose: the two websites deploy
// independently and `packages/*` holds no runtime code today, so a package would be new
// infrastructure for two constants. The values below are deliberately the same as the public site's,
// and the reason to keep them in step is written there.

/**
 * How long any single JSON call to the API may take.
 *
 * Chosen to expire *before* the platform's own function limit rather than after it. Neither
 * `apps/staff-website` nor the repository root sets `maxDuration`, so a Vercel deployment runs on
 * the platform default. Failing first is what keeps the honest message and the error boundary in
 * play; failing second hands the staff member a platform error page instead, and nothing in this
 * codebase gets to say anything about it.
 */
export const REQUEST_TIMEOUT_MS = 10_000;

/**
 * The allowance for the session refresh in `proxy.ts`, which is shorter than the rest.
 *
 * This one runs in middleware, ahead of the page, so its budget is spent before anything can be
 * drawn — and the request it makes is a single token exchange with no payload to speak of. Ten
 * seconds of blank screen before a page even starts rendering is worse than being asked to sign in
 * again, and `proxy.ts` already treats an unreachable API as "do not sign anyone out for it", so
 * expiring early costs the staff member nothing but a retry.
 */
export const REFRESH_TIMEOUT_MS = 5_000;

/**
 * The signal to hand to `fetch`: a timeout, combined with the caller's own signal when there is one.
 *
 * Combining rather than replacing matters. A caller that passes a signal is asking to be able to
 * cancel, and overwriting it would silently take that away — the kind of change that looks harmless
 * and removes a guarantee somebody else is relying on. `AbortSignal.any` aborts as soon as either
 * fires, and the reason comes from whichever one it was, which is what lets {@link isTimeout} below
 * tell a timeout apart from a deliberate cancellation.
 */
export function requestSignal(
  callerSignal?: AbortSignal | null,
  timeoutMs: number = REQUEST_TIMEOUT_MS,
): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return callerSignal ? AbortSignal.any([callerSignal, timeout]) : timeout;
}

/**
 * True when a rejected `fetch` was ended by {@link requestSignal}'s timeout rather than by anything
 * else.
 *
 * `AbortSignal.timeout` aborts with a `DOMException` whose `name` is `"TimeoutError"`, and `fetch`
 * rejects with that reason, so the name is the thing to read. It is matched by shape rather than
 * with `instanceof DOMException` because this runs under both the Node runtime and the edge runtime
 * — `proxy.ts` is middleware — and the two do not guarantee the same constructor identity. An
 * `instanceof` check that is usually true is worse than one that is always decidable.
 *
 * The distinction is not cosmetic: "we could not reach the API" is wrong when the API was reached
 * and simply took too long, and somebody told the wrong thing looks in the wrong place.
 */
export function isTimeout(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: unknown }).name === "TimeoutError"
  );
}

/** What a staff member is told when a call timed out. Shared, so the two clients cannot disagree. */
export const TIMEOUT_MESSAGE = "The API took too long to respond. Please try again.";

/** What a staff member is told when the call failed for any other reason. */
export const UNREACHABLE_MESSAGE = "We could not reach the API. Please try again in a moment.";

/** The message for a failed `fetch`, picked by what actually went wrong. */
export const failureMessage = (error: unknown): string =>
  isTimeout(error) ? TIMEOUT_MESSAGE : UNREACHABLE_MESSAGE;

/** What a staff member is told when a successful status carried a body that would not parse. */
export const INCOMPLETE_BODY_MESSAGE = "The API's reply was incomplete. Please try again.";
