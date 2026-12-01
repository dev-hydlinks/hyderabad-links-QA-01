"use client";

import { useActionState } from "react";
import { Field, describedBy, fieldClass } from "@/components/ui/Field";
import { deleteAccountAction } from "./actions";
import { initialDeleteState } from "./delete-state";

const dangerButton =
  "w-full cursor-pointer rounded-full bg-red-700 px-5 py-3 text-base font-extrabold text-white hover:bg-red-800 disabled:cursor-default disabled:opacity-60";

/**
 * Asking for the account to be deleted, in two deliberate steps.
 *
 * The first press only sends a code. Nothing is marked until the second, so there is no single
 * click anywhere in this flow that deletes an account — and the code arrives on the owner's own
 * phone, which is the part a stolen session cannot produce.
 */
export function DeleteAccountForm() {
  const [state, formAction, pending] = useActionState(deleteAccountAction, initialDeleteState);

  return (
    <form action={formAction} className="mt-6">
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

          <button type="submit" name="intent" value="confirm" disabled={pending} className={`${dangerButton} mt-5`}>
            {pending ? "Confirming..." : "Confirm account deletion"}
          </button>
        </>
      ) : (
        <button type="submit" name="intent" value="request" disabled={pending} className={dangerButton}>
          {pending ? "Sending..." : "Send me a code to confirm"}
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
