// OpenServ Graph Sharding runtime client for Signoff's three isolated graphs:
//   1. signoff-preflight        (pre-payment x402 decode, policy, tiered intent & verbatim-quote audit)
//   2. signoff-settlement-audit (post-payment race-drift, reply verification & payee-pinning rule)
//   3. signoff-catalog-triage   (catalog-wide drift & WAF/HTTP anomaly classification)
import dotenv from "dotenv";
import type { Decision, Fit, Input, Listing, Live, Offer, Paid, Pin, Policy, Reason } from "./guard.js";
import { requestUrl } from "./guard.js";

export type TierUsed = "deterministic_only" | "fast_llm" | "deep_llm";

export type GraphUsage = {
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  cached_tokens: number;
  reasoning_tokens: number;
};

export type GraphRun<T> = {
  graphId: string;
  runId: string | null;
  latencyMs: number;
  usage: GraphUsage | null;
  output: T;
};

export type GraphConfig = {
  apiKey?: string;
  baseUrl?: string;
  preflightGraphId?: string;
  settlementGraphId?: string;
  triageGraphId?: string;
  timeoutMs?: number;
};

export function loadGraphConfig(overrides: Partial<GraphConfig> = {}): GraphConfig {
  dotenv.config({ path: [".env.local", ".env"], quiet: true });
  return {
    apiKey: overrides.apiKey ?? process.env.SERV_API_KEY?.trim(),
    baseUrl: (overrides.baseUrl ?? process.env.SERV_BASE_URL?.trim() ?? "https://inference-api.openserv.ai/v1").replace(/\/$/, ""),
    preflightGraphId: overrides.preflightGraphId ?? process.env.SIGNOFF_PREFLIGHT_GRAPH_ID?.trim(),
    settlementGraphId: overrides.settlementGraphId ?? process.env.SIGNOFF_SETTLEMENT_GRAPH_ID?.trim(),
    triageGraphId: overrides.triageGraphId ?? process.env.SIGNOFF_TRIAGE_GRAPH_ID?.trim(),
    timeoutMs: overrides.timeoutMs ?? 90_000,
  };
}

// ---------------------------------------------------------------------------
// Graph 1: signoff-preflight
// ---------------------------------------------------------------------------

export type PreflightInput = {
  listing: {
    id: string;
    scope: string;
    method: string;
    url: string;
    priceUsd: number | null;
    state: string | null;
    job: string;
    inputs: string;
    promised: string;
  };
  request: {
    resolvedUrl: string;
    bodyJson: string;
  };
  live: {
    http: number | null;
    paymentRequiredHeader: string | null;
    responseBody: string;
    error: string | null;
  };
  pin: { payTo: string; firstSeen: string } | null;
  policy: { maxUsd: number; slippageBps: number };
  userIntent: string | null;
};

export type PreflightOutput = {
  decision: "ALLOW" | "REFUSE" | "HOLD";
  reasons: Reason[];
  notes: Reason[];
  offer: Offer | null;
  fit: { verdict: "yes" | "no" | "unsure"; reason: string; evidence: string } | null;
  tierUsed: TierUsed;
  quoteGrounded: boolean | null;
  driftRatio: number | null;
  highStakes: boolean;
};

export function buildPreflightInput(
  listing: Listing,
  input: Input,
  live: Live,
  pin: Pin | undefined,
  policy: Policy,
  userIntent?: string,
): PreflightInput {
  let paymentRequiredHeader = live.rawHeader ?? null;
  let responseBody = live.rawBody ?? "";
  // Fallback synthesis when replaying older receipts/reports that stored decoded `live.offer` / `otherOffers` without raw headers.
  if (!paymentRequiredHeader && !responseBody && live.http === 402) {
    if (live.offer) {
      responseBody = JSON.stringify({
        x402Version: 2,
        accepts: [
          {
            scheme: live.offer.scheme,
            network: live.offer.network,
            asset: live.offer.asset,
            amount: String(Math.round(live.offer.amountUsd * 1e6)),
            payTo: live.offer.payTo,
          },
        ],
      });
    } else if (live.otherOffers > 0) {
      responseBody = JSON.stringify({
        x402Version: 2,
        accepts: Array.from({ length: live.otherOffers }, () => ({
          scheme: "exact",
          network: "non-base",
          asset: "non-base-usdc",
          amount: "1",
          payTo: "0x0000000000000000000000000000000000000000",
        })),
      });
    }
  }
  return {
    listing: {
      id: listing.id,
      scope: listing.scope,
      method: listing.method,
      url: listing.url,
      priceUsd: listing.priceUsd ?? null,
      state: listing.state ?? null,
      job: listing.job ?? "",
      inputs: listing.inputs ?? "",
      promised: listing.promised ?? "",
    },
    request: {
      resolvedUrl: requestUrl(listing, input),
      bodyJson: JSON.stringify(input.body ?? null),
    },
    live: {
      http: live.http ?? null,
      paymentRequiredHeader,
      responseBody: responseBody.slice(0, 12_000),
      error: live.error ?? null,
    },
    pin: pin ? { payTo: pin.payTo, firstSeen: pin.firstSeen } : null,
    policy: { maxUsd: policy.maxUsd, slippageBps: policy.slippageBps },
    userIntent: userIntent?.trim() ? userIntent.trim() : null,
  };
}

