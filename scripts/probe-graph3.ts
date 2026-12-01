// Probe Graph 3 (signoff-catalog-triage) across all three routing lanes:
//   1. cheaper_than_listed -> deterministic_only (0 tokens), P3, reprice
//   2. tenna 10x severe overcharge (works, 4 routes) -> fast_llm (GPT-6-Luna + Jev), P0
//   3. allium unpaid 404/403 Cloudflare/auth-ordering -> deep_llm (GPT-5.4 Mini + Jev + GPT-6-Luna), investigate_waf
import { loadGraphConfig, runCatalogTriageGraph, type CatalogTriageInput } from "../src/graph.js";

const graphId = process.argv[2] || process.env.SIGNOFF_TRIAGE_GRAPH_ID;
if (!graphId || !graphId.startsWith("gr_")) {
  console.error("Usage: npx tsx scripts/probe-graph3.ts <gr_triage_id>");
  process.exit(1);
}

const cfg = loadGraphConfig({ triageGraphId: graphId });

const cases: { name: string; input: CatalogTriageInput }[] = [
  {
    name: "1) cheaper_than_listed (expect deterministic_only, 0 tokens, P3, reprice)",
    input: {
      catalogId: "c11111111111111111111111",
      scope: "GET vaaya.example /api/quote",
      catalogState: "works",
      listedUsd: 0.01,
      preflightRunId: "7aab5113-74ac-4b2f-a0d8-44960f9483e0",
      preflightDecision: "ALLOW",
      reasonCodes: [],
      noteCodes: ["cheaper_than_listed"],
      liveHttp: 402,
      liveAmountUsd: 0.002,
      liveScheme: "exact",
      responseSnippet: "",
      hostAnomalyCount: 1,
    },
  },
  {
    name: "2) app.tenna.ai 10x overcharge on works listing (expect fast_llm, P0)",
    input: {
      catalogId: "t22222222222222222222222",
      scope: "POST app.tenna.ai /api/launch-digest",
      catalogState: "works",
      listedUsd: 0.01,
      preflightRunId: "7aab5113-74ac-4b2f-a0d8-44960f9483e0",
      preflightDecision: "REFUSE",
      reasonCodes: ["price_drift", "over_budget"],
      noteCodes: [],
      liveHttp: 402,
      liveAmountUsd: 0.1,
      liveScheme: "exact",
      responseSnippet: "",
      hostAnomalyCount: 4,
    },
  },
  {
    name: "3) agents.allium.so unpaid 404/Cloudflare WAF (expect deep_llm, investigate_waf)",
    input: {
      catalogId: "a33333333333333333333333",
      scope: "POST agents.allium.so /api/v1/explorer/query",
      catalogState: "works",
      listedUsd: 0.005,
      preflightRunId: "7aab5113-74ac-4b2f-a0d8-44960f9483e0",
      preflightDecision: "HOLD",
      reasonCodes: ["http_404"],
      noteCodes: [],
      liveHttp: 404,
      liveAmountUsd: null,
      liveScheme: null,
      responseSnippet: "HTTP 404 Not Found; cf-ray header observed; Python user-agent receives Cloudflare 403 Just a moment challenge.",
      hostAnomalyCount: 6,
    },
  },
];

for (const c of cases) {
  console.log(`\n=== ${c.name} ===`);
  const run = await runCatalogTriageGraph(c.input, cfg);
  console.log(`runId: ${run.runId} (${run.latencyMs} ms)  usage: ${JSON.stringify(run.usage)}`);
  console.log(JSON.stringify(run.output, null, 2));
}
