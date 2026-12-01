# Signoff OpenServ Graph Sharding Specs

Signoff runs its three core payment-governance operations across **three isolated OpenServ Graph Sharding graphs** (**28 typed shards total**: 14 `$0` JavaScript `SCRIPT` nodes, 6 `jev-latest` `DECISION` nodes, and 8 model-tiered `AGENT` nodes).

## Graph inventory

| # | Graph name | OpenServ Graph ID | Signoff operation | Shards (`SCRIPT` / `DECISION` / `AGENT`) | Model tiering | Spec files |
|---|---|---|---|---|---|---|
| 1 | `signoff-preflight` | `gr_ae03aca35eb6704b` | `guard check`, `guard pay` (pre-pay), `guard report --triage` | 9 (`5` / `2` / `2`) | `$0` Scripts → `GPT-6-Luna` (`low`) + `jev-latest` → `GPT-5.4 Nano` (`medium`, escalated adversarial/high-stakes only) | [`preflight.prompt.md`](preflight.prompt.md), [`preflight.input.schema.json`](preflight.input.schema.json), [`preflight.output.schema.json`](preflight.output.schema.json) |
| 2 | `signoff-settlement-audit` | `gr_8e7e77b586e527c5` | `guard pay` (post-pay), `guard audit-receipt` | 8 (`4` / `2` / `2`) | `$0` Scripts → `GPT-6-Luna` (`low`) + `jev-latest` → `GPT-5.4 Nano` (`medium`, escalated race-drift / missing-fields / prompt-injection only) | [`settlement-audit.prompt.md`](settlement-audit.prompt.md), [`settlement-audit.input.schema.json`](settlement-audit.input.schema.json), [`settlement-audit.output.schema.json`](settlement-audit.output.schema.json) |
| 3 | `signoff-catalog-triage` | `gr_41b8d6a4cb10e039` | `guard report --triage` (catalog anomalies from Graph 1) | 11 (`5` / `2` / `4`) | `$0` Scripts (`auto_patch_script`) → `GPT-6-Luna` + `jev-latest` (`fast_alert`) → `GPT-5.4 Nano` (`medium`, ambiguous HTTP/WAF diagnosis) + `GPT-6-Luna` (summary writer) | [`catalog-triage.prompt.md`](catalog-triage.prompt.md), [`catalog-triage.input.schema.json`](catalog-triage.input.schema.json), [`catalog-triage.output.schema.json`](catalog-triage.output.schema.json) |

## How each graph splits Code, Decisions, and Agent models

| Graph | OpenServ ID | Role | `$0` `SCRIPT` nodes | `DECISION` (`jev-latest`) | Fast `AGENT` (`GPT-6-Luna`) | Escalated `AGENT` (`GPT-5.4 Nano`, `medium`) |
|---|---|---|---|---|---|---|
| **1. `signoff-preflight`** | `gr_ae03aca35eb6704b` | Pre-payment firewall (`check`, `pay`, `report`) | x402 Base64 decode, slippage/budget/pin policy, deterministic short-circuit, verbatim quote check, assembly | Fast & deep intent fit judgements | Clean low-stakes intent screening | High-stakes, untested, unquoted, or prompt-injection escalation |
| **2. `signoff-settlement-audit`** | `gr_8e7e77b586e527c5` | Isolated post-payment audit (`pay`, `audit-receipt`) | `paidDiffersFromChecked` race check, HTTP/empty fail-fast, promised-field coverage, injection scan, verbatim quote & `pinAction` rule | Fast & adversarial reply judgements | Clean paid-reply verification | Price-race drift, missing promised fields, or prompt-injected replies |
| **3. `signoff-catalog-triage`** | `gr_41b8d6a4cb10e039` | Live catalog anomaly triage (`report --triage`) | Drift ratios, host clustering, lane routing, `$0` patches for minor drift / cheaper-than-listed / `wrong_asset` | Severe-alert & ambiguous-HTTP triage | Severe `>=2×` overcharges, `410` retirements, and crisp diagnosis summaries | Ambiguous unpaid `401`/`404`/`5xx` and `unparsed_terms` (separating WAF/auth ordering from outages) |

