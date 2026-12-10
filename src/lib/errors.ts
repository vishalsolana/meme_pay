export type PaymentErrorCode =
  | "NOT_FOUND"
  | "BAD_REQUEST"
  | "UNAUTHORIZED"
  | "PAYMENT_EXPIRED"
  | "PAYMENT_ALREADY_PAID"
  | "INSUFFICIENT_USDC"
  | "INSUFFICIENT_SOL"
  | "INSUFFICIENT_TOKEN"
  | "NO_ROUTE"
  | "PRICE_IMPACT_TOO_HIGH"
  | "TOKEN_NOT_ALLOWED"
  | "NO_PAYMENT_OPTION"
  | "TX_TOO_LARGE"
  | "SWAP_UNAVAILABLE";

const STATUS: Record<PaymentErrorCode, number> = {
  NOT_FOUND: 404,
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  PAYMENT_EXPIRED: 410,
  PAYMENT_ALREADY_PAID: 409,
  INSUFFICIENT_USDC: 400,
  INSUFFICIENT_SOL: 400,
  INSUFFICIENT_TOKEN: 400,
  NO_ROUTE: 400,
  PRICE_IMPACT_TOO_HIGH: 400,
  TOKEN_NOT_ALLOWED: 400,
  NO_PAYMENT_OPTION: 400,
  TX_TOO_LARGE: 400,
  SWAP_UNAVAILABLE: 503,
};

/** An error whose message is safe to show to the customer or merchant. */
export class PaymentError extends Error {
  readonly status: number;
  constructor(readonly code: PaymentErrorCode, message: string) {
    super(message);
    this.name = "PaymentError";
    this.status = STATUS[code];
  }
}
