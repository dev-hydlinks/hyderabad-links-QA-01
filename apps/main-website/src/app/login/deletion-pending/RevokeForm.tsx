"use client";

import { useActionState } from "react";
import { Field, describedBy, fieldClass } from "@/components/ui/Field";
import { revokeAction } from "./actions";
import { initialRevokeState } from "./revoke-state";

const primaryButton =
  "w-full cursor-pointer rounded-full bg-brand-700 px-5 py-3 text-base font-extrabold text-white hover:bg-brand-800 disabled:cursor-default disabled:opacity-60";

/**
 * Calling a scheduled deletion off.
 *
 * Two steps, like the sign-in it sits beside: ask for a code, then present it. The same shape on
 * purpose — somebody who has just been told their account is being deleted should not also have to
 * learn a new way of proving who they are.
 */
export function RevokeForm({ phone }: { phone: string }) {
  const [state, formAction, pending] = useActionState(revokeAction, initialRevokeState(phone));

  return (
    <form action={formAction} className="mt-6">
      <input type="hidden" name="phone" value={state.phone} />

      {state.step === "code" ? (
        <>
          <Field id="code" label="6-digit code">
            <input
              id="code"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              autoFocus
              required
              placeholder="------"
              aria-describedby={describedBy("code", false, false)}
              className={`${fieldClass} text-center text-xl tracking-[0.6em] placeholder:tracking-[0.4em]`}
            />
          </Field>

          <button type="submit" name="intent" value="revoke" disabled={pending} className={`${primaryButton} mt-5`}>
            {pending ? "Checking..." : "Keep my account"}
          </button>
        </>
      ) : (
        <button type="submit" name="intent" value="request" disabled={pending} className={primaryButton}>
          {pending ? "Sending..." : "Cancel deletion and keep my account"}
        </button>
      )}

      {state.notice && !state.error ? (
        <p role="status" className="mt-4 rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-800">
          {state.notice}
        </p>
      ) : null}
      {state.error ? (
        <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}
