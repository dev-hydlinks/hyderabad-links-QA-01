// Shared by the three remove actions (server) and the button that calls them (client). Kept out of
// actions.ts, which is a "use server" file and may only export async functions: a type or constant
// exported from there arrives as undefined in the browser rather than failing loudly. Same reason
// links/form-state.ts exists.

/**
 * What came back from removing one FAQ, content section or attribute.
 *
 * `message` is only set when the removal did not happen. The actions used to return `void` and
 * discard the API's result, so a refused removal — a listing that is not yours, a row already gone,
 * an API that is down — looked exactly like a successful one: the item stayed on the page and
 * nothing said why.
 */
export type RemoveState = { message?: string };

export const emptyRemoveState: RemoveState = {};