// ---------------------------------------------------------------------------
// Graph 2: signoff-settlement-audit
// ---------------------------------------------------------------------------

export type SettlementAuditInput = {
  preflightRunId: string | null;
  listing: {
    id: string;
    scope: string;
    job: string;
    promised: string;
  };
  checkedOffer: { amountUsd: number; payTo: string } | null;
  paid: {
    ok: boolean;
    tx: string | null;
    amountUsd: number | null;
    http: number | null;
    replyText: string;
  };
  userIntent: string | null;
};

export type SettlementAuditOutput = {
  preflightRunId: string | null;
  txHash: string | null;
  deliveryStatus: "satisfied" | "unsatisfied" | "unclear" | "failed" | "race_drift" | "unverified_no_intent";
  pinAction: "pin_payee" | "hold_pin" | "quarantine_payee" | "do_not_pin";
  paidDiffersFromChecked: boolean;
  settlementDeltaUsd: number | null;
  missingPromisedFields: string[];
  replyFit: { verdict: "yes" | "no" | "unsure"; reason: string; evidence: string } | null;
  tierUsed: TierUsed;
  quoteGrounded: boolean | null;
  auditNotes: string[];
};

export function buildSettlementAuditInput(params: {
  preflightRunId: string | null;
  listing: Listing;
  checkedOffer: Offer | null;
  paid: Pick<Paid, "ok" | "tx" | "amountUsd" | "http" | "reply">;
  userIntent?: string | null;
}): SettlementAuditInput {
  const replyText =
    typeof params.paid.reply === "string"
      ? params.paid.reply
      : params.paid.reply === null || params.paid.reply === undefined
        ? ""
        : JSON.stringify(params.paid.reply);
  return {
    preflightRunId: params.preflightRunId,
    listing: {
      id: params.listing.id,
      scope: params.listing.scope,
      job: params.listing.job ?? "",
      promised: params.listing.promised ?? "",
    },
    checkedOffer: params.checkedOffer
      ? { amountUsd: params.checkedOffer.amountUsd, payTo: params.checkedOffer.payTo }
      : null,
    paid: {
      ok: params.paid.ok,
      tx: params.paid.tx,
      amountUsd: params.paid.amountUsd,
      http: params.paid.http,
      replyText: replyText.slice(0, 12_000),
    },
    userIntent: params.userIntent?.trim() ? params.userIntent.trim() : null,
  };
}

// ---------------------------------------------------------------------------
// Graph 3: signoff-catalog-triage
// ---------------------------------------------------------------------------

export type CatalogTriageInput = {
  catalogId: string;
  scope: string;
  catalogState: string | null;
  listedUsd: number | null;
  preflightRunId: string | null;
  preflightDecision: "ALLOW" | "REFUSE" | "HOLD";
  reasonCodes: string[];
  noteCodes: string[];
  liveHttp: number | null;
  liveAmountUsd: number | null;
  liveScheme: string | null;
  responseSnippet: string;
  hostAnomalyCount: number;
};

export type CatalogTriageOutput = {
  catalogId: string;
  scope: string;
  preflightRunId: string | null;
  priority: "P0" | "P1" | "P2" | "P3";
  recommendedCatalogState: "keep_works" | "reprice" | "mark_stale" | "mark_broken" | "investigate_waf";
  rootCauseCategory: string;
  driftRatio: number | null;
  suggestedPriceUsd: number | null;
  hostAnomalyCount: number;
  summary: string;
  tierUsed: TierUsed;
};

export function buildCatalogTriageInput(params: {
  catalogId: string;
  scope: string;
  catalogState: string | null;
  listedUsd: number | null;
  preflightRunId: string | null;
  decision: Decision;
  live: Live;
  hostAnomalyCount: number;
}): CatalogTriageInput {
  return {
    catalogId: params.catalogId,
    scope: params.scope,
    catalogState: params.catalogState,
    listedUsd: params.listedUsd,
    preflightRunId: params.preflightRunId,
    preflightDecision: params.decision.decision,
    reasonCodes: params.decision.reasons.map((r) => r.code),
    noteCodes: params.decision.notes.map((n) => n.code),
    liveHttp: params.live.http,
    liveAmountUsd: params.live.offer?.amountUsd ?? null,
    liveScheme: params.live.offer?.scheme ?? null,
    responseSnippet: (params.live.rawBody ?? params.live.error ?? "").slice(0, 2_000),
    hostAnomalyCount: params.hostAnomalyCount,
  };
}

// ---------------------------------------------------------------------------
// Low-level OpenServ Responses API runner for `gr_*` graphs
// ---------------------------------------------------------------------------

