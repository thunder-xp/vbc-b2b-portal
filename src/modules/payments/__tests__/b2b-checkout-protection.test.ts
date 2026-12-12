import { createHash, createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST } from "@/app/api/payments/maib/callback/route";
import { PaymentProviderError, type PaymentProvider } from "../providers/payment-provider";
import { SupabaseB2bPaymentRepository } from "../repositories/supabase/b2b-payment.supabase-repository";
import { B2bPaymentService } from "../services/b2b-payment.service";

// Run the real callback authenticator, parser, dispatcher, service and RPC mapping.
// The SQL transition and exactly-once event are tested in b2b_maib_online_payment_v1_runtime.sql.
const boundary = vi.hoisted(() => ({
  user: vi.fn(),
  admin: vi.fn(),
  retail: vi.fn(),
  b2b: vi.fn(),
}));

vi.mock("@/src/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc: boundary.admin }) }));
vi.mock("@/src/lib/supabase/server", () => ({ createClient: async () => ({ rpc: boundary.user }) }));
vi.mock("@/src/modules/payments/server", () => ({
  createRetailPaymentService: () => ({ confirmMaibCallback: boundary.retail }),
  createB2bPaymentService: boundary.b2b,
  maibReviewProviderEnvironment: () => ({}),
}));

const order = {
  partnerOrderId: "11111111-1111-4111-8111-111111111111",
  idempotencyKey: "22222222-2222-4222-8222-222222222222",
  locale: "ro",
} as const;
const attemptId = "33333333-3333-4333-8333-333333333333";
const checkoutId = "44444444-4444-4444-8444-444444444444";
const paymentId = "55555555-5555-4555-8555-555555555555";
const checkoutUrl = "https://checkout-sandbox.maib.md/checkout";
const claimed = {
  outcome: "CLAIMED", attemptId, amount: "199.95", currency: "MDL",
  orderNumber: "B2B-QA", orderCreatedAt: "2026-12-12T09:00:00Z", locale: "ro",
};
const key = "local-callback-fixture";
const provider = {
  provider: "maib",
  createCheckout: vi.fn<PaymentProvider["createCheckout"]>(),
  getCheckoutEvidence: vi.fn<PaymentProvider["getCheckoutEvidence"]>(),
  createRefund: vi.fn(), getRefundEvidence: vi.fn(), getPaymentRefundState: vi.fn(),
} satisfies PaymentProvider;
const service = new B2bPaymentService(new SupabaseB2bPaymentRepository(), provider);

function callback(changes = {}, cookie?: string, signingKey = key) {
  const body = JSON.stringify({
    checkoutId, paymentId, orderId: attemptId, paymentStatus: "Executed",
    amount: 199.95, paymentAmount: 199.95, currency: "MDL", paymentCurrency: "MDL",
    paymentExecutedAt: "2026-12-12T09:05:00Z", ...changes,
  });
  const timestamp = String(Date.now());
  const signature = createHmac("sha256", signingKey).update(body).update("." + timestamp).digest("base64");
  return POST(new Request("https://portal.example.test/api/payments/maib/callback", {
    method: "POST", body,
    headers: {
      "x-signature-timestamp": timestamp, "x-signature": "sha256=" + signature,
      ...(cookie ? { cookie } : {}),
    },
  }));
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("MAIB_SIGNATURE_KEY", key);
  vi.stubEnv("MAIB_CALLBACK_MAX_SKEW_SECONDS", "300");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("No network during payment tests")));
  boundary.b2b.mockReturnValue(service);
  boundary.retail.mockResolvedValue({ outcome: "UNKNOWN_CHECKOUT" });
  provider.createCheckout.mockResolvedValue({
    checkoutId, checkoutUrl, providerStatus: "WaitingForInit",
    authLatencyMs: 1, checkoutLatencyMs: 1, httpCalls: 2,
  });
});

afterEach(() => {
  const networkCalls = vi.mocked(fetch).mock.calls.length;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  expect(networkCalls).toBe(0);
});

