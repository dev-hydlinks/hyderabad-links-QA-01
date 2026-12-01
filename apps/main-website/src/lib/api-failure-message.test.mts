// Run with `npm run test:web`. Node's own test runner and type stripping, same as
// `request-timeout.test.mts` beside it — see that file's header for why `.mts`.
//
// What is under test is the wording chosen when the API sent no message, because the wording is
// what cost the time. "Add your business" failed on every attempt: SQL Server rejected a bare
// OUTPUT clause against `dbo.listings`, which carries a trigger, and said so plainly. By the time
// that reached the owner it had become "Something went wrong. Please try again." — a sentence true
// of every failure and therefore useful for none. Recovering the status code took three rounds of
// investigation, and the response had carried it the whole time.

import test from "node:test";
import assert from "node:assert/strict";
import { messageForStatus } from "./api-failure-message.ts";

const GENERIC = "Something went wrong. Please try again.";

test("an unhandled server error says the server had a problem", () => {
  // The Add Listing case: UseExceptionHandler yields ProblemDetails with a title and no `detail`,
  // which is the shape that used to fall through to the generic sentence.
  assert.equal(messageForStatus(500), "The server had a problem with that request. Please try again.");
});

test("an expired session says so instead of being generic", () => {
  for (const status of [401, 403]) {
    assert.equal(messageForStatus(status), "Your session has expired. Please sign in again.");
  }
});

test("a rate-limited request tells the visitor to wait", () => {
  assert.equal(messageForStatus(429), "Too many attempts just now. Please wait a moment and try again.");
});

test("a gateway failure is distinguished from an application error", () => {
  for (const status of [502, 503, 504]) {
    assert.equal(
      messageForStatus(status),
      "The server is busy or unreachable. Please try again in a moment.",
      `status ${status} should read as a gateway failure, not an application error`,
    );
  }
});

test("a request timeout is its own message", () => {
  assert.equal(messageForStatus(408), "That request timed out. Please try again.");
});

test("the five distinguishable failures all read differently", () => {
  // The point of the change: these were one sentence, and a visitor could not tell which had
  // happened or what to do about it.
  const messages = [401, 408, 429, 500, 503].map(messageForStatus);
  assert.equal(new Set(messages).size, messages.length, "two statuses share one message");
});

test("an unexplained 4xx stays vague rather than guessing", () => {
  // Guessing at a cause here would be worse than admitting there is nothing more to say.
  for (const status of [400, 409, 418]) {
    assert.equal(messageForStatus(status), GENERIC);
  }
});

test("no message can carry a stack trace, a host or SQL text", () => {
  // Only the status is read, so nothing from a ProblemDetails body can reach a page through this.
  for (const status of [400, 401, 403, 408, 429, 500, 502, 503, 504, 599]) {
    const message = messageForStatus(status);
    // Stack-frame shape (`at Namespace.Method`), schema prefixes, URLs and trace ids — not the
    // bare word "at", which appears in ordinary English.
    assert.doesNotMatch(message, /\bdbo\.|Exception\b|\bat [A-Z]\w*\.\w+|https?:\/\/|traceId/i);
    assert.ok(message.length < 120, `status ${status} message is too long to be a sentence`);
  }
});
