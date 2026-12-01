"use server";

import { redirect } from "next/navigation";
import { confirmDeletion, requestDeletionCode } from "@/lib/owner-api";
import { clearSessionCookies } from "@/lib/session";
import type { DeleteState } from "./delete-state";

/**
 * Asks for this account to be deleted.
 *
 * <b>The OTP is not a formality.</b> Nothing is marked until a code sent to the account's own
 * number comes back correct, under a purpose of its own — so a borrowed session, or a sign-in code
 * glimpsed in a notification, cannot delete an account. The number is read from the account on the
 * server; the request never names it.
 *
 * Once confirmed, the API revokes every session the account has. This browser's cookies are
 * cleared here to match, rather than left pointing at tokens that have stopped working.
 */
export async function deleteAccountAction(
  _previous: DeleteState,
  formData: FormData,
): Promise<DeleteState> {
  const intent = String(formData.get("intent") ?? "");

  if (intent === "request") {
    const sent = await requestDeletionCode();
    return sent.ok
      ? { step: "code", notice: "We sent a 6-digit code by SMS. It is valid for 5 minutes." }
      : { step: "confirm", error: sent.message };
  }

  const code = String(formData.get("code") ?? "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(code)) return { step: "code", error: "Enter the 6-digit code." };

  const result = await confirmDeletion(code);
  if (!result.ok) return { step: "code", error: result.message };

  await clearSessionCookies();
  redirect(`/login/deletion-requested?until=${encodeURIComponent(result.data.deletionScheduledFor)}`);
}
