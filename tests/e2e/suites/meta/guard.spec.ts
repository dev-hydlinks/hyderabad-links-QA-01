/**
 * The production guard is a safety mechanism, so it gets tested like one.
 *
 * If this file ever fails, do not relax the guard: a test run that can reach production is the one
 * failure mode in this directory that cannot be undone.
 */

import { test, expect } from "@playwright/test";
import { assertSafeTarget } from "../../support/guard";

const PRODUCTION = [
  "https://hyderabadlinks.com",
  "https://www.hyderabadlinks.com",
  "https://hyderabad-links.vercel.app",
  "https://main-hyderabad-links-api.azurewebsites.net",
  "http://198.38.93.235:1433",
];

for (const target of PRODUCTION) {
  test(`refuses ${target}`, () => {
    expect(() => assertSafeTarget("the target", target)).toThrow(/Refusing to run/);
  });

  test(`refuses ${target} even when remote targets are allowed`, () => {
    const before = process.env.HL_ALLOW_REMOTE_TARGET;
    process.env.HL_ALLOW_REMOTE_TARGET = "1";
    try {
      expect(() => assertSafeTarget("the target", target)).toThrow(/production host/);
    } finally {
      if (before === undefined) delete process.env.HL_ALLOW_REMOTE_TARGET;
      else process.env.HL_ALLOW_REMOTE_TARGET = before;
    }
  });
}

for (const target of ["http://localhost:3000", "http://127.0.0.1:3001", "http://127.0.0.1:5099"]) {
  test(`allows ${target}`, () => {
    expect(() => assertSafeTarget("the target", target)).not.toThrow();
  });
}

test("refuses a host that is neither local nor confirmed", () => {
  const before = process.env.HL_ALLOW_REMOTE_TARGET;
  delete process.env.HL_ALLOW_REMOTE_TARGET;
  try {
    expect(() => assertSafeTarget("the target", "https://staging.example.com")).toThrow(/not local/);
  } finally {
    if (before !== undefined) process.env.HL_ALLOW_REMOTE_TARGET = before;
  }
});

test("rejects something that is not a URL at all", () => {
  expect(() => assertSafeTarget("the target", "localhost:3000")).toThrow(/is not a URL/);
});
