import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * A refusal the API bothered to explain reaches the person reading the screen.
 *
 * A super admin pressed Delete on a listing that carried a subscription. The API did exactly what
 * it was written to do: it refused with 409 and a sentence saying what to do instead — *"This
 * listing has a subscription or payment history, which would be deleted with it. Archive it
 * instead: that takes it off the site and keeps the records."* — and there is a test in
 * `check-super-admin-listing-delete.test.mjs` asserting that it does. What the screen showed was
 * "Something went wrong. Please try again."
 *
 * The refusal was written as a plain object, `new DeleteBlockedDto(message, subscriptions,
 * payments)`, which serialises to `{"message": ...}`. `toFailure` in the two staff API clients read
 * a ProblemDetails `detail` and a validation `errors` map, and nothing else, so it fell through to
 * its one generic sentence — the same sentence it gives a 500, a 502 and a timeout. Nothing about
 * the delete was broken: the message existed, travelled the whole way, and was dropped on arrival.
 *
 * Eighteen handlers answer in that shape, so this was never only about deleting a listing. This
 * file holds the three parts of the fix together:
 *
 *   1. both clients read all three shapes the API actually uses;
 *   2. with no message at all, the status picks the wording rather than one sentence for every
 *      failure;
 *   3. the staff copy of `messageForStatus` has not drifted from the public site's.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

const read = (...parts) => readFileSync(join(root, ...parts), "utf8");

const staffLib = ["apps", "staff-website", "src", "lib"];
const CLIENTS = [
  ["admin-api.ts", read(...staffLib, "admin-api.ts")],
  ["super-admin-api.ts", read(...staffLib, "super-admin-api.ts")],
];
const staffWording = read(...staffLib, "api-failure-message.ts");
const siteWording = read("apps", "main-website", "src", "lib", "api-failure-message.ts");

/** The `toFailure` function of one client. */
function toFailure(source, name) {
  const start = source.indexOf("async function toFailure(response: Response)");
  assert.notEqual(start, -1, `${name} no longer has a toFailure`);
  const end = source.indexOf("\n}", start);
  return source.slice(start, end);
}

test("both staff clients read every error shape the API sends", () => {
  for (const [name, source] of CLIENTS) {
    const body = toFailure(source, name);
    assert.match(body, /body\.errors/, `${name} must read a validation problem's fields`);
    assert.match(body, /body\.detail/, `${name} must read a ProblemDetails detail`);
    assert.match(
      body,
      /typeof body\.message === "string"/,
      `${name} must read a plain { message } body, which is what eighteen handlers return — ` +
        "including the one that refuses to delete a listing with a subscription",
    );
  }
});

test("with no message of its own, the status picks the wording", () => {
  for (const [name, source] of CLIENTS) {
    const body = toFailure(source, name);
    assert.match(
      body,
      /let message = messageForStatus\(response\.status\)/,
      `${name} must not open with one sentence that fits every failure`,
    );
    assert.doesNotMatch(
      body,
      /let message = "Something went wrong/,
      `${name} has gone back to the generic sentence as its default`,
    );
  }
});

test("the staff wording has not drifted from the public site's", () => {
  /* Two copies, because the two sites are separate workspaces with no shared runtime package and
     `packages/api-client` is an empty placeholder. The same arrangement as the permission codes in
     components/minia/nav.ts, which are mirrored from C# and held in step by a test rather than by
     the compiler. */
  const decision = (source) => {
    const start = source.indexOf("export function messageForStatus(status: number): string {");
    assert.notEqual(start, -1, "messageForStatus was renamed");
    return source
      .slice(start, source.indexOf("\n}", start))
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "")
      .replace(/\s+/g, " ")
      .trim();
  };
  assert.equal(
    decision(staffWording),
    decision(siteWording),
    "the two copies of messageForStatus answer differently; make them agree or share the module",
  );
});

test("the staff copy quotes nothing from the server but the status", () => {
  // The same guarantee the public copy carries: no stack trace, SQL text or host can reach a staff
  // screen through the fallback, whatever an unhandled exception's ProblemDetails contains.
  assert.doesNotMatch(staffWording, /response\.|body\.|JSON\.parse/, "the fallback must read only the status");
});

// ---------------------------------------------------------------- the API's side of the contract
const endpointsDir = join(root, "backend", "BusinessDirectory.Api", "Endpoints");

/** Handler files that answer a failure with a plain `{ message }` object. */
function messageShapedResponses() {
  const found = [];
  for (const file of readdirSync(endpointsDir)) {
    if (!file.endsWith(".cs")) continue;
    const source = readFileSync(join(endpointsDir, file), "utf8");
    const count = [...source.matchAll(/new\s*\{\s*message\s*=/g)].length;
    if (count > 0) found.push([file, count]);
  }
  return found;
}

test("the API really does answer in the shape the clients now read", () => {
  // Guards the guard: if every handler were rewritten as ProblemDetails tomorrow, the `message`
  // branch above would be dead code and this test is where that is noticed.
  const shaped = messageShapedResponses();
  const total = shaped.reduce((sum, [, count]) => sum + count, 0);
  assert.ok(
    total >= 10,
    `only ${total} handlers answer with a { message } body; if the API has moved to ` +
      "ProblemDetails, simplify the clients rather than leaving both",
  );
});

test("the delete refusal's own payload is one the staff clients can read", () => {
  /* `DeleteBlockedDto(string Message, int Subscriptions, int Payments)` with the web JSON defaults
     — no naming policy is configured in Program.cs — serialises its first property to `message`,
     which is the property the clients read. The counts travel with it and are ignored for now; the
     sentence is what the screen needs. */
  const endpoints = read("backend", "BusinessDirectory.Api", "Endpoints", "SuperAdminListingEndpoints.cs");
  assert.match(
    endpoints,
    /record DeleteBlockedDto\(string Message,/,
    "the blocked-delete payload must lead with Message, or the clients cannot read it",
  );
  assert.match(endpoints, /Archive it instead/, "the refusal must still name the thing to do instead");

  const program = read("backend", "BusinessDirectory.Api", "Program.cs");
  assert.doesNotMatch(
    program,
    /PropertyNamingPolicy/,
    "a JSON naming policy would change `message` to something the clients do not read",
  );
});
