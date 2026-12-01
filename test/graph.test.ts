import { expect, it } from "vitest";
import { BASE, BASE_USDC, type Listing, type Live } from "../src/guard.js";
import {
  buildCatalogTriageInput,
  buildPreflightInput,
  buildSettlementAuditInput,
  extractResponseText,
  preflightToDecisionAndFit,
  runPreflightGraph,
  runSettlementAuditGraph,
  type PreflightOutput,
  type SettlementAuditOutput,
} from "../src/graph.js";

const listing: Listing = {
  id: "064eadae0eb4a78c7864f5f3",
  scope: "POST agent402.tools /api/base-convert",
  method: "POST",
  url: "https://agent402.tools/api/base-convert",
  priceUsd: 0.001,
  state: "works",
  example: { body: { value: "ff", from: 16, to: 10 } },
  job: "Agent402 Tools: convert: integer between number bases",
  inputs: "value (body, required), from (body, required), to (body, required)",
  promised: "decimal, result",
};

it("builds preflight input preserving raw x402 headers and synthesizing fallback when replaying receipts", () => {
  const liveWithRaw: Live = { http: 402, offer: null, otherOffers: 1, rawHeader: "YWJj", rawBody: "" };
  const p1 = buildPreflightInput(listing, { body: { value: "ff", from: 16, to: 10 } }, liveWithRaw, undefined, { maxUsd: 0.02, slippageBps: 0 }, "Convert ff to decimal");
  expect(p1.live.paymentRequiredHeader).toBe("YWJj");
  expect(p1.userIntent).toBe("Convert ff to decimal");

  const liveReplay: Live = {
    http: 402,
    offer: { network: BASE, asset: BASE_USDC, scheme: "exact", amountUsd: 0.002, payTo: "0xabc" },
    otherOffers: 1,
  };
  const p2 = buildPreflightInput(listing, {}, liveReplay, undefined, { maxUsd: 0.02, slippageBps: 0 });
  expect(JSON.parse(p2.live.responseBody).accepts[0].amount).toBe("2000");
  expect(p2.userIntent).toBeNull();
});

it("extracts output_text from either top-level output_text or OpenAI responses content blocks", () => {
  expect(extractResponseText({ output_text: '{"ok":true}' })).toBe('{"ok":true}');
  expect(extractResponseText({ output: [{ content: [{ type: "output_text", text: '{"a":1}' }] }] })).toBe('{"a":1}');
  expect(() => extractResponseText({ output: [] })).toThrow();
});

it("calls OpenServ Responses API with model=gr_* and maps preflight output and runId", async () => {
  const mockOut: PreflightOutput = {
    decision: "REFUSE",
    reasons: [{ code: "price_drift", detail: "asks $0.002 vs listed $0.001 (2.00x)" }],
    notes: [],
    offer: { network: BASE, asset: BASE_USDC, scheme: "exact", amountUsd: 0.002, payTo: "0xabc" },
    fit: null,
    tierUsed: "deterministic_only",
    quoteGrounded: null,
    driftRatio: 2,
    highStakes: false,
  };
  let seenBody: any = null;
  const mockFetch = (async (_url: any, init: any) => {
    seenBody = JSON.parse(init.body);
    return new Response(
      JSON.stringify({
        output_text: JSON.stringify(mockOut),
        usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 },
      }),
      { status: 200, headers: { "x-openserv-request-id": "run-preflight-123" } },
    );
  }) as typeof fetch;

  const live: Live = { http: 402, offer: mockOut.offer, otherOffers: 1 };
  const run = await runPreflightGraph(
    buildPreflightInput(listing, {}, live, undefined, { maxUsd: 0.02, slippageBps: 0 }, "test"),
    { apiKey: "test-key", baseUrl: "https://inference-api.openserv.ai/v1", preflightGraphId: "gr_testpreflight" },
    mockFetch,
  );
  expect(seenBody.model).toBe("gr_testpreflight");
  expect(run.runId).toBe("run-preflight-123");
  expect(run.usage?.total_tokens).toBe(0);
  expect(preflightToDecisionAndFit(run.output).decision.decision).toBe("REFUSE");
});

