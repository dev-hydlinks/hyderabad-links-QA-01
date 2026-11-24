/**
 * The mock API: a plain Node HTTP server that answers the endpoints in routes.mjs.
 *
 * No dependencies on purpose. It is started by Playwright's `webServer` in mock mode and by
 * `npm run test:e2e:mock-api` when you want to poke at it by hand.
 *
 * Two things it does besides answering:
 *
 *   - **It records every request**, and writes the ones it has no route for to
 *     `tests/e2e/reports/mock-api-misses.jsonl`. That file is the to-do list for growing the
 *     fixtures: each line is an endpoint some page needed and did not get. A miss answers 501 with
 *     an explanation, not 500, so the failure in the report says what is missing.
 *   - **It can be reset.** `POST /__mock/reset` puts the fixture state back, so a test that writes
 *     cannot change what the next one sees.
 */

import { createServer } from "node:http";
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { freshState } from "./data.mjs";
import { routes } from "./routes.mjs";

/** "GET /api/v1/public/cities/:city/localities" -> a matcher that pulls out `city`. */
function compile(key) {
  const [method, pattern] = key.split(" ");
  const names = [];
  const source = pattern
    .split("/")
    .map((segment) => {
      if (!segment.startsWith(":")) return segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      names.push(segment.slice(1));
      return "([^/]+)";
    })
    .join("/");
  return { method, regex: new RegExp(`^${source}$`), names, key };
}

const compiled = Object.keys(routes).map(compile);

function match(method, pathname) {
  for (const route of compiled) {
    if (route.method !== method) continue;
    const found = route.regex.exec(pathname);
    if (!found) continue;
    const params = {};
    route.names.forEach((name, index) => {
      params[name] = decodeURIComponent(found[index + 1]);
    });
    return { handler: routes[route.key], params, key: route.key };
  }
  return null;
}

async function readBody(request) {
  if (request.method === "GET" || request.method === "HEAD") return undefined;
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  if (chunks.length === 0) return undefined;
  const raw = Buffer.concat(chunks).toString("utf8");
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

export function createMockApi({ missLogPath = null, quiet = true } = {}) {
  let state = freshState();
  const requests = [];
  const misses = [];

  if (missLogPath) mkdirSync(dirname(missLogPath), { recursive: true });

  function recordMiss(entry) {
    misses.push(entry);
    if (!missLogPath) return;
    try {
      appendFileSync(missLogPath, `${JSON.stringify(entry)}\n`, "utf8");
    } catch {
      // A test run must not fail because the log could not be written.
    }
  }

  const server = createServer(async (request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    const send = (status, body) => {
      const payload = body === undefined ? "" : JSON.stringify(body);
      response.writeHead(status, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      });
      response.end(payload);
      if (!quiet) console.log(`${status} ${request.method} ${url.pathname}`);
    };

    requests.push({ method: request.method, path: url.pathname, query: url.search, at: Date.now() });

    // ---- the mock's own control surface, outside /api so it can never shadow a real route
    if (url.pathname === "/__mock/reset" && request.method === "POST") {
      state = freshState();
      return send(200, { reset: true });
    }
    if (url.pathname === "/__mock/health") return send(200, { ok: true, routes: compiled.length });
    if (url.pathname === "/__mock/requests") return send(200, requests);
    if (url.pathname === "/__mock/misses") return send(200, misses);

    const found = match(request.method, url.pathname);
    if (!found) {
      recordMiss({ method: request.method, path: url.pathname, query: url.search });
      return send(501, {
        detail:
          "The mock API has no fixture for this endpoint. Add it to tests/e2e/support/mock-api/routes.mjs, " +
          "or run this suite in live mode against the real API.",
        endpoint: `${request.method} ${url.pathname}`,
      });
    }

    try {
      const body = await readBody(request);
      const bearer = (request.headers.authorization ?? "").replace(/^Bearer\s+/i, "") || null;
      const result = await found.handler({
        state,
        params: found.params,
        query: url.searchParams,
        body,
        bearer,
        headers: request.headers,
      });

      if (result === null || result === undefined) return send(404, { detail: "Not found." });
      if (typeof result === "object" && "status" in result && Object.keys(result).length <= 2) {
        const { status, body: payload } = result;
        return send(status, status === 204 ? undefined : payload);
      }
      return send(200, result);
    } catch (error) {
      // A throw here is a fault in the fixtures, not in the site. Say so loudly.
      console.error(`mock-api: handler for ${found.key} threw`, error);
      return send(500, { detail: `The mock API's own handler for ${found.key} threw: ${error.message}` });
    }
  });

  return {
    server,
    get misses() {
      return misses;
    },
    listen: (port, host = "127.0.0.1") =>
      new Promise((resolve) => server.listen(port, host, () => resolve(server.address()))),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
