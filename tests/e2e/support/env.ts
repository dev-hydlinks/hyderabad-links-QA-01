/**
 * Everything the test run reads from the environment, resolved once and in one place.
 *
 * Two modes, and the difference matters:
 *
 *   **mock** (the default) starts the mock API from support/mock-api and points both websites at
 *   it. No database, no secrets, nothing to install. It can render screens and walk forms, and it
 *   proves nothing about the API's own rules, because it is not the API.
 *
 *   **live** runs against a real API on a real development database. It is the only mode in which a
 *   permission, an entitlement or a moderation decision means anything. It does not start the API:
 *   the API needs `ConnectionStrings:Default` from user-secrets, so you start it yourself with
 *   `npm run dev:api` and this config starts only the two websites against it.
 *
 * Set `HL_MODE=live` to switch. Everything else has a default that works locally.
 */

import { resolve } from "node:path";

export type Mode = "mock" | "live";

export const MODE: Mode = process.env.HL_MODE === "live" ? "live" : "mock";

const port = (value: string | undefined, fallback: number) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

/** The mock API gets a port of its own, so a real API on 5080 can stay running while it runs. */
export const MOCK_API_PORT = port(process.env.MOCK_API_PORT, 5099);

export const MAIN_PORT = port(process.env.HL_MAIN_PORT, 3000);
export const STAFF_PORT = port(process.env.HL_STAFF_PORT, 3001);

/*
 * `localhost`, not `127.0.0.1`, even though they are the same machine. Next.js's development
 * server blocks its own HMR websocket when the page is opened from a host that is not in
 * `allowedDevOrigins`, and the default list has `localhost` in it. Browsing 127.0.0.1 therefore
 * fills the console with a failed websocket on every page — noise that looks like a fault.
 */
export const MAIN_URL = process.env.HL_MAIN_URL ?? `http://localhost:${MAIN_PORT}`;
export const STAFF_URL = process.env.HL_STAFF_URL ?? `http://localhost:${STAFF_PORT}`;

/** What the websites are told to call. In mock mode that is the mock; in live mode the real API. */
export const API_URL =
  MODE === "mock"
    ? `http://127.0.0.1:${MOCK_API_PORT}`
    : (process.env.HL_API_URL ?? process.env.API_BASE_URL ?? "http://127.0.0.1:5080");

/**
 * Who the tests sign in as.
 *
 * In mock mode these have to match the fixtures in support/mock-api/data.mjs, and they do by
 * default. In live mode they are accounts on your development database, and the OTP code needs
 * `Auth:DummyOtpEnabled` to be true in `appsettings.Development.json` — which is an authentication
 * bypass, so it belongs on a development machine and nowhere else.
 */
export const ACCOUNTS = {
  owner: {
    phone: process.env.HL_OWNER_PHONE ?? "9876543210",
    otp: process.env.HL_OWNER_OTP ?? "123456",
  },
  customer: {
    phone: process.env.HL_CUSTOMER_PHONE ?? "9000000001",
    otp: process.env.HL_CUSTOMER_OTP ?? "123456",
  },
  admin: {
    email: process.env.HL_ADMIN_EMAIL ?? "admin@example.com",
    password: process.env.HL_ADMIN_PASSWORD ?? "test-password-1234",
    /** Base32 TOTP secret. Needed in live mode only; mock mode accepts any six digits. */
    totpSecret: process.env.HL_ADMIN_TOTP_SECRET ?? "",
  },
  superAdmin: {
    email: process.env.HL_SUPER_ADMIN_EMAIL ?? "super@example.com",
    password: process.env.HL_SUPER_ADMIN_PASSWORD ?? "test-password-1234",
    totpSecret: process.env.HL_SUPER_ADMIN_TOTP_SECRET ?? "",
  },
} as const;

/*
 * Absolute, both of them, and deliberately: Playwright resolves some relative paths against the
 * configuration file and others against the working directory, so a relative path here works until
 * somebody runs the tests from another folder. `__dirname` is available because Playwright loads
 * these files as CommonJS.
 */

/** Where storage states (signed-in cookie jars) are kept. Git-ignored: they hold session cookies. */
export const AUTH_DIR = resolve(__dirname, "../.auth");

/** Reports, traces, screenshots and the mock API's list of endpoints it has no fixture for. */
export const REPORT_DIR = resolve(__dirname, "../reports");

/** True when a suite that needs a real API should skip instead of testing the mock. */
export const needsLive = (what: string) => ({
  condition: MODE !== "live",
  reason: `${what} can only be checked against a real API and database. Re-run with HL_MODE=live.`,
});