describe("B2B checkout protection at the MAIB and Supabase boundaries", () => {
  it("binds the server quote once and reuses the pending checkout after a refresh", async () => {
    boundary.user.mockResolvedValueOnce({ data: claimed })
      .mockResolvedValueOnce({ data: { ...claimed, outcome: "REUSE_PENDING", checkoutUrl } });
    boundary.admin.mockResolvedValueOnce({ data: true });
    const input = { ...order, cartId: "foreign", amount: 1, currency: "USD", vat: 0 };
    const initial = await service.initiate(input);
    const retry = await service.initiate(order);
    expect(initial).toMatchObject({ outcome: "SUCCESS", reused: false, paymentAttemptId: attemptId });
    expect(retry).toMatchObject({ outcome: "SUCCESS", reused: true, paymentAttemptId: attemptId, checkoutUrl });
    expect(boundary.user).toHaveBeenNthCalledWith(1, "claim_b2b_payment_attempt_v1", {
      p_partner_order_id: order.partnerOrderId, p_idempotency_key: order.idempotencyKey,
      p_provider: "maib", p_locale: "ro", p_return_access_token_hash: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    expect(provider.createCheckout).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      amount: claimed.amount, currency: "MDL", paymentAttemptId: attemptId,
    }));
    expect(boundary.admin).toHaveBeenCalledExactlyOnceWith("complete_b2b_payment_attempt_checkout_v1",
      expect.objectContaining({ p_idempotency_key: order.idempotencyKey, p_attempt_id: attemptId, p_provider_checkout_id: checkoutId }));
  });

  it.each(["NOT_ELIGIBLE", "INVALID_ORDER_STATE", "UNPRICED_ORDER", "PAYMENT_ATTEMPT_EXISTS"])(
    "never initiates another charge when the order claim returns %s", async (outcome) => {
      boundary.user.mockResolvedValue({ data: { outcome } });
      await expect(service.initiate(order)).resolves.toMatchObject({ outcome, checkoutUrl: null });
      expect(provider.createCheckout).not.toHaveBeenCalled();
      expect(boundary.admin).not.toHaveBeenCalled();
    },
  );

  it.each([true, false])("preserves the provider ambiguity decision on initiation (ambiguous=%s)", async (ambiguous) => {
    boundary.user.mockResolvedValueOnce({ data: claimed });
    boundary.admin.mockResolvedValueOnce({ data: true });
    provider.createCheckout.mockRejectedValueOnce(new PaymentProviderError("checkout", "UNAVAILABLE", ambiguous));
    await expect(service.initiate(order)).resolves.toMatchObject({ outcome: "MAIB_CHECKOUT_FAILED" });
    expect(boundary.admin).toHaveBeenCalledExactlyOnceWith("record_b2b_payment_attempt_failure_v1", {
      p_attempt_id: attemptId, p_idempotency_key: order.idempotencyKey,
      p_failure_code: "CHECKOUT:UNAVAILABLE", p_terminal: !ambiguous,
    });
    expect(provider.createCheckout).toHaveBeenCalledOnce();
  });

  it("confirms the same attempt after a cart switch and a sessionless replay without any live ERP or bank call", async () => {
    boundary.admin.mockResolvedValueOnce({ data: { outcome: "PAID", attemptId, paymentStatus: "paid" } })
      .mockResolvedValueOnce({ data: { outcome: "DUPLICATE", attemptId, paymentStatus: "paid" } });
    const response = await callback({}, "active_cart=another-project");
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect((await callback()).status).toBe(200);
    expect(boundary.admin).toHaveBeenCalledTimes(2);
    expect(boundary.admin.mock.calls[0]).toEqual(boundary.admin.mock.calls[1]);
    expect(boundary.admin).toHaveBeenCalledWith("confirm_maib_b2b_payment_callback_v1", {
      p_provider_checkout_id: checkoutId, p_provider_payment_id: paymentId, p_order_reference: attemptId,
      p_checkout_amount: "199.95", p_checkout_currency: "MDL", p_payment_amount: "199.95",
      p_payment_currency: "MDL", p_provider_status: "Executed",
      p_provider_event_at: "2026-12-12T09:05:00Z", p_provider_rrn: null,
    });
    expect(boundary.user).not.toHaveBeenCalled();
    expect(provider.createCheckout).not.toHaveBeenCalled();
    expect(provider.getCheckoutEvidence).not.toHaveBeenCalled();
  });

  it.each(["Declined", "Cancelled", "Pending", "Expired"])(
    "forwards %s evidence without converting it to an execution or opening a new checkout", async (paymentStatus) => {
      boundary.admin.mockResolvedValue({ data: { outcome: "NON_PAID", attemptId, paymentStatus: "pending" } });
      expect((await callback({ paymentStatus })).status).toBe(200);
      expect(boundary.admin).toHaveBeenCalledExactlyOnceWith("confirm_maib_b2b_payment_callback_v1",
        expect.objectContaining({ p_provider_status: paymentStatus, p_order_reference: attemptId }));
      expect(provider.createCheckout).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["AMOUNT_MISMATCH", { paymentAmount: 1 }, { p_payment_amount: "1.00" }],
    ["CURRENCY_MISMATCH", { paymentCurrency: "EUR" }, { p_payment_currency: "EUR" }],
    ["ORDER_MISMATCH", { orderId: order.partnerOrderId }, { p_order_reference: order.partnerOrderId }],
  ] as const)("propagates %s without acknowledging payment", async (outcome, change, evidence) => {
    boundary.admin.mockResolvedValue({ data: { outcome } });
    expect((await callback(change)).status).toBe(422);
    expect(boundary.admin).toHaveBeenCalledExactlyOnceWith("confirm_maib_b2b_payment_callback_v1",
      expect.objectContaining(evidence));
    expect(provider.createCheckout).not.toHaveBeenCalled();
  });

  it("rejects a validly formatted signature from another key before dispatch", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect((await callback({}, undefined, "other-fixture")).status).toBe(401);
    expect(boundary.retail).not.toHaveBeenCalled();
    expect(boundary.admin).not.toHaveBeenCalled();
  });

  it("only reads paid evidence on reconciliation and never attempts to charge again", async () => {
    boundary.admin.mockResolvedValueOnce({ data: { attemptId, checkoutId, status: "paid" } });
    await expect(service.reconcileMaibPayment(attemptId)).resolves.toMatchObject({ outcome: "DUPLICATE", attemptId });
    expect(boundary.admin).toHaveBeenCalledExactlyOnceWith("get_maib_b2b_payment_reconciliation_context_v1",
      { p_payment_attempt_id: attemptId });
    expect(provider.getCheckoutEvidence).not.toHaveBeenCalled();
    expect(provider.createCheckout).not.toHaveBeenCalled();
  });

  it("never treats a return token for another attempt as payment evidence", async () => {
    const token = "a".repeat(64);
    boundary.admin.mockResolvedValueOnce({ data: null });
    await expect(service.getReturnState(attemptId, token)).resolves.toBeNull();
    expect(boundary.admin).toHaveBeenCalledExactlyOnceWith("get_b2b_payment_return_state_v1", {
      p_payment_attempt_id: attemptId, p_return_access_token_hash: createHash("sha256").update(token).digest("hex"),
    });
    expect(provider.createCheckout).not.toHaveBeenCalled();
  });
});
