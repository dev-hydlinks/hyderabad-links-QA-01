"use server";

import { revalidatePath } from "next/cache";
import { requestService, withdrawServiceRequest } from "@/lib/owner-api";

/**
 * Asking us for something, and taking the ask back.
 *
 * Neither action decides anything. Whether a service is open, whether the plan covers it, and
 * whether this listing is yours are all the API's to answer -- a server action is just another
 * caller, and a rule enforced only here is a rule a direct call skips.
 */

export type ServiceActionState = { error?: string; done?: string };

export async function requestServiceAction(
  serviceKey: string,
  _previous: ServiceActionState,
  formData: FormData,
): Promise<ServiceActionState> {
  const rawListing = String(formData.get("listingId") ?? "");
  const listingId = rawListing === "" ? null : Number.parseInt(rawListing, 10);
  if (listingId !== null && !Number.isSafeInteger(listingId)) {
    return { error: "Choose which business this is about." };
  }

  const result = await requestService({
    serviceKey,
    listingId,
    note: String(formData.get("note") ?? "").trim(),
  });
  if (!result.ok) {
    return { error: result.message };
  }

  revalidatePath("/account/services");
  return { done: "Asked. We will come back to you — you can see the status below." };
}

export async function withdrawServiceRequestAction(
  id: number,
  _previous: ServiceActionState,
): Promise<ServiceActionState> {
  const result = await withdrawServiceRequest(id);
  if (!result.ok) {
    return { error: result.message };
  }

  revalidatePath("/account/services");
  return { done: "Withdrawn." };
}