it("fails closed to HOLD on Graph 1 transport error and hold_pin on Graph 2 error", async () => {
  const failFetch = (async () => new Response("billing_error", { status: 402 })) as typeof fetch;
  const pre = await runPreflightGraph(
    buildPreflightInput(listing, {}, { http: 402, offer: null, otherOffers: 0 }, undefined, { maxUsd: 0.02, slippageBps: 0 }),
    { apiKey: "k", baseUrl: "https://inference-api.openserv.ai/v1", preflightGraphId: "gr_pre" },
    failFetch,
  );
  expect(pre.output.decision).toBe("HOLD");
  expect(pre.output.reasons[0]!.code).toBe("graph_unavailable");

  const set = await runSettlementAuditGraph(
    buildSettlementAuditInput({
      preflightRunId: "run-1",
      listing,
      checkedOffer: { network: BASE, asset: BASE_USDC, scheme: "exact", amountUsd: 0.001, payTo: "0xabc" },
      paid: { ok: true, tx: "0x1", amountUsd: 0.001, http: 200, reply: { decimal: 255 } },
      userIntent: "Convert ff",
    }),
    { apiKey: "k", baseUrl: "https://inference-api.openserv.ai/v1", settlementGraphId: "gr_set" },
    failFetch,
  );
  expect(set.output.pinAction).toBe("hold_pin");
  expect(set.output.deliveryStatus).toBe("unclear");
});

it("chains Graph 1 runId into Graph 2 settlement audit and Graph 3 catalog triage inputs", async () => {
  const mockSettlement: SettlementAuditOutput = {
    preflightRunId: "run-1",
    txHash: "0xtx",
    deliveryStatus: "satisfied",
    pinAction: "pin_payee",
    paidDiffersFromChecked: false,
    settlementDeltaUsd: 0,
    missingPromisedFields: [],
    replyFit: { verdict: "yes", reason: "255 returned", evidence: '"decimal":255' },
    tierUsed: "fast_llm",
    quoteGrounded: true,
    auditNotes: [],
  };
  const okFetch = (async () =>
    new Response(JSON.stringify({ output_text: JSON.stringify(mockSettlement), usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } }), {
      status: 200,
      headers: { "x-openserv-request-id": "run-set-456" },
    })) as typeof fetch;

  const setRun = await runSettlementAuditGraph(
    buildSettlementAuditInput({
      preflightRunId: "run-1",
      listing,
      checkedOffer: { network: BASE, asset: BASE_USDC, scheme: "exact", amountUsd: 0.001, payTo: "0xabc" },
      paid: { ok: true, tx: "0xtx", amountUsd: 0.001, http: 200, reply: { decimal: 255, result: "255" } },
      userIntent: "Convert ff",
    }),
    { apiKey: "k", baseUrl: "https://inference-api.openserv.ai/v1", settlementGraphId: "gr_set" },
    okFetch,
  );
  expect(setRun.runId).toBe("run-set-456");
  expect(setRun.output.preflightRunId).toBe("run-1");
  expect(setRun.output.pinAction).toBe("pin_payee");

  const triInput = buildCatalogTriageInput({
    catalogId: listing.id,
    scope: listing.scope,
    catalogState: "works",
    listedUsd: 0.001,
    preflightRunId: "run-1",
    decision: { decision: "REFUSE", reasons: [{ code: "price_drift", detail: "2x" }], notes: [] },
    live: { http: 402, offer: { network: BASE, asset: BASE_USDC, scheme: "exact", amountUsd: 0.002, payTo: "0xabc" }, otherOffers: 1 },
    hostAnomalyCount: 4,
  });
  expect(triInput.preflightRunId).toBe("run-1");
  expect(triInput.hostAnomalyCount).toBe(4);
  expect(triInput.reasonCodes).toEqual(["price_drift"]);
});