export function extractResponseText(payload: any): string {
  if (typeof payload?.output_text === "string" && payload.output_text.trim()) {
    return payload.output_text;
  }
  if (Array.isArray(payload?.output)) {
    for (const item of payload.output) {
      if (Array.isArray(item?.content)) {
        for (const part of item.content) {
          if (typeof part?.text === "string" && part.text.trim()) return part.text;
        }
      }
    }
  }
  throw new Error("OpenServ graph response contained no output_text");
}

function parseUsage(raw: any): GraphUsage | null {
  if (!raw || typeof raw !== "object") return null;
  return {
    input_tokens: Number(raw.input_tokens ?? 0),
    output_tokens: Number(raw.output_tokens ?? 0),
    total_tokens: Number(raw.total_tokens ?? 0),
    cached_tokens: Number(raw.input_tokens_details?.cached_tokens ?? 0),
    reasoning_tokens: Number(raw.output_tokens_details?.reasoning_tokens ?? 0),
  };
}

export async function invokeGraph<TInput, TOutput>(
  graphId: string,
  input: TInput,
  cfg: GraphConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<GraphRun<TOutput>> {
  if (!graphId || !graphId.startsWith("gr_")) {
    throw new Error(`Invalid OpenServ graph ID: ${graphId || "(empty)"}`);
  }
  if (!cfg.apiKey) {
    throw new Error("SERV_API_KEY is not set");
  }
  const t0 = Date.now();
  const res = await fetchImpl(`${cfg.baseUrl}/responses`, {
    method: "POST",
    signal: AbortSignal.timeout(cfg.timeoutMs ?? 90_000),
    headers: {
      Authorization: `Bearer ${cfg.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: graphId,
      instructions: JSON.stringify(input),
    }),
  });
  const runId = res.headers.get("x-openserv-request-id");
  const text = await res.text();
  const latencyMs = Date.now() - t0;
  if (!res.ok) {
    throw new Error(`OpenServ graph ${graphId} failed (${res.status}): ${text.slice(0, 300)}`);
  }
  const data = JSON.parse(text);
  const outText = extractResponseText(data);
  const output = JSON.parse(outText) as TOutput;
  return {
    graphId,
    runId,
    latencyMs,
    usage: parseUsage(data.usage),
    output,
  };
}

/** Runs Graph 1 (signoff-preflight) fail-closed: any transport/schema error yields HOLD graph_unavailable. */
export async function runPreflightGraph(
  input: PreflightInput,
  cfg: GraphConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<GraphRun<PreflightOutput>> {
  const graphId = cfg.preflightGraphId ?? "";
  try {
    return await invokeGraph<PreflightInput, PreflightOutput>(graphId, input, cfg, fetchImpl);
  } catch (e: any) {
    return {
      graphId: graphId || "unconfigured",
      runId: null,
      latencyMs: 0,
      usage: null,
      output: {
        decision: "HOLD",
        reasons: [{ code: "graph_unavailable", detail: String(e?.message ?? e).slice(0, 200) }],
        notes: [],
        offer: null,
        fit: null,
        tierUsed: "deterministic_only",
        quoteGrounded: null,
        driftRatio: null,
        highStakes: false,
      },
    };
  }
}

/** Runs Graph 2 (signoff-settlement-audit) fail-closed: errors yield hold_pin instead of pinning unverified payees. */
export async function runSettlementAuditGraph(
  input: SettlementAuditInput,
  cfg: GraphConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<GraphRun<SettlementAuditOutput>> {
  const graphId = cfg.settlementGraphId ?? "";
  try {
    return await invokeGraph<SettlementAuditInput, SettlementAuditOutput>(graphId, input, cfg, fetchImpl);
  } catch (e: any) {
    return {
      graphId: graphId || "unconfigured",
      runId: null,
      latencyMs: 0,
      usage: null,
      output: {
        preflightRunId: input.preflightRunId,
        txHash: input.paid.tx,
        deliveryStatus: "unclear",
        pinAction: "hold_pin",
        paidDiffersFromChecked: false,
        settlementDeltaUsd: null,
        missingPromisedFields: [],
        replyFit: { verdict: "unsure", reason: `Graph error: ${String(e?.message ?? e).slice(0, 160)}`, evidence: "" },
        tierUsed: "deterministic_only",
        quoteGrounded: null,
        auditNotes: [`settlement audit graph failed closed: ${String(e?.message ?? e).slice(0, 160)}`],
      },
    };
  }
}

/** Runs Graph 3 (signoff-catalog-triage) on anomalous rows from Graph 1. */
export async function runCatalogTriageGraph(
  input: CatalogTriageInput,
  cfg: GraphConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<GraphRun<CatalogTriageOutput>> {
  const graphId = cfg.triageGraphId ?? "";
  return invokeGraph<CatalogTriageInput, CatalogTriageOutput>(graphId, input, cfg, fetchImpl);
}

export function preflightToDecisionAndFit(out: PreflightOutput): { decision: Decision; fit?: Fit } {
  return {
    decision: {
      decision: out.decision,
      reasons: out.reasons,
      notes: out.notes,
    },
    fit: out.fit ? { ...out.fit, model: `graph:${out.tierUsed}` } : undefined,
  };
}
