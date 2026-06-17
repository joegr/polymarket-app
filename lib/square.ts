import { CONFIG } from "./store";

// ---------------------------------------------------------------------------
// Mock Square Payments integration.
//
// This mirrors the shape of a real Square Web Payments SDK + Payments API flow
// so it can be swapped for the real client later:
//   1. Client tokenizes a card -> `sourceId` (nonce). Here we mock it.
//   2. Server calls Square `CreatePayment` with the sourceId + amount.
//   3. Square returns a payment object with id + status.
//
// Replace `createPayment` with a real call to:
//   const { paymentsApi } = new Client({ accessToken, environment });
//   await paymentsApi.createPayment({ sourceId, idempotencyKey, amountMoney });
// ---------------------------------------------------------------------------

export interface MockPaymentResult {
  paymentId: string;
  status: "COMPLETED" | "FAILED";
  amount: number;
  processingFee: number;
  receiptUrl: string;
  cardBrand: string;
  last4: string;
}

const BRANDS = ["VISA", "MASTERCARD", "AMEX", "DISCOVER"];

export function mockTokenize(): string {
  // emulates the opaque card nonce returned by Square.card().tokenize()
  return `cnon:card-nonce-${Math.random().toString(36).slice(2, 12)}`;
}

export async function createPayment(
  sourceId: string,
  amount: number
): Promise<MockPaymentResult> {
  // simulate network + processor latency
  await new Promise((r) => setTimeout(r, 150));

  const failed = !sourceId || sourceId.includes("card-nonce-fail");
  const processingFee =
    Math.round((amount * CONFIG.squareFeeRate + CONFIG.squareFeeFlat) * 100) / 100;
  const id = `sqpay_${Math.random().toString(36).slice(2, 14)}`;

  return {
    paymentId: id,
    status: failed ? "FAILED" : "COMPLETED",
    amount,
    processingFee,
    receiptUrl: `https://squareupsandbox.com/receipt/${id}`,
    cardBrand: BRANDS[Math.floor(Math.random() * BRANDS.length)],
    last4: String(1000 + Math.floor(Math.random() * 8999)).slice(0, 4),
  };
}
