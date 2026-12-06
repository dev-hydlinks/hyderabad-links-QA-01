"use client";

import { useState } from "react";
import { load } from "@cashfreepayments/cashfree-js";
import { startPaymentAction } from "@/app/account/listings/[id]/subscription/actions";

export function UpgradeButton({
  listingId,
  priceLabel,
  renewal,
}: {
  listingId: number;
  priceLabel: string;
  renewal: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function pay() {
    if (busy) return;

    setBusy(true);
    setMessage(null);

    try {
      // Create the order on our backend first.
      const started = await startPaymentAction(listingId);

      if (!started.ok) {
        setMessage(started.message);
        setBusy(false);
        return;
      }

      if (!started.paymentSessionId) {
        throw new Error("Cashfree did not return a payment session. Please try again.");
      }

      /* The environment comes from the API with the session, not from this component: a payment
         session is only valid on the host that created it, and the API is the thing that chose that
         host (Payments:Environment). QA sends "sandbox". */
      const cashfree = await load({ mode: started.mode });

      if (!cashfree) {
        throw new Error("Unable to load Cashfree checkout. Please try again.");
      }

      // Open Cashfree's hosted checkout in the current tab.
      const result = await cashfree.checkout({
        paymentSessionId: started.paymentSessionId,
        redirectTarget: "_self",
      });

      if (result?.error) {
        throw new Error(
          result.error.message || "Cashfree checkout could not be opened.",
        );
      }

      // Do not mark the payment successful here.
      // The backend verifies the payment with Cashfree.
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Unable to start payment. Please try again.",
      );
      setBusy(false);
    }
  }

  return (
    <div>
      <button
        type="button"
        onClick={pay}
        disabled={busy}
        className="cursor-pointer rounded-full bg-brand-700 px-7 py-3 text-sm font-extrabold text-white hover:bg-brand-800 disabled:cursor-default disabled:opacity-60"
      >
        {busy
          ? "Opening secure checkout..."
          : renewal
            ? `Renew for ${priceLabel}`
            : `Get Verified for ${priceLabel}`}
      </button>

      {message ? (
        <p role="alert" className="mt-3 text-sm font-bold text-red-700">
          {message}
        </p>
      ) : null}
    </div>
  );
}
