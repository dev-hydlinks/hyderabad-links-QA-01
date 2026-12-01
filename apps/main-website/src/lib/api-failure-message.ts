// Server-side only, like the rest of the API plumbing. **No imports, deliberately.**
//
// It sits in its own file rather than inside `api-call.ts` for the same reason
// `request-timeout.ts` does: `api-call.ts` imports `./api-base`, and a relative import without a
// file extension cannot be resolved by Node's own test runner — Next's bundler resolves it, Node
// does not. A module with no imports can be loaded and asserted directly, so the decision below is
// tested rather than reasoned about. See `api-failure-message.test.mts`.

/**
 * What to tell the visitor when the response carried no message of its own.
 *
 * The API says something useful on the failures it *means*: a 409 explains itself, a validation
 * problem names its fields. What it cannot do is explain the failures nobody planned for — an
 * unhandled exception becomes a ProblemDetails with no `detail`, a 401 from the auth middleware has
 * an empty body, and a gateway timeout is not JSON at all. All three used to arrive at `toFailure`
 * and leave as "Something went wrong. Please try again."
 *
 * That wording cost real time. "Add your business" failed on every single attempt — SQL Server
 * rejected a bare `OUTPUT` clause against `dbo.listings`, which carries a trigger, and said so in
 * plain words — and all the owner could see was that something, somewhere, had gone wrong.
 * Recovering a status code the response had carried all along took three rounds of investigation.
 *
 * So the status picks the wording, and each message tells the visitor the one thing that changes
 * what they should do next: wait, sign in again, or report it.
 *
 * **Nothing here quotes the server.** The status code is the only server-side fact used, so no
 * stack trace, host name, SQL text or trace id can reach a page through this function — whatever a
 * ProblemDetails body happens to contain.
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
