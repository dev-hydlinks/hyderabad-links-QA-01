// Run with `npm run test:web`. Node's own test runner and type stripping, same as
// `request-timeout.test.mts` beside it — see that file's header for why `.mts`.
//
// The staff copy of a decision the public site already made. What is under test here is the half
// of it the staff app got wrong for longer: a super admin pressed Delete on a listing that carried
// a subscription, the API refused with 409 and said what to do instead, and the screen showed
// "Something went wrong. Please try again." Two separate gaps produced that one sentence — a
// `message` body the client never read (see `toFailure`), and no wording of its own for the
// failures that carry no message at all. This file covers the second.

import test from "node:test";
import assert from "node:assert/strict";
import { messageForStatus } from "./api-failure-message.ts";

const GENERIC = "Something went wrong. Please try again.";

test("a 500 reads as the server's problem, not as a refusal", () => {
  // An unhandled exception reaches the client as ProblemDetails with a title and no `detail`, or as
  // no body at all. Either way there is nothing to quote, and "something went wrong" told a
  // moderator neither what had happened nor whether their change had been saved.
  assert.equal(messageForStatus(500), "The server had a problem with that request. Please try again.");
});

test("a gateway failure is distinguished from an application error", () => {
  // The API is an App Service that cold-starts. A 502 while it wakes up is worth waiting out; a 500
  // is worth reporting. Staff act on the difference.
  for (const status of [502, 503, 504]) {
    assert.equal(
      messageForStatus(status),
      "The server is busy or unreachable. Please try again in a moment.",
      `status ${status} should read as a gateway failure, not an application error`,
    );
  }
});

test("an expired staff session says so instead of being generic", () => {
  for (const status of [401, 403]) {
    assert.equal(messageForStatus(status), "Your session has expired. Please sign in again.");
  }
});

test("a rate-limited request tells staff to wait, and a timeout says it timed out", () => {
  assert.equal(messageForStatus(429), "Too many attempts just now. Please wait a moment and try again.");
  assert.equal(messageForStatus(408), "That request timed out. Please try again.");
});

test("a refusal the API explained itself keeps the generic fallback", () => {
  /* 409 is the delete-blocked case, and the only reason this file exists. The fallback must stay
     vague precisely *because* that response carries its own sentence: inventing one here would
     compete with "This listing has a subscription or payment history ... Archive it instead",
     which is the one thing worth reading. `toFailure` prefers the body; this is what is left when
     there is no body. */
  for (const status of [400, 409, 418]) {
    assert.equal(messageForStatus(status), GENERIC);
  }
});

test("the five distinguishable failures all read differently", () => {
  const messages = [401, 408, 429, 500, 503].map(messageForStatus);
  assert.equal(new Set(messages).size, messages.length, "two statuses share one message");
});

test("no message can carry a stack trace, a host or SQL text", () => {
  // Only the status is read, so nothing from a ProblemDetails body can reach a staff screen here.
  for (const status of [400, 401, 403, 408, 429, 500, 502, 503, 504, 599]) {
    const message = messageForStatus(status);
    assert.doesNotMatch(message, /\bdbo\.|Exception\b|\bat [A-Z]\w*\.\w+|https?:\/\/|traceId/i);
    assert.ok(message.length < 120, `status ${status} message is too long to be a sentence`);
  }
});
