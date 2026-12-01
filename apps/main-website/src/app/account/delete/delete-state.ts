// Shared by the delete action (server) and its form (client). Kept out of actions.ts for the same
// reason as revoke-state.ts beside it: a "use server" file may only export async functions.

/** The two steps of asking for deletion: ask for a code, then present it. */
export type DeleteState = { step: "confirm" | "code"; error?: string; notice?: string };

export const initialDeleteState: DeleteState = { step: "confirm" };
