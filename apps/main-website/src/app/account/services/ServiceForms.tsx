"use client";

import { useActionState } from "react";
import type { OwnerService, ServiceRequest } from "@/lib/owner-api";
import {
  requestServiceAction,
  withdrawServiceRequestAction,
  type ServiceActionState,
} from "./actions";

/**
 * The two forms on the Services screen.
 *
 * Client components only so each shows its own pending and outcome state. Every decision — whether
 * a service is open, whether the plan covers it, whether the listing is yours — is the API's.
 */

const EMPTY: ServiceActionState = {};

function Outcome({ state }: { state: ServiceActionState }) {
  if (state.error) {
    return (
      <p role="alert" className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
        {state.error}
      </p>
    );
  }
  if (state.done) {
    return (
      <p role="status" className="mt-2 rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-800">
        {state.done}
      </p>
    );
  }
  return null;
}

/**
 * Asking about one service.
 *
 * The business is chosen from a dropdown rather than assumed, because "advertise my restaurant" and
 * "advertise my clinic" are different requests and the person answering needs to know which. For a
 * Verified-only service the list holds only the listings that qualify, and when none do the form is
 * replaced by what to do about it — an upgrade prompt is more use than a disabled button.
 */
export function RequestServiceForm({
  service,
  listings,
}: {
  service: OwnerService;
  listings: { id: number; name: string; verified: boolean }[];
}) {
  const [state, formAction, pending] = useActionState(
    requestServiceAction.bind(null, service.key),
    EMPTY,
  );

  const eligible = service.verifiedOnly ? listings.filter((l) => l.verified) : listings;

  if (service.verifiedOnly && eligible.length === 0) {
    return (
      <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
        {service.name} is part of the Verified plan. Upgrade a listing and you can ask about it from
        here.
      </p>
    );
  }

  return (
    <form action={formAction} className="mt-3">
      <label className="block text-sm font-bold text-ink" htmlFor={`listing-${service.key}`}>
        Which business
      </label>
      <select
        id={`listing-${service.key}`}
        name="listingId"
        required={service.verifiedOnly}
        defaultValue={eligible.length === 1 ? String(eligible[0]!.id) : ""}
        className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-sm"
      >
        <option value="">
          {service.verifiedOnly ? "Choose a business" : "Not about one business"}
        </option>
        {eligible.map((listing) => (
          <option key={listing.id} value={listing.id}>
            {listing.name}
          </option>
        ))}
      </select>

      <label className="mt-3 block text-sm font-bold text-ink" htmlFor={`note-${service.key}`}>
        Anything to tell us
      </label>
      <p className="text-xs text-muted">{service.needs}</p>
      <textarea
        id={`note-${service.key}`}
        name="note"
        rows={3}
        maxLength={1000}
        className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-sm"
      />

      <button
        type="submit"
        disabled={pending}
        className="mt-3 cursor-pointer rounded-lg bg-brand-600 px-4 py-2 text-sm font-bold text-white hover:bg-brand-700 disabled:opacity-60"
      >
        {pending ? "Sending..." : `Ask about ${service.name.toLowerCase()}`}
      </button>
      <Outcome state={state} />
    </form>
  );
}

/** Taking an ask back. Only offered while it is still open, which is what the API allows. */
export function WithdrawButton({ request }: { request: ServiceRequest }) {
  const [state, formAction, pending] = useActionState(
    withdrawServiceRequestAction.bind(null, request.id),
    EMPTY,
  );

  return (
    <form action={formAction} className="inline">
      <button
        type="submit"
        disabled={pending}
        className="cursor-pointer text-sm font-bold text-brand-700 hover:underline disabled:opacity-60"
      >
        {pending ? "Withdrawing..." : "Withdraw"}
      </button>
      <Outcome state={state} />
    </form>
  );
}
