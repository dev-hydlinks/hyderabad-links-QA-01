import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * What the plan is sold as, and what is actually charged.
 *
 * Three screens quote the Verified plan -- the public pricing page, the owner's Plans and payment
 * page, and the per-listing Plan and payment page -- and they have drifted once already: the middle
 * one offered four things and left out two, so an owner reaching it from the dashboard saw a
 * smaller plan than the listing's own screen was selling for the same ₹399. Every number on all
 * three now comes from `/api/v1/public/plans`, which reads `dbo.plans`; what this file guards is
 * that they keep coming from there, that nothing claims a feature that does not exist, and that the
 * amount charged is never the browser's idea of it.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const read = (...parts) => readFileSync(join(root, ...parts), "utf8");
const stripComments = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^\s*\/\/.*$/gm, "");

const pricing = read("apps", "main-website", "src", "app", "pricing", "page.tsx");
const ownerPlans = read("apps", "main-website", "src", "app", "account", "subscription", "page.tsx");
const listingPlan = read(
  "apps", "main-website", "src", "app", "account", "listings", "[id]", "subscription", "page.tsx",
);
const button = read("apps", "main-website", "src", "components", "account", "UpgradeButton.tsx");
const gateway = read("backend", "BusinessDirectory.Api", "Payments", "PaymentGateway.cs");
const subscriptions = read("backend", "BusinessDirectory.Api", "Payments", "Subscriptions.cs");
const ownerSubs = read("backend", "BusinessDirectory.Api", "Endpoints", "OwnerSubscriptionEndpoints.cs");

// ---------------------------------------------------------------- presentation
test("the paid plan is the one the pricing page recommends", () => {
  assert.match(pricing, /MOST USEFUL/, "the recommended plan needs a badge");
  assert.match(pricing, /paid \? "border-amber-300/, "and a card that looks different");
  assert.match(pricing, /tone=\{paid \? "cta" : "ghost"\}/, "and the stronger of the two buttons");
});

test("every allowance on every surface is read from the plan, not written in the page", () => {
  for (const [name, source] of [["pricing", pricing], ["owner plans", ownerPlans], ["listing plan", listingPlan]]) {
    assert.ok(
      /plan\.photoLimit|paidPlan\.photoLimit/.test(source),
      `${name} must take the banner allowance from the plan`,
    );
    assert.ok(
      !/₹399|39900/.test(stripComments(source)),
      `${name} has the price written into it; it must come from pricePaise`,
    );
  }
});

test("the three S0041 features are quoted on the owner's surfaces", () => {
  // These are the newest rows and so the likeliest to be added in one place and forgotten in another.
  for (const [name, source] of [["pricing", pricing], ["owner plans", ownerPlans], ["listing plan", listingPlan]]) {
    assert.match(source, /awardLimit/, `${name} must quote the awards allowance`);
    assert.match(source, /languageLimit/, `${name} must quote the languages allowance`);
  }
});

test("nothing unfinished is sold as finished", () => {
  /* Promote and Ads are placeholder screens: no inventory, no endpoint, no second payment path.
     They are listed, because a feature an owner cannot see is a feature they cannot ask for -- but
     they say what they are. */
  assert.match(listingPlan, /comingSoon: true/);
  assert.match(ownerPlans, /coming soon/);
});

test("no plan row sends an owner through a redirect stub", () => {
  /* `/photos`, `/hours`, `/links` and `/about` only redirect to the editor now, so a row pointing
     at one cost a second navigation to reach where the first could have gone. */
  const stubs = ["photos", "hours", "links", "about"];
  for (const stub of stubs) {
    assert.ok(
      !stripComments(listingPlan).includes("href: `/account/listings/${id}/" + stub + "`"),
      `a plan row still points at the /${stub} stub`,
    );
  }
});

// ---------------------------------------------------------------- what is charged
test("the amount comes from the database, never from the browser", () => {
  /* The button posts a listing id and nothing else. If an amount ever travels from the client, the
     price becomes whatever the payer says it is. */
  assert.match(button, /await startPaymentAction\(listingId\)/);
  assert.ok(
    !/amount|paise|price/i.test(button.replace(/priceLabel/g, "")),
    "the upgrade button must not handle an amount; it only shows a label",
  );
  assert.match(ownerSubs, /AND price_paise > 0/, "the paid plan is selected from dbo.plans");
  assert.match(gateway, /order_amount = amountPaise \/ 100m/);
});

test("a payment for the wrong amount grants nothing", () => {
  assert.match(
    subscriptions,
    /if \(paidAmountPaise is not null && paidAmountPaise\.Value != orderAmountPaise\)/,
    "the amount is compared against the order before any plan is granted",
  );
  assert.match(listingPlan, /amount_mismatch/, "and the owner is told, rather than left guessing");
});

test("the browser never decides that a payment succeeded", () => {
  assert.match(button, /Do not mark the payment successful here/);
  assert.match(
    listingPlan,
    /\*\*only ever\n\s*\*\s*displayed\*\*/,
    "the ?payment= value is a sentence, not a verdict",
  );
});

test("every outcome has words of its own", () => {
  // Including the two that are neither success nor failure, which is where optimism does damage.
  for (const outcome of ["success", "already_applied", "pending", "failed", "amount_mismatch", "unavailable"]) {
    assert.match(listingPlan, new RegExp(outcome), `the ${outcome} outcome needs its own message`);
  }
  assert.match(listingPlan, /Do not pay again/, "a pending payment must say not to pay twice");
});

test("the button says it is working, and cannot be pressed twice", () => {
  assert.match(button, /Opening secure checkout/);
  assert.match(button, /disabled=\{busy\}/);
  assert.match(button, /if \(busy\) return;/);
});

test("the checkout host is chosen by the API, not by the page", () => {
  // A payment session is only valid on the host that created it, and QA must stay on sandbox.
  assert.match(button, /load\(\{ mode: started\.mode \}\)/);
});
