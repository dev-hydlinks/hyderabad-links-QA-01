// Shared by the correction form (client) and its server action. Kept out of the "use server" file.

export type CorrectionState = {
  /** What went wrong, ready to show. One message, not a list: the first field error is enough. */
  error?: string;
  /** Set once the save worked, so the form can say so without a redirect losing the page. */
  saved?: boolean;
  /** Changes a React form key, so a successful save re-reads the saved values. */
  rev?: number;
};

export const initialCorrectionState: CorrectionState = {};
