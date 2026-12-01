// Run with `npm run test:web`. No test framework and no new dependency: Node's own test runner,
// and Node's own type stripping to read the TypeScript.
//
// **Why `.mts` and not `.test.ts`.** Two reasons, both about not changing anything else to make a
// test file work. `.mts` is unambiguously an ES module, so Node does not have to guess and does not
// warn about a package with no `"type"` — and adding `"type": "module"` to the app's package.json to
// silence that would change how every plain `.js` file in the app is interpreted, which is a far
// larger blast radius than a test deserves. It also falls outside this project's `tsconfig.json`
// `include` (`**/*.ts`), so importing `./request-timeout.ts` by its real filename does not require
// turning on `allowImportingTsExtensions` for the whole app. The module under test is still fully
// type-checked; this file is checked by being run.
//
// Two of these tests stand up a real `node:http` server on an ephemeral port and call the real
// `fetch`. That is deliberate. A timeout asserted against a stubbed clock proves the arithmetic and
// not the behaviour, and the behaviour is the whole point: the request has to actually stop. One
// server answers at once, the other never answers at all, and the bound is what separates them.

import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import {
  REQUEST_TIMEOUT_MS,
  TIMEOUT_MESSAGE,
  UNREACHABLE_MESSAGE,
  UPLOAD_TIMEOUT_MS,
  failureMessage,
  isTimeout,
  requestSignal,
} from "./request-timeout.ts";

/** Starts a server with the given handler and returns its base URL plus a close function. */
async function serve(
  handler: (respond: () => void) => void,
): Promise<{ url: string; close: () => Promise<void> }> {
  const server: Server = createServer((_req, res) => {
    handler(() => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    });
  });
  server.listen(0);
  await once(server, "listening");
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: async () => {
      // Destroys the socket the aborted request left behind, or `close` waits for it forever.
      server.closeAllConnections();
      server.close();
      await once(server, "close");
    },
  };
}

test("the bounds are ordered: an upload is allowed longer than a JSON read", () => {
  assert.ok(REQUEST_TIMEOUT_MS > 0);
  assert.ok(UPLOAD_TIMEOUT_MS > REQUEST_TIMEOUT_MS);
});

test("isTimeout recognises only a timeout", () => {
  assert.equal(isTimeout(Object.assign(new Error("x"), { name: "TimeoutError" })), true);
  // A deliberate cancellation is an AbortError, not a TimeoutError. Telling them apart is the point.
  assert.equal(isTimeout(Object.assign(new Error("x"), { name: "AbortError" })), false);
  assert.equal(isTimeout(new Error("something else")), false);
  assert.equal(isTimeout(null), false);
  assert.equal(isTimeout(undefined), false);
  assert.equal(isTimeout("TimeoutError"), false);
});

test("failureMessage says which failure it was", () => {
  assert.equal(failureMessage(Object.assign(new Error("x"), { name: "TimeoutError" })), TIMEOUT_MESSAGE);
  assert.equal(failureMessage(new Error("boom")), UNREACHABLE_MESSAGE);
  assert.notEqual(TIMEOUT_MESSAGE, UNREACHABLE_MESSAGE);
});

test("requestSignal times out on its own", async () => {
  const signal = requestSignal(null, 20);
  assert.equal(signal.aborted, false);
  await once(signal, "abort");
  assert.equal((signal.reason as { name?: string }).name, "TimeoutError");
});

test("requestSignal keeps the caller's ability to cancel", () => {
  const caller = new AbortController();
  // A long timeout, so the only thing that can end this is the caller.
  const signal = requestSignal(caller.signal, 60_000);
  assert.equal(signal.aborted, false);

  caller.abort(new Error("cancelled by caller"));

  /* Asserted synchronously on purpose: `AbortSignal.any` forwards the abort in the same tick, so
     there is no event left to wait for. An earlier version of this test awaited the `abort` event
     after calling `abort()` and hung for the full test timeout -- the listener was attached after
     the event had already fired. */
  assert.equal(signal.aborted, true);
  assert.equal(isTimeout(signal.reason), false);
});

test("a normal request is unaffected by the bound", async () => {
  const { url, close } = await serve((respond) => respond());
  try {
    const response = await fetch(url, { signal: requestSignal(null, 5_000) });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
  } finally {
    await close();
  }
});

test("a server that never answers rejects as a timeout, and says so", async () => {
  // The handler is never called back, so the response is never written: the request hangs.
  const { url, close } = await serve(() => {});
  try {
    await assert.rejects(
      () => fetch(url, { signal: requestSignal(null, 50) }),
      (error: unknown) => {
        assert.equal(isTimeout(error), true);
        assert.equal(failureMessage(error), TIMEOUT_MESSAGE);
        return true;
      },
    );
  } finally {
    await close();
  }
});
