export type PaymentErrorCode =
  | "NOT_FOUND"
  | "BAD_REQUEST"
  | "UNAUTHORIZED"
  | "PAYMENT_EXPIRED"
  | "PAYMENT_ALREADY_PAID"
  | "INSUFFICIENT_USDC"
  | "INSUFFICIENT_SOL";

const STATUS: Record<PaymentErrorCode, number> = {
  NOT_FOUND: 404,
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  PAYMENT_EXPIRED: 410,
  PAYMENT_ALREADY_PAID: 409,
  INSUFFICIENT_USDC: 400,
  INSUFFICIENT_SOL: 400,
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
