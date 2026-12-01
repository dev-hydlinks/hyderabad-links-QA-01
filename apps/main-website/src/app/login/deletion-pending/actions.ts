"use server";

import { redirect } from "next/navigation";
import { requestRevokeCode, revokeDeletion } from "@/lib/owner-api";
import { setSessionCookies } from "@/lib/session";
import type { RevokeState } from "./revoke-state";

/**
 * Cancels a scheduled account deletion.
 *
 * <b>The OTP is the authentication.</b> There is no session here and there cannot be one — a
 * pending account is issued no tokens, which is the whole point of the state. So ownership is
 * proved the same way it is at sign-in: a code sent to the number, under its own purpose, so a
 * code obtained for signing in cannot be presented here instead.
 *
 * Nothing about the account's state is read or shown before that code is verified. The deadline on
 * screen came from the sign-in that reached this page, which had already verified a code of its
 * own — so no unauthenticated caller learns whether a given number is being deleted.
 */
export async function revokeAction(
  _previous: RevokeState,
  formData: FormData,
): Promise<RevokeState> {
  const phone = String(formData.get("phone") ?? "");
  const intent = String(formData.get("intent") ?? "");

  if (intent === "request") {
    const sent = await requestRevokeCode(phone);
    return sent.ok
      ? { step: "code", phone, notice: "We sent a 6-digit code by SMS. It is valid for 5 minutes." }
      : { step: "confirm", phone, error: sent.message };
  }

  const code = String(formData.get("code") ?? "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(code)) return { step: "code", phone, error: "Enter the 6-digit code." };

  const result = await revokeDeletion(phone, code);
  if (!result.ok) return { step: "code", phone, error: result.message };

  /* The API cancels the deletion and issues a session in the same transaction, so there is no
     moment where the account is active but the owner is still locked out. */
  await setSessionCookies(result.data);
  redirect("/account?deletionRevoked=1");
}
