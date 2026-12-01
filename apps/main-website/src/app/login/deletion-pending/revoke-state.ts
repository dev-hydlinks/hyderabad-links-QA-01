// Shared by the revoke action (server) and its form (client). Kept out of actions.ts, which is a
// "use server" file and may only export async functions: a type or a constant exported from there
// is a build error, and before that was enforced it arrived as undefined in the browser instead of
// failing loudly. Same reason links/form-state.ts and about/remove-state.ts exist.

/** The two steps of calling a deletion off: ask for a code, then present it. */
export type RevokeState = {
  step: "confirm" | "code";
  phone: string;
  error?: string;
  notice?: string;
};

export const initialRevokeState = (phone: string): RevokeState => ({ step: "confirm", phone });
