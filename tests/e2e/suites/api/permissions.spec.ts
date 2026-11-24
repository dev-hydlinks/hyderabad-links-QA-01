/**
 * The API's own rules, called directly: audiences, refusals and the shape of an error.
 *
 * Live mode only, and deliberately. In mock mode this would be testing the mock, which would be
 * worse than not testing at all — it would report a pass for a rule nothing had checked. The
 * .NET integration tests under backend/BusinessDirectory.IntegrationTests already cover the
 * refusals without a database; this suite is for the same rules against a running API, where a
 * token is real and the permissions come from the database.
 */

import { test, expect } from "@playwright/test";
import { needsLive } from "../../support/env";

const live = needsLive("The API suite");
test.skip(live.condition, live.reason);

test("the API answers its health check", async ({ request, baseURL }) => {
  const response = await request.get(`${baseURL}/health/live`);
  expect(response.status(), "the API is not running; start it with npm run dev:api").toBe(200);
});

test("the OpenAPI document is served in development", async ({ request, baseURL }) => {
  const response = await request.get(`${baseURL}/openapi/v1.json`);
  expect([200, 404]).toContain(response.status());
  if (response.status() === 404) {
    test.info().annotations.push({ type: "note", description: "OpenAPI is switched off in this environment." });
    return;
  }
  const document = await response.json();
  expect(document.paths, "the OpenAPI document has no paths").toBeTruthy();
});

/** Every signed-in route group, and what an unauthenticated call must get back. */
const PROTECTED = [
  "/api/v1/me",
  "/api/v1/me/listings",
  "/api/v1/customer",
  "/api/v1/customer/favourites",
  "/api/v1/admin/me",
  "/api/v1/admin/listings",
  "/api/v1/super-admin/me",
  "/api/v1/super-admin/overview",
];

for (const path of PROTECTED) {
  test(`${path} refuses a call with no token`, async ({ request, baseURL }) => {
    const response = await request.get(`${baseURL}${path}`);
    expect([401, 403], `${path} answered ${response.status()} to an anonymous call`).toContain(response.status());
  });
}

for (const path of PROTECTED) {
  test(`${path} refuses a token that is not a token`, async ({ request, baseURL }) => {
    const response = await request.get(`${baseURL}${path}`, {
      headers: { Authorization: "Bearer not-a-real-token" },
    });
    expect([401, 403], `${path} answered ${response.status()} to a forged token`).toContain(response.status());
  });
}

test("an error does not leak the exception", async ({ request, baseURL }) => {
  const response = await request.get(`${baseURL}/api/v1/public/listings/hyderabad/nowhere/nothing`);
  const body = await response.text();
  for (const leak of ["Microsoft.Data.SqlClient", "StackTrace", "at BusinessDirectory."]) {
    expect(body, `an error response mentions ${leak}`).not.toContain(leak);
  }
});

test("the public endpoints are reachable without a token", async ({ request, baseURL }) => {
  for (const path of ["/api/v1/public/categories", "/api/v1/public/segments", "/api/v1/public/plans"]) {
    const response = await request.get(`${baseURL}${path}`);
    expect(response.status(), `${path} answered ${response.status()}`).toBe(200);
  }
});
