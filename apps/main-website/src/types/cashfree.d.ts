
declare module "@cashfreepayments/cashfree-js" {
  export type CashfreeMode = "sandbox" | "production";

  export interface CashfreeCheckoutOptions {
    paymentSessionId: string;
    redirectTarget?: "_self" | "_blank" | "_top" | "_modal";
  }

  export interface CashfreeCheckoutResult {
    error?: {
      message?: string;
    };
    redirect?: boolean;
    paymentDetails?: unknown;
  }

  export interface Cashfree {
    checkout(
      options: CashfreeCheckoutOptions,
    ): Promise<CashfreeCheckoutResult | undefined>;
  }

  export function load(options: {
    mode: CashfreeMode;
  }): Promise<Cashfree | null>;
}
