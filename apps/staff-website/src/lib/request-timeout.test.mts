// Run with `npm run test:web`. No test framework and no new dependency: Node's own test runner,
// and Node's own type stripping to read the TypeScript. `.mts` for the same two reasons the public
// site's copy of this file gives — it is unambiguously an ES module, and it falls outside this
// app's `tsconfig.json` `include` (`**/*.ts`), so importing `./request-timeout.ts` by its real
// filename needs no compiler option turned on for the whole app.
//
// Two of these stand up a real `node:http` server on an ephemeral port and call the real `fetch`.
// That is deliberate: a timeout asserted against a stubbed clock proves the arithmetic and not the
// behaviour, and the behaviour is the whole point — the request has to actually stop. One server
// answers at once, the other never answers at all, and the bound is what separates them.

import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import {
  INCOMPLETE_BODY_MESSAGE,
  REFRESH_TIMEOUT_MS,
  REQUEST_TIMEOUT_MS,
  TIMEOUT_MESSAGE,
  UNREACHABLE_MESSAGE,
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

test("a server that never answers rejects as a timeout, and says so", async () => {
  // Never calls `respond`, so the only thing that can end this request is the bound.
  const { url, close } = await serve(() => {});
  try {
    const error = await fetch(url, { signal: requestSignal(null, 50) }).then(
      () => null,
      (reason: unknown) => reason,
    );
    assert.notEqual(error, null, "the request should not have succeeded");
    assert.equal(isTimeout(error), true);
    assert.equal(failureMessage(error), TIMEOUT_MESSAGE);
  } finally {
    await close();
  }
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

test("requestSignal keeps the caller's ability to cancel", async () => {
  const caller = new AbortController();
  const signal = requestSignal(caller.signal, 60_000);
  assert.equal(signal.aborted, false);
  caller.abort();
  // Aborting the caller's own controller aborts the combined signal, and not as a timeout: the two
  // are different events and `isTimeout` is what tells them apart.
  assert.equal(signal.aborted, true);
  assert.equal(isTimeout(signal.reason), false);
});

test("an unreachable host is reported as unreachable, not as a timeout", async () => {
  // Nothing is listening on this port, so `fetch` fails to connect rather than running out of time.
  const error = await fetch("http://127.0.0.1:1/", { signal: requestSignal(null, 5_000) }).then(
    () => null,
    (reason: unknown) => reason,
  );
  assert.notEqual(error, null);
  assert.equal(isTimeout(error), false);
  assert.equal(failureMessage(error), UNREACHABLE_MESSAGE);
});

test("the three messages are distinct, so one cannot be mistaken for another", () => {
  const messages = [TIMEOUT_MESSAGE, UNREACHABLE_MESSAGE, INCOMPLETE_BODY_MESSAGE];
  assert.equal(new Set(messages).size, messages.length);
  for (const message of messages) {
    assert.ok(message.length > 0);
  }
});

test("the refresh bound is shorter than the ordinary one, because it runs before the page", () => {
  /* Not an arbitrary pair of numbers. `proxy.ts` is middleware: its budget is spent before anything
     can be drawn, so it must not be allowed to cost as much as a page's own call. If these ever
     come out equal, the reasoning in `request-timeout.ts` no longer matches the code. */
  assert.ok(
    REFRESH_TIMEOUT_MS < REQUEST_TIMEOUT_MS,
    `the refresh bound (${REFRESH_TIMEOUT_MS}ms) must be shorter than the request bound (${REQUEST_TIMEOUT_MS}ms)`,
  );
  assert.ok(REFRESH_TIMEOUT_MS > 0);
});

test("isTimeout reads the name rather than the constructor", () => {
  /* Matched by shape on purpose: this module is imported by middleware as well as by the Node
     runtime, and the two do not guarantee the same `DOMException` identity. A plain object with the
     right name therefore has to answer true, or the check is runtime-dependent. */
  assert.equal(isTimeout({ name: "TimeoutError" }), true);
  assert.equal(isTimeout({ name: "AbortError" }), false);
  assert.equal(isTimeout(new Error("boom")), false);
  assert.equal(isTimeout(null), false);
  assert.equal(isTimeout(undefined), false);
  assert.equal(isTimeout("TimeoutError"), false);
});
