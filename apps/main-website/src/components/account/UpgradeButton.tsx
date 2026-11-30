"use client";

import { useRef, useState } from "react";
import { startPaymentAction } from "@/app/account/listings/[id]/subscription/actions";

/**
 * Pays for the Verified plan.
 *
 * <b>The sequence is deliberate, and this component cannot grant anything.</b>
 *
 * 1. Our own API prepares the payment and records the attempt, so a payment can only ever be made
 *    against a transaction this database already knows about, for a listing it knows, for an amount
 *    it set from the `plans` table.
 * 2. The browser posts PayU's signed form to PayU, who take the card or UPI details on their own
 *    page. No payment detail touches this site.
 * 3. PayU returns the result **to the API**, not here. The API asks PayU server to server what
 *    actually happened before any subscription is granted, and only then redirects back to this
 *    screen with a word saying how it went.
 *
 * That third step is why there is nothing in this file that reports a payment as successful: a
 * browser arriving anywhere, with anything in the URL, proves nothing. The `?payment=` parameter
 * this screen reads afterwards is only ever displayed.
 *
 * A customer who closes the tab mid-payment is not lost either: PayU's server-to-server callback
 * reaches the API without a browser, and that path grants the same subscription.
 *
 * <b>Why a real form submit and not fetch().</b> PayU's checkout is a page, not an API: it expects a
 * top-level form POST and answers with HTML. A hidden auto-submitted form is the whole mechanism,
 * and it works with no JavaScript beyond the click that builds it.
 */
export function UpgradeButton({
  listingId,
  priceLabel,
  renewal,
}: {
  listingId: number;
  priceLabel: string;
  renewal: boolean;
}) {
  const form = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [checkout, setCheckout] = useState<{
    url: string;
    fields: Record<string, string>;
  } | null>(null);

  async function pay() {
    setBusy(true);
    setMessage(null);

    const started = await startPaymentAction(listingId);
    if (!started.ok) {
      setBusy(false);
      // The API's own wording: it is the side that knows whether payments are configured at all,
      // and its messages already say "nothing has been charged", which is what an owner needs.
      setMessage(started.message);
      return;
    }

    /* The fields are rendered exactly as the API supplied them and submitted unchanged. PayU's hash
       covers them, so editing any value here would only produce a payment PayU refuses. */
    setCheckout({ url: started.checkoutUrl, fields: started.fields });

    /* Submitted after React has rendered the inputs. requestAnimationFrame rather than an effect
       because this is a one-shot handover, not state to keep in sync: the page is about to be
       replaced by PayU's. */
    requestAnimationFrame(() => form.current?.submit());
  }

  return (
    <div>
      <button
        type="button"
        onClick={pay}
        disabled={busy}
        className="cursor-pointer rounded-full bg-brand-700 px-7 py-3 text-sm font-extrabold text-white hover:bg-brand-800 disabled:cursor-default disabled:opacity-60"
      >
        {busy ? "Taking you to PayU..." : renewal ? `Renew for ${priceLabel}` : `Get Verified for ${priceLabel}`}
      </button>

      {message ? (
        <p role="alert" className="mt-3 text-sm font-bold text-red-700">
          {message}
        </p>
      ) : null}

      {/*
        The handover to PayU. Rendered only once a payment has been prepared, and never visible: it
        exists for the one submit above. `hidden` rather than CSS, so it is out of the accessibility
        tree as well as off the screen.
      */}
      {checkout ? (
        <form ref={form} action={checkout.url} method="post" hidden aria-hidden="true">
          {Object.entries(checkout.fields).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} readOnly />
          ))}
        </form>
      ) : null}
    </div>
  );
}