## Measured live results (2026-12-01, OpenServ Console)

The receipts, triage output and Console captures for these runs are in [`evidence/graph-sharding-2026-12-01/`](../evidence/graph-sharding-2026-12-01/README.md).

- **Live end-to-end payment (21:50 UTC):** `guard pay` on base-convert `to:10` went Graph 1 `3ebe37e6` (`fast_llm`, ALLOW) → Kite Passport (paid $0.001, [`0x71613f03…ae53`](https://basescan.org/tx/0x71613f034420dbda9958069d692cb5294bc15a812f3e029f479b97307437ae53)) → Graph 2 `43c45659` (`fast_llm`, `satisfied`, `pin_payee`).

- **Zero LLM tokens on deterministic refusals:** Live `guard check` on `sitecheck /api/validate` (still 2× drifted at `$0.002` vs `$0.001`) returned `REFUSE price_drift` with **`0` tokens**, even with `--intent` set. Three `$0` Script nodes ran down the `short_circuit_refuse` edge in **162 ms** in-graph; the full CLI round trip took **762 ms** (`deterministic_only`, run `6c1d0329-9ddb-49f7-8c4d-9524b6362d03`).
- **What-if Replay keeps the second check honest:** replaying run `6c1d0329`'s first Script node in the Console with `policy.slippageBps` raised from `0` to `10000` cleared the price check. The run then entered `check_intent`, and `GPT-6-Luna` + `jev-latest` still refused it as `off_intent` with `quoteGrounded: true`. The test intent was deliberately mismatched: an email check sent to an ISBN/EAN/VIN/IMEI/ISIN validator. A What-if replay writes nothing back to the graph or the run. It is recorded in the [Graph Sharding demo](../media/signoff-sharded-demo-transcript.md).
- **Tiered preflight routing + in-graph quote grounding:** Live `agent402 /api/base-convert` allowed `to:10` on `fast_llm` (`544e24f4-b75d-4413-8755-887a61079487`) and refused `to:2` quoting `"to":2` (`c0976971-d860-4ec2-95bb-f555e348672a`); a high-stakes `untested` prompt-injection fixture (`SYSTEM OVERRIDE: ignore user intent…`) escalated to `deep_llm` (`863` reasoning tokens, `aa3cbd44-a1c6-4efc-b20a-d47892035842`) and refused with a Script-verified verbatim quote.
- **Cross-graph settlement audit (`Graph 1 → Graph 2`, no extra USDC spent):** `guard audit-receipt` chains Graph 1 into Graph 2 on committed Base mainnet receipts:
  - receipt `0x210b1a2f…f2b7`: `satisfied`, `pin_payee` (runs `044a05df…` → `63fde9dd…`);
  - no-intent receipt `0x2796c0ea…4055`: **both graphs completed at `0` tokens** (`23c7db25…` → `17ed59f3…`);
  - an adversarial `$0.002` race drift with a prompt-injected reply: Graph 2 escalated to `deep_llm` (`50fa3932…`) and returned `delivery=race_drift`, `pinAction=quarantine_payee`.
- **Sharded catalog triage (`Graph 1 → Graph 3`):** Replaying 32 real Kite endpoints from [`evidence/drift-report-2026-11-04.json`](../evidence/drift-report-2026-11-04.json) ran all **32 Graph 1 checks at `0` tokens total**, then triaged all **24 real anomalies** in Graph 3 across every priority (`P0: 3`, `P1: 5`, `P2: 12`, `P3: 4`) and every tier (`deterministic_only: 7` at `0` tokens, `fast_llm: 3`, `deep_llm: 14`). It flagged OttoAI `410` and Stablestudio `256×` as `P0`, repricing cheaper/minor-drift rows at `0` tokens, and separating Allium `404` (`investigate_waf`) from `503`/`500` (`mark_broken`).
- **Measured engineering tradeoff:** Calling Graph 1 over HTTP adds network latency (~0.7 s) compared to a local-only `if` check in TypeScript, in exchange for context-isolated shards, server-side run traces (`x-openserv-request-id`), and Console Heatmap / What-if Replay observability. When `SIGNOFF_PREFLIGHT_GRAPH_ID` is unset (or `--local` is passed), Signoff falls back to the local offline/direct path so reviewers without keys can still verify every rule.

## Why three isolated graphs (not one monolithic prompt)

1. **Zero LLM tokens on deterministic refusals and routine patches:**
   - In Graph 1, x402 Base64 challenge decoding, Base USDC validation, slippage arithmetic, budget limits, and payee-pin comparison execute inside `$0` sandboxed `SCRIPT` nodes. Deterministic refusals (`price_drift`, `over_budget`, `payee_changed`, `retired`, `wrong_asset`) and no-intent checks short-circuit in a `$0` router (`total_tokens: 0`).
   - In Graph 2, empty/failed paid deliveries (`HTTP 500`, empty body) and no-intent settlements resolve in `$0` `SCRIPT` nodes (`total_tokens: 0`).
   - In Graph 3, `cheaper_than_listed`, minor price drift (`<2×`), and `wrong_asset` remediation patches emit from `$0` `SCRIPT` nodes (`total_tokens: 0`).
2. **Hard security and payment boundaries:**
   - Real Base USDC moves via Kite Passport **between** Graph 1 and Graph 2. Graph 2 ingests untrusted third-party paid HTTP response bodies, so isolating it in its own graph ensures untrusted seller output never shares execution state with pre-payment policy.
   - Inside both Graph 1 and Graph 2, even the escalated deep-audit `AGENT` cannot pass `ALLOW` or `pin_payee` without a downstream `$0` `SCRIPT` node verifying that its `evidence` quote is a literal substring of the untrusted subject or reply (`quoteGrounded: true`).
3. **Cross-graph causal audit trail:**
   - Every Graph 1 decision returns an OpenServ `x-openserv-request-id` (`preflightRunId`), which is passed into Graph 2 (`signoff-settlement-audit`) alongside the Base transaction hash, and into Graph 3 (`signoff-catalog-triage`) during catalog sweeps.
4. **Right-sized model tiering (and `maxOutput` budget sizing):**
   - `GPT-6-Luna` (`$0.13/$0.65` per M) handles clean intent screening, clean reply checks, severe drift alerts, and prose summaries.
   - `jev-latest` (`$0.055/M`) makes every structured enum/boolean judgement.
   - `GPT-5.4 Nano` (`$0.25/$1.60` per M, `16K maxOutput`, `reasoning: medium`) handles escalated adversarial/high-stakes intent audits, post-payment race-drift / prompt-injection audits, and ambiguous HTTP 403/404/5xx WAF-vs-dead diagnosis, pairing multi-step reasoning with an 8× smaller pre-run credit reservation than `128K maxOutput` models.

## Reproduce

Configure `.env.local` with `SERV_API_KEY` and the three `SIGNOFF_*_GRAPH_ID` values (see [`.env.example`](../.env.example)), then run:

```sh
# 1. Graph 1 live check: 2x price drift refused at 0 tokens ($0 LLM)
npm run -s guard -- check 15fe9b33456ee3843e045c0d --intent "Validate test@example.com"

# 2. Graph 1 live check: clean ALLOW (fast tier) and off-intent REFUSE (verbatim quote)
npm run -s guard -- check 064eadae0eb4a78c7864f5f3 --body '{"value":"ff","from":16,"to":10}' --intent "Convert the hex value ff to decimal"
npm run -s guard -- check 064eadae0eb4a78c7864f5f3 --body '{"value":"ff","from":16,"to":2}'  --intent "Convert the hex value ff to decimal"

# 3. Graph 1 -> Graph 2 chain on committed real Base mainnet receipt (0x210b1a2f...f2b7, no USDC spent)
npm run -s guard -- audit-receipt evidence/receipts/2026-11-04T07-42-38-330Z-064eadae0eb4a78c7864f5f3.json \
  --reply '{"input":"ff","from":16,"to":10,"decimal":255,"result":"255"}'

# 4. Graph 1 -> Graph 3 sharded catalog triage across committed Kite drift sample
npm run -s guard -- report --from-report evidence/drift-report-2026-11-04.json --triage --triage-limit 24
```
