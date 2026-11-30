"use server";

import { startSubscriptionPayment } from "@/lib/owner-api";

export type StartPaymentState =
  | {
      ok: true;
      orderId: string;
      amountPaise: number;
      currency: string;
      /** Where the browser posts the fields below. PayU's own page, chosen by the API. */
      checkoutUrl: string;
      /**
       * The signed form fields. Posted unchanged: PayU's hash covers them, so editing any value
       * here would only produce a payment PayU refuses.
       */
      fields: Record<string, string>;
      planName: string;
      businessName: string;
    }
  | { ok: false; message: string };

/**
 * Prepares a payment for this listing.
 *
 * It goes through the API rather than being done in the browser, because signing the request needs
 * the merchant salt and the browser must never hold it. What comes back is only what PayU's own page
 * needs — including the merchant key, which is a form field by design and authorises nothing without
 * the salt.
 *
 * <b>There is deliberately no counterpart to this action that confirms a payment.</b> PayU returns
 * the result to the API, which verifies it with PayU server to server before granting anything. A
 * browser cannot be the messenger for "this payment succeeded", so it is not given a route to be
 * one.
 */
export async function startPaymentAction(listingId: number): Promise<StartPaymentState> {
  const result = await startSubscriptionPayment(listingId);
  if (!result.ok) {
    // The API's own wording: it is the side that knows whether payments are configured at all, and
    // its 503 already says "nothing has been charged", which is the part an owner needs to read.
    return { ok: false, message: result.message };
  }

  return { ok: true, ...result.data };
}
