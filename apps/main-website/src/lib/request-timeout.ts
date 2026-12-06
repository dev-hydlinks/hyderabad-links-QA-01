// Server-side only, like every other module that talks to the API.
//
// **Why this exists.** `api-call.ts` has said since it was written that keeping one copy of the HTTP
// helper means "an error message or a timeout rule cannot end up different on one side". The error
// message was shared; the timeout rule did not exist. Every server-side `fetch` in this app was
// unbounded, so a slow or wedged API did not produce an error — it produced a page that never
// finished rendering, and the visitor saw nothing at all until the hosting platform gave up and
// returned a generic 504 that this code never got to explain.
//
// A timeout does not make the API faster. What it buys is that slowness becomes a *handled failure*
// with a message this app chose, at a moment this app picked, instead of an unbounded stall ended by
// somebody else's limit.
//
// The rule lives here rather than in each caller for the reason `api-call.ts` already gives about
// error messages: two copies drift, and the one that drifts is the one nobody reads again.

/**
 * How long any single JSON call to the API may take.
 *
 * Chosen to expire *before* the platform's own function limit rather than after it. Neither
 * `apps/main-website` nor the repository root sets `maxDuration`, so a Vercel deployment runs on the
 * platform default. Failing first is what keeps the honest message ("the server took too long") and
 * the error boundary in play; failing second hands the visitor a platform error page instead, and
 * nothing in this codebase gets to say anything about it.
 */
export const REQUEST_TIMEOUT_MS = 10_000;

/**
 * The allowance for a media upload, which legitimately takes longer than a JSON read: there is a
 * file on the wire.
 *
 * Kept separate so that raising it can never quietly raise the timeout on every other call. Note
 * that the platform's function limit is still the real ceiling on a deployment — this bound is what
 * stops an upload hanging forever where that limit is high or absent, such as a local run.
 */
export const UPLOAD_TIMEOUT_MS = 30_000;

/**
 * The allowance for the session refresh in `proxy.ts`, which is shorter than the rest.
 *
 * That call runs in middleware, ahead of the page, so its budget is spent before anything can be
 * drawn — and it is a single token exchange with no payload to speak of. Ten seconds of blank
 * screen before a page even starts rendering is worse than being asked to sign in again, and
 * `proxy.ts` already treats an unreachable API as "do not sign the person out for it", so expiring
 * early costs the visitor nothing but a retry.
 *
 * The staff website's copy of this file carries the same constant for the same reason; its
 * middleware guards `/admin/**` and `/super-admin/**`.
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
 * and the two do not guarantee the same constructor identity — an `instanceof` check that is
 * usually true is worse than one that is always decidable.
 *
 * The distinction is not cosmetic: "we could not reach the server" is wrong when the server was
 * reached and simply took too long, and a visitor told the wrong thing retries the wrong way.
 */
export function isTimeout(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: unknown }).name === "TimeoutError"
  );
}

/** What the visitor is told when a call timed out. Shared, so the two helpers cannot disagree. */
export const TIMEOUT_MESSAGE = "The server took too long to respond. Please try again.";

/** What the visitor is told when the call failed for any other reason. */
export const UNREACHABLE_MESSAGE = "We could not reach the server. Please try again in a moment.";

/** The message for a failed `fetch`, picked by what actually went wrong. */
export const failureMessage = (error: unknown): string =>
  isTimeout(error) ? TIMEOUT_MESSAGE : UNREACHABLE_MESSAGE;
