"use server";

import type { CashfreeMode } from "@cashfreepayments/cashfree-js";
import { startSubscriptionPayment } from "@/lib/owner-api";

export type StartPaymentState =
  | {
      ok: true;
      orderId: string;
      amountPaise: number;
      currency: string;
      paymentSessionId: string;
      planName: string;
      businessName: string;
      mode: CashfreeMode;
    }
  | { ok: false; message: string };

/**
 * Creates a Cashfree payment session through our API.
 *
 * The Cashfree client secret never reaches the browser.
 * The browser receives only the payment session ID needed to open checkout.
 *
 * Payment success is never determined by this action or by the browser.
 * The API verifies the payment directly with Cashfree before activating a subscription.
 */
export async function startPaymentAction(listingId: number): Promise<StartPaymentState> {
  const result = await startSubscriptionPayment(listingId);

  if (!result.ok) {
    return { ok: false, message: result.message };
  }

  return { ok: true, ...result.data };
}
