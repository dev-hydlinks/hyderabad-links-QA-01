"use client";

import { useEffect, useId, useRef, useState } from "react";
import { UpgradeButton } from "@/components/account/UpgradeButton";

/**
 * The upgrade prompt behind every locked Verified feature.
 *
 * It explains one feature, displays the price supplied by the API,
 * and uses the same Cashfree checkout implementation as the subscription page.
 *
 * There is exactly one payment implementation in this project.
 */
export function UpgradeModal({
  listingId,
  priceLabel,
  featureTitle,
  featureBenefit,
  trigger,
  paymentsLive,
}: {
  listingId: number;
  priceLabel: string;
  featureTitle: string;
  featureBenefit: string;
  trigger: React.ReactNode;
  paymentsLive: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const titleId = useId();

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);

  return (
    <>
      <span onClick={() => setOpen(true)}>{trigger}</span>

      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onClose={() => setOpen(false)}
        onClick={(event) => {
          if (event.target === dialog.current) setOpen(false);
        }}
        className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-2xl border border-line bg-white p-0 text-ink backdrop:bg-brand-800/40"
      >
        <div className="px-6 py-6 sm:px-7">
          <p className="text-[11px] font-black tracking-[0.18em] text-brand-700 uppercase">
            Verified listing
          </p>

          <h2 id={titleId} className="mt-1 text-xl font-black tracking-tight text-brand-800">
            {featureTitle}
          </h2>

          <p className="mt-2 text-sm leading-relaxed text-muted">{featureBenefit}</p>

          <p className="mt-5 border-t border-line pt-4 text-sm text-muted">
            Everything in the Verified listing, for{" "}
            <span className="text-base font-black text-ink">{priceLabel}</span> a year.
          </p>

          <div className="mt-5 flex flex-wrap items-center gap-3">
            {paymentsLive ? (
              <UpgradeButton listingId={listingId} priceLabel={priceLabel} renewal={false} />
            ) : (
              <p className="text-sm font-bold text-muted">
                Online payment is not switched on yet, so nothing can be charged today.
              </p>
            )}

            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-sm font-bold text-muted hover:text-ink hover:underline"
            >
              Not now
            </button>
          </div>

          <p className="mt-4 text-xs text-muted">
            Payments are securely processed by Cashfree. Card and UPI details are handled through
            Cashfree checkout and never reach HYDERABAD LINKS.{" "}
            <a
              href={`/account/listings/${listingId}/subscription`}
              className="font-bold text-brand-700 hover:underline"
            >
              See everything Verified includes
            </a>
          </p>
        </div>
      </dialog>
    </>
  );
}
