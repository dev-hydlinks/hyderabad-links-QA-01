"use server";

import { revalidatePath } from "next/cache";
import { decideServiceRequest } from "@/lib/admin-api";

export type DecisionState = { error?: string; done?: string };

/**
 * Answering an owner.
 *
 * The note is sent as typed, because the owner is shown it: there is no second private field, and
 * that is deliberate -- one note known to be visible is safer than two where the wrong one can be
 * sent. The API refuses a decline with no reason, and refuses `withdrawn` outright.
 */
export async function decideAction(
  id: number,
  _previous: DecisionState,
  formData: FormData,
): Promise<DecisionState> {
  const status = String(formData.get("status") ?? "");
  if (status !== "in_review" && status !== "accepted" && status !== "declined") {
    return { error: "Choose in review, accepted or declined." };
  }

  const result = await decideServiceRequest(id, {
    status,
    adminNote: String(formData.get("adminNote") ?? "").trim(),
  });
  if (!result.ok) {
    return { error: result.message };
  }

  revalidatePath("/admin/services");
  return { done: "Saved. The owner has been told." };
}
