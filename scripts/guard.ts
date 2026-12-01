// signoff guard CLI. Routes Kite Passport x402 checks, payments, receipt audits, and catalog drift sweeps
// through Signoff's three OpenServ Graph Sharding graphs (when configured) or the local fallback (--local):
//   tsx scripts/guard.ts check <catalogId> [--query JSON] [--body JSON] [--intent "..."] [--max-usd 0.02] [--slippage-bps 0] [--local]
//   tsx scripts/guard.ts pay   <catalogId> ... (PASSPORT_DIR = folder holding the Passport login/session; default: current folder)
//   tsx scripts/guard.ts audit-receipt <receipt.json> [--reply JSON] [--paid-usd N] [--http N]
//   tsx scripts/guard.ts report [--words a,b,c] [--triage] [--from-report file.json] [--limit N] [--triage-limit N]
// Exit: 0 allowed/paid, 2 refused, 3 held, 1 error.
import { parseArgs } from "node:util";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import {
  catalogIds,
  decide,
  loadListing,
  pay,
  probe,
  readPins,
  report,
  requestSubject,
  servFit,
  writePin,
  writeReceipt,
  type Decision,
  type Fit,
  type Input,
  type Listing,
  type Live,
  type Paid,
  type Policy,
  type ReportRow,
} from "../src/guard.js";
import {
  buildCatalogTriageInput,
  buildPreflightInput,
  buildSettlementAuditInput,
  loadGraphConfig,
  preflightToDecisionAndFit,
  runCatalogTriageGraph,
  runPreflightGraph,
  runSettlementAuditGraph,
  type CatalogTriageOutput,
  type GraphRun,
  type PreflightOutput,
  type SettlementAuditOutput,
} from "../src/graph.js";

// The same 39 search words used for the Nov 3/4 sample.
const DEFAULT_WORDS =
  "get,create,search,generate,list,check,image,text,video,audio,email,web,data,token,price,weather,research,translate,upload,place,phone,domain,crypto,wallet,social,chat,model,speech,vision,memes,trends,enrich,news,company,url,page,file,report,status";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    query: { type: "string" },
    body: { type: "string" },
    intent: { type: "string" },
    words: { type: "string" },
    "max-usd": { type: "string", default: "0.02" },
    "slippage-bps": { type: "string", default: "0" },
    state: { type: "string", default: ".signoff" },
    local: { type: "boolean", default: false },
    triage: { type: "boolean", default: false },
    "from-report": { type: "string" },
    limit: { type: "string" },
    "triage-limit": { type: "string", default: "25" },
    reply: { type: "string" },
    "paid-usd": { type: "string" },
    http: { type: "string" },
    "preflight-graph": { type: "string" },
    "settlement-graph": { type: "string" },
    "triage-graph": { type: "string" },
  },
});

const [cmd, target] = positionals;
const policy: Policy = {
  maxUsd: Number(values["max-usd"]),
  slippageBps: Number(values["slippage-bps"]),
};
const graphCfg = loadGraphConfig({
  preflightGraphId: values["preflight-graph"],
  settlementGraphId: values["settlement-graph"],
  triageGraphId: values["triage-graph"],
});
const useGraphs = !values.local && Boolean(graphCfg.apiKey && graphCfg.preflightGraphId);

function hostFromScope(scope?: string): string {
  return scope?.split(/\s+/)[1] ?? "unknown";
}

function isAnomalousRow(r: ReportRow): boolean {
  if (!r.decision) return false;
  const nonBudgetReasons = r.decision.reasons.filter((x) => x.code !== "over_budget");
  return (
    nonBudgetReasons.length > 0 ||
    r.decision.notes.some((n) => n.code === "cheaper_than_listed")
  );
}

