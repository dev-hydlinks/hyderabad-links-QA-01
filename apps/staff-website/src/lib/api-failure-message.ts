// Server-side only, like the rest of the API plumbing. **No imports, deliberately** — see the
// header of `apps/main-website/src/lib/api-failure-message.ts`, which this is a copy of.
//
// It is a copy rather than an import because the two sites are separate workspaces with no shared
// runtime package wired up, and `packages/api-client` is an empty placeholder: adding a build,
// exports and a dependency to share eight lines would cost more than it saves. The two copies are
// held together by `scripts/check-staff-error-messages.test.mjs`, which fails if they drift — the
// same arrangement the permission codes in `components/minia/nav.ts` use against the C# list.
//
// Why the staff app needed it at all: a super admin deleted a listing that carried a subscription,
// the API refused with 409 and the sentence that explains what to do instead — "This listing has a
// subscription or payment history, which would be deleted with it. Archive it instead" — and the
// screen showed "Something went wrong. Please try again." The endpoint had been written to explain
// itself, there is a test asserting that it does, and none of it could reach the person reading the
// screen, because the client only understood ProblemDetails. Two things were missing: a `message`
// body is now read (see `toFailure` in admin-api.ts and super-admin-api.ts), and when there is no
// message at all the status picks the wording instead of one sentence that fits every failure.

/**
 * What to tell the member of staff when the response carried no message of its own.
 *
 * The API says something useful on the failures it *means*: a 409 explains itself, a validation
 * problem names its fields. What it cannot do is explain the failures nobody planned for — an
 * unhandled exception becomes a ProblemDetails with no `detail`, a 401 from the auth middleware has
 * an empty body, and a gateway timeout is not JSON at all. All three used to arrive at `toFailure`
 * and leave as "Something went wrong. Please try again."
 *
 * So the status picks the wording, and each message tells the reader the one thing that changes
 * what they should do next: wait, sign in again, or report it.
 *
 * **Nothing here quotes the server.** The status code is the only server-side fact used, so no
 * stack trace, host name, SQL text or trace id can reach a screen through this function — whatever
 * a ProblemDetails body happens to contain.
 */
export function messageForStatus(status: number): string {
  if (status === 401 || status === 403) return "Your session has expired. Please sign in again.";
  if (status === 408) return "That request timed out. Please try again.";
  if (status === 429) return "Too many attempts just now. Please wait a moment and try again.";

  // A gateway failure is not an application error: the request may never have reached the API, so
  // "try again in a moment" is the honest advice rather than "report it".
  if (status === 502 || status === 503 || status === 504) {
    return "The server is busy or unreachable. Please try again in a moment.";
  }

  if (status >= 500) return "The server had a problem with that request. Please try again.";

  // Any other 4xx the API chose not to explain. Kept vague on purpose: guessing at a cause here
  // would be worse than admitting there is nothing more to say.
  return "Something went wrong. Please try again.";
}