function selectStratifiedAnomalies(anomalies: ReportRow[], limit: number): ReportRow[] {
  const buckets = new Map<string, ReportRow[]>();
  for (const r of anomalies) {
    const key =
      r.decision?.reasons.find((x) => x.code !== "over_budget")?.code ??
      r.decision?.notes.find((n) => n.code === "cheaper_than_listed")?.code ??
      "other";
    const list = buckets.get(key) ?? [];
    list.push(r);
    buckets.set(key, list);
  }
  const picked: ReportRow[] = [];
  const keys = [...buckets.keys()];
  let idx = 0;
  while (picked.length < limit) {
    let added = false;
    for (const k of keys) {
      const list = buckets.get(k)!;
      if (idx < list.length && picked.length < limit) {
        picked.push(list[idx]!);
        added = true;
      }
    }
    if (!added) break;
    idx++;
  }
  return picked;
}

// ---------------------------------------------------------------------------
// Command: report (with optional Graph 1 + Graph 3 live catalog triage)
// ---------------------------------------------------------------------------
if (cmd === "report") {
  const wantTriage = Boolean(values.triage || values["from-report"]);
  let rows: ReportRow[] = [];
  let words: string[] = [];

  if (values["from-report"]) {
    const src = JSON.parse(readFileSync(values["from-report"], "utf8"));
    rows = Array.isArray(src.rows) ? src.rows : [];
    words = Array.isArray(src.words) ? src.words : [];
  } else {
    words = (values.words ?? DEFAULT_WORDS)
      .split(",")
      .map((w) => w.trim())
      .filter(Boolean);
    const ids = await catalogIds(words);
    const limited = values.limit ? ids.slice(0, Number(values.limit)) : ids;
    rows = await report(limited, policy);
  }

  const tally = (pred: (r: ReportRow) => boolean) => rows.filter(pred).length;
  const works = rows.filter((r) => r.catalogState === "works" && r.decision);
  const code = (r: ReportRow, c: string) => !!r.decision?.reasons.some((x) => x.code === c);
  console.log(
    `${rows.length} endpoints${words.length ? ` from ${words.length} search words` : ""}; ${tally((r) => !!r.decision)} checked, ${tally((r) => !!r.error)} skipped`,
  );
  console.log(`marked "works" and checked: ${works.length}`);
  for (const c of ["price_drift", "retired", "wrong_asset", "variable_price", "unparsed_terms"]) {
    console.log(`  ${c}: ${works.filter((r) => code(r, c)).length}`);
  }
  console.log(`  cheaper_than_listed: ${works.filter((r) => r.decision!.notes.some((n) => n.code === "cheaper_than_listed")).length}`);
  console.log(
    `  unpaid non-402 (held, not proof of death): ${works.filter((r) => r.decision!.reasons.some((x) => x.code.startsWith("http_"))).length}`,
  );
  const worst = rows
    .filter((r) => code(r, "price_drift") && r.live?.offer && r.listedUsd)
    .sort((a, b) => b.live!.offer!.amountUsd / b.listedUsd! - a.live!.offer!.amountUsd / a.listedUsd!)
    .slice(0, 8);
  for (const r of worst) {
    console.log(
      `  ${(r.live!.offer!.amountUsd / r.listedUsd!).toFixed(1)}x  ${r.scope}  listed $${r.listedUsd} asks $${r.live!.offer!.amountUsd}  [${r.catalogState}]`,
    );
  }

  mkdirSync(values.state!, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");

  if (!wantTriage) {
    const path = `${values.state}/report-${stamp}.json`;
    writeFileSync(path, JSON.stringify({ at: new Date().toISOString(), words, policy, rows }, null, 1));
    console.log(`report: ${path}`);
    process.exit(0);
  }

  if (!graphCfg.apiKey || !graphCfg.preflightGraphId || !graphCfg.triageGraphId) {
    console.error("Graph triage requires SERV_API_KEY, SIGNOFF_PREFLIGHT_GRAPH_ID, and SIGNOFF_TRIAGE_GRAPH_ID.");
    process.exit(1);
  }

  // Host anomaly cluster counts across all anomalous rows.
  const anomalies = rows.filter(isAnomalousRow);
  const hostCounts = new Map<string, number>();
  for (const r of anomalies) {
    const h = hostFromScope(r.scope);
    hostCounts.set(h, (hostCounts.get(h) ?? 0) + 1);
  }

  // Pick a stratified sample across all real catalog anomaly classes (plus healthy ALLOWs) for Graph 1 -> Graph 3 triage.
  const triageLimit = Number(values["triage-limit"]);
  const selectedAnomalies = selectStratifiedAnomalies(anomalies, triageLimit);
  const sampleHealthy = rows.filter((r) => r.decision && !isAnomalousRow(r)).slice(0, Math.min(8, triageLimit));
  const batch = [...selectedAnomalies, ...sampleHealthy];

  console.log(
    `\nRunning Graph Sharding pipeline (${graphCfg.preflightGraphId} -> ${graphCfg.triageGraphId}) on ${batch.length} endpoints (${selectedAnomalies.length} anomalous, ${sampleHealthy.length} healthy)...`,
  );

  const triaged: Array<{
    catalogId: string;
    scope: string;
    preflight: { graphId: string; runId: string | null; decision: string; tierUsed: string; totalTokens: number; latencyMs: number };
    triage: { graphId: string; runId: string | null; output: CatalogTriageOutput; totalTokens: number; latencyMs: number } | null;
  }> = [];

  let totalPreflightTokens = 0;
  let totalTriageTokens = 0;

  for (const row of batch) {
    const parts = (row.scope ?? "GET unknown /").split(/\s+/);
    const method = parts[0] || "GET";
    const host = parts[1] || "unknown";
    const pathname = parts[2] || "/";
    const syntheticListing: Listing = {
      id: row.id,
      scope: row.scope ?? `${method} ${host} ${pathname}`,
      method,
      url: `https://${host}${pathname}`,
      priceUsd: row.listedUsd ?? null,
      state: row.catalogState ?? null,
      example: {},
      job: row.scope ?? row.id,
      inputs: "",
      promised: "",
    };
    const live: Live = row.live ?? { http: null, offer: null, otherOffers: 0, error: row.error };
    const preRun = await runPreflightGraph(
      buildPreflightInput(syntheticListing, {}, live, undefined, policy, undefined),
      graphCfg,
    );
    const preTokens = preRun.usage?.total_tokens ?? 0;
    totalPreflightTokens += preTokens;

    let triageEntry: (typeof triaged)[number]["triage"] = null;
    const preDecision: Decision = {
      decision: preRun.output.decision,
      reasons: preRun.output.reasons,
      notes: preRun.output.notes,
    };
    const nonBudgetReasons = preDecision.reasons.filter((x) => x.code !== "over_budget");
    const needsTriage =
      nonBudgetReasons.length > 0 || preDecision.notes.some((n) => n.code === "cheaper_than_listed");

    if (needsTriage) {
      const triageInput = buildCatalogTriageInput({
        catalogId: row.id,
        scope: syntheticListing.scope,
        catalogState: row.catalogState ?? null,
        listedUsd: row.listedUsd ?? null,
        preflightRunId: preRun.runId,
        decision: preDecision,
        live,
        hostAnomalyCount: hostCounts.get(host) ?? 1,
      });
      const triRun = await runCatalogTriageGraph(triageInput, graphCfg);
      const triTokens = triRun.usage?.total_tokens ?? 0;
      totalTriageTokens += triTokens;
      triageEntry = {
        graphId: triRun.graphId,
        runId: triRun.runId,
        output: triRun.output,
        totalTokens: triTokens,
        latencyMs: triRun.latencyMs,
      };
      console.log(
        `  [${triRun.output.priority}] ${triRun.output.recommendedCatalogState.padEnd(15)} ${syntheticListing.scope}  (${triRun.output.tierUsed}, ${triTokens} tok) — ${triRun.output.summary.slice(0, 110)}`,
      );
    } else {
      console.log(`  [OK] ALLOW            ${syntheticListing.scope}  (preflight ${preRun.output.tierUsed}, ${preTokens} tok)`);
    }

    triaged.push({
      catalogId: row.id,
      scope: syntheticListing.scope,
      preflight: {
        graphId: preRun.graphId,
        runId: preRun.runId,
        decision: preRun.output.decision,
        tierUsed: preRun.output.tierUsed,
        totalTokens: preTokens,
        latencyMs: preRun.latencyMs,
      },
      triage: triageEntry,
    });
  }

  const byTier = (items: string[]) =>
    items.reduce<Record<string, number>>((acc, t) => ((acc[t] = (acc[t] ?? 0) + 1), acc), {});
  const byPriority = (items: string[]) =>
    items.reduce<Record<string, number>>((acc, p) => ((acc[p] = (acc[p] ?? 0) + 1), acc), {});

  const triagedOnly = triaged.filter((x) => x.triage);
  console.log(`\nGraph Sharding triage summary:`);
  console.log(`  Graph 1 (${graphCfg.preflightGraphId}): ${triaged.length} runs, tiers=${JSON.stringify(byTier(triaged.map((x) => x.preflight.tierUsed)))}, totalTokens=${totalPreflightTokens}`);
  console.log(`  Graph 3 (${graphCfg.triageGraphId}): ${triagedOnly.length} runs, priorities=${JSON.stringify(byPriority(triagedOnly.map((x) => x.triage!.output.priority)))}, tiers=${JSON.stringify(byTier(triagedOnly.map((x) => x.triage!.output.tierUsed)))}, totalTokens=${totalTriageTokens}`);

  const triagePath = `${values.state}/triage-${stamp}.json`;
  writeFileSync(
    triagePath,
    JSON.stringify(
      {
        at: new Date().toISOString(),
        sourceReport: values["from-report"] ?? "live",
        graphs: { preflight: graphCfg.preflightGraphId, triage: graphCfg.triageGraphId },
        policy,
        totals: { preflightRuns: triaged.length, preflightTokens: totalPreflightTokens, triageRuns: triagedOnly.length, triageTokens: totalTriageTokens },
        triaged,
      },
      null,
      1,
    ),
  );
  console.log(`triage report: ${triagePath}`);
  process.exit(0);
}

// ---------------------------------------------------------------------------
// Command: audit-receipt (Graph 1 -> Graph 2 chain on an existing paid receipt)
// ---------------------------------------------------------------------------
if (cmd === "audit-receipt" && target) {
  if (!graphCfg.apiKey || !graphCfg.preflightGraphId || !graphCfg.settlementGraphId) {
    console.error("audit-receipt requires SERV_API_KEY, SIGNOFF_PREFLIGHT_GRAPH_ID, and SIGNOFF_SETTLEMENT_GRAPH_ID.");
    process.exit(1);
  }
  const rec = JSON.parse(readFileSync(target, "utf8"));
  const listing: Listing = rec.listing;
  const input: Input = rec.input ?? {};
  const live: Live = rec.checked;
  const intent: string | undefined = values.intent ?? rec.intent ?? undefined;

  const preRun = await runPreflightGraph(buildPreflightInput(listing, input, live, undefined, policy, intent), graphCfg);
  const { decision, fit } = preflightToDecisionAndFit(preRun.output);
  console.log(
    `GRAPH 1 PREFLIGHT (${preRun.graphId}, run ${preRun.runId}, ${preRun.output.tierUsed}, ${preRun.usage?.total_tokens ?? 0} tok): ${decision.decision}  ${listing.scope}`,
  );

  const replyValue = values.reply
    ? JSON.parse(values.reply)
    : rec.paid?.reply ?? (rec.replyFit?.evidence ? { result: "255", decimal: 255, evidenceHint: rec.replyFit.evidence } : {});
  const paid: Paid = {
    ok: Boolean(rec.paid?.ok ?? true),
    tx: rec.paid?.tx ?? null,
    amountUsd: values["paid-usd"] !== undefined ? Number(values["paid-usd"]) : (rec.paid?.amountUsd ?? live.offer?.amountUsd ?? null),
    http: values.http !== undefined ? Number(values.http) : (rec.paid?.http ?? 200),
    reply: replyValue,
    raw: "",
  };

  const setRun = await runSettlementAuditGraph(
    buildSettlementAuditInput({
      preflightRunId: preRun.runId,
      listing,
      checkedOffer: preRun.output.offer ?? live.offer,
      paid,
      userIntent: intent ?? null,
    }),
    graphCfg,
  );
  const so = setRun.output;
  console.log(
    `GRAPH 2 SETTLEMENT (${setRun.graphId}, run ${setRun.runId}, ${so.tierUsed}, ${setRun.usage?.total_tokens ?? 0} tok): delivery=${so.deliveryStatus}  pinAction=${so.pinAction}  paidDiffers=${so.paidDiffersFromChecked}`,
  );
  if (so.replyFit) console.log(`  reply check: ${so.replyFit.verdict} — ${so.replyFit.reason} (quote: "${so.replyFit.evidence}", grounded=${so.quoteGrounded})`);
  for (const n of so.auditNotes) console.log(`  - note: ${n}`);

  const replyFit: Fit | undefined = so.replyFit ? { ...so.replyFit, model: `graph:${so.tierUsed}` } : undefined;
  const outPath = writeReceipt(values.state!, {
    listing,
    input,
    live,
    decision,
    paid,
    intent,
    fit,
    replyFit,
    graphs: {
      preflight: {
        graphId: preRun.graphId,
        runId: preRun.runId,
        tierUsed: preRun.output.tierUsed,
        quoteGrounded: preRun.output.quoteGrounded,
        usage: preRun.usage,
        latencyMs: preRun.latencyMs,
      },
      settlement: {
        graphId: setRun.graphId,
        runId: setRun.runId,
        deliveryStatus: so.deliveryStatus,
        pinAction: so.pinAction,
        paidDiffersFromChecked: so.paidDiffersFromChecked,
        settlementDeltaUsd: so.settlementDeltaUsd,
        missingPromisedFields: so.missingPromisedFields,
        tierUsed: so.tierUsed,
        quoteGrounded: so.quoteGrounded,
        auditNotes: so.auditNotes,
        usage: setRun.usage,
        latencyMs: setRun.latencyMs,
      },
    },
  });
  console.log(`  chained receipt: ${outPath}`);
  process.exit(so.pinAction === "quarantine_payee" || so.pinAction === "do_not_pin" ? 2 : so.pinAction === "hold_pin" ? 3 : 0);
}

// ---------------------------------------------------------------------------
// Commands: check | pay
// ---------------------------------------------------------------------------
if (!["check", "pay"].includes(cmd ?? "") || !target) {
  console.error(
    "usage: guard.ts check|pay <catalogId> [--query JSON] [--body JSON] [--intent TEXT] [--max-usd N] [--slippage-bps N] [--local]",
  );
  console.error("       guard.ts audit-receipt <receipt.json> [--reply JSON] [--paid-usd N] [--http N]");
  console.error("       guard.ts report [--words a,b,c] [--triage] [--from-report file.json] [--limit N]");
  process.exit(1);
}

const listing = await loadListing(target);
const input: Input = {
  query: values.query ? JSON.parse(values.query) : listing.example.query,
  body: values.body ? JSON.parse(values.body) : listing.example.body,
};
const intent = values.intent;
const pin = readPins(values.state!)[listing.scope];

let live: Live;
let fit: Fit | undefined;
let decision: Decision;
let preflightRun: GraphRun<PreflightOutput> | undefined;

if (useGraphs) {
  live = await probe(listing, input);
  preflightRun = await runPreflightGraph(buildPreflightInput(listing, input, live, pin, policy, intent), graphCfg);
  const mapped = preflightToDecisionAndFit(preflightRun.output);
  decision = mapped.decision;
  fit = mapped.fit;
} else {
  const [probed, localFit] = await Promise.all([
    probe(listing, input),
    intent ? servFit(intent, "request", requestSubject(listing, input)) : undefined,
  ]);
  live = probed;
  fit = localFit;
  decision = decide(listing, live, pin, policy, fit);
}

console.log(
  `${decision.decision}  ${listing.scope}  (catalog: ${listing.state}, listed $${listing.priceUsd ?? "?"}; live ${live.http ?? "no response"}${live.offer ? `, asks $${live.offer.amountUsd} → ${live.offer.payTo}` : ""})`,
);
if (preflightRun) {
  console.log(
    `  graph: ${preflightRun.graphId}  run ${preflightRun.runId ?? "n/a"}  tier=${preflightRun.output.tierUsed}  tokens=${preflightRun.usage?.total_tokens ?? 0}  (${preflightRun.latencyMs} ms)`,
  );
}
for (const r of [...decision.reasons, ...decision.notes]) console.log(`  - ${r.code}: ${r.detail}`);

let paid: Paid | undefined;
let replyFit: Fit | undefined;
let settlementRun: GraphRun<SettlementAuditOutput> | undefined;

if (cmd === "pay" && decision.decision === "ALLOW") {
  // kpass resolves its login and current session from the folder it runs in.
  const dir = process.env.PASSPORT_DIR || process.cwd();
  paid = pay(listing, input, dir, `signoff-${listing.id}-${randomUUID()}`);
  console.log(
    paid.ok
      ? `  paid $${paid.amountUsd} on Base, tx ${paid.tx}, reply HTTP ${paid.http}`
      : `  payment failed: ${paid.raw.slice(0, 300)}`,
  );

  if (useGraphs && graphCfg.settlementGraphId) {
    settlementRun = await runSettlementAuditGraph(
      buildSettlementAuditInput({
        preflightRunId: preflightRun?.runId ?? null,
        listing,
        checkedOffer: preflightRun?.output.offer ?? live.offer,
        paid,
        userIntent: intent ?? null,
      }),
      graphCfg,
    );
    const so = settlementRun.output;
    if (so.replyFit) replyFit = { ...so.replyFit, model: `graph:${so.tierUsed}` };
    console.log(
      `  settlement graph: ${settlementRun.graphId}  run ${settlementRun.runId ?? "n/a"}  delivery=${so.deliveryStatus}  pinAction=${so.pinAction}  tier=${so.tierUsed}  tokens=${settlementRun.usage?.total_tokens ?? 0}`,
    );
    if (so.pinAction === "pin_payee" && paid.ok && live.offer) {
      writePin(values.state!, listing.scope, live.offer.payTo);
    }
  } else {
    if (paid.ok && live.offer) writePin(values.state!, listing.scope, live.offer.payTo);
    if (paid.ok && intent) {
      replyFit = await servFit(intent, "reply", JSON.stringify(paid.reply).slice(0, 12_000));
      console.log(`  reply check (SERV): ${replyFit.verdict} — ${replyFit.reason}`);
    }
  }
}

const graphsMeta =
  preflightRun || settlementRun
    ? {
        ...(preflightRun
          ? {
              preflight: {
                graphId: preflightRun.graphId,
                runId: preflightRun.runId,
                tierUsed: preflightRun.output.tierUsed,
                quoteGrounded: preflightRun.output.quoteGrounded,
                driftRatio: preflightRun.output.driftRatio,
                highStakes: preflightRun.output.highStakes,
                usage: preflightRun.usage,
                latencyMs: preflightRun.latencyMs,
              },
            }
          : {}),
        ...(settlementRun
          ? {
              settlement: {
                graphId: settlementRun.graphId,
                runId: settlementRun.runId,
                deliveryStatus: settlementRun.output.deliveryStatus,
                pinAction: settlementRun.output.pinAction,
                paidDiffersFromChecked: settlementRun.output.paidDiffersFromChecked,
                settlementDeltaUsd: settlementRun.output.settlementDeltaUsd,
                missingPromisedFields: settlementRun.output.missingPromisedFields,
                tierUsed: settlementRun.output.tierUsed,
                quoteGrounded: settlementRun.output.quoteGrounded,
                auditNotes: settlementRun.output.auditNotes,
                usage: settlementRun.usage,
                latencyMs: settlementRun.latencyMs,
              },
            }
          : {}),
      }
    : undefined;

console.log(`  receipt: ${writeReceipt(values.state!, { listing, input, live, decision, paid, intent, fit, replyFit, graphs: graphsMeta })}`);
process.exit(paid && !paid.ok ? 1 : { ALLOW: 0, REFUSE: 2, HOLD: 3 }[decision.decision]);
