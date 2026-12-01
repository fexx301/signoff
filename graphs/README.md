# Signoff OpenServ Graph Sharding Specs

Signoff runs its three core payment-governance operations across **three isolated OpenServ Graph Sharding graphs** (**28 typed shards total**: 14 `$0` JavaScript `SCRIPT` nodes, 6 `jev-latest` `DECISION` nodes, and 8 model-tiered `AGENT` nodes).

## Graph inventory

| # | Graph name | OpenServ Graph ID | Signoff operation | Shards (`SCRIPT` / `DECISION` / `AGENT`) | Model tiering | Spec files |
|---|---|---|---|---|---|---|
| 1 | `signoff-preflight` | `gr_ae03aca35eb6704b` | `guard check`, `guard pay` (pre-pay), `guard report --triage` | 9 (`5` / `2` / `2`) | `$0` Scripts → `GPT-6-Luna` (`low`) + `jev-latest` → `GPT-5.4 Nano` (`medium`, escalated adversarial/high-stakes only) | [`preflight.prompt.md`](preflight.prompt.md), [`preflight.input.schema.json`](preflight.input.schema.json), [`preflight.output.schema.json`](preflight.output.schema.json) |
| 2 | `signoff-settlement-audit` | `gr_8e7e77b586e527c5` | `guard pay` (post-pay), `guard audit-receipt` | 8 (`4` / `2` / `2`) | `$0` Scripts → `GPT-6-Luna` (`low`) + `jev-latest` → `GPT-5.4 Nano` (`medium`, escalated race-drift / missing-fields / prompt-injection only) | [`settlement-audit.prompt.md`](settlement-audit.prompt.md), [`settlement-audit.input.schema.json`](settlement-audit.input.schema.json), [`settlement-audit.output.schema.json`](settlement-audit.output.schema.json) |
| 3 | `signoff-catalog-triage` | `gr_41b8d6a4cb10e039` | `guard report --triage` (catalog anomalies from Graph 1) | 11 (`5` / `2` / `4`) | `$0` Scripts (`auto_patch_script`) → `GPT-6-Luna` + `jev-latest` (`fast_alert`) → `GPT-5.4 Nano` (`medium`, ambiguous HTTP/WAF diagnosis) + `GPT-6-Luna` (summary writer) | [`catalog-triage.prompt.md`](catalog-triage.prompt.md), [`catalog-triage.input.schema.json`](catalog-triage.input.schema.json), [`catalog-triage.output.schema.json`](catalog-triage.output.schema.json) |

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
   - `GPT-5.4 Nano` (`$0.25/$1.60` per M, `16K maxOutput`, `reasoning: medium`) handles escalated adversarial/high-stakes intent audits, post-payment race-drift / prompt-injection audits, and ambiguous HTTP 403/404/5xx WAF-vs-dead diagnosis—pairing multi-step reasoning with an 8× smaller pre-run credit reservation than `128K maxOutput` models.

## Reproduce

Configure `.env.local` with `SERV_API_KEY` and the three `SIGNOFF_*_GRAPH_ID` values (see [`.env.example`](../.env.example)), then run:

```sh
# 1. Graph 1 live check — 2x price drift refused at 0 tokens ($0 LLM)
npm run -s guard -- check 15fe9b33456ee3843e045c0d --intent "Validate test@example.com"

# 2. Graph 1 live check — clean ALLOW (fast tier) and off-intent REFUSE (verbatim quote)
npm run -s guard -- check 064eadae0eb4a78c7864f5f3 --body '{"value":"ff","from":16,"to":10}' --intent "Convert the hex value ff to decimal"
npm run -s guard -- check 064eadae0eb4a78c7864f5f3 --body '{"value":"ff","from":16,"to":2}'  --intent "Convert the hex value ff to decimal"

# 3. Graph 1 -> Graph 2 chain on committed real Base mainnet receipt (0x210b1a2f...f2b7, no USDC spent)
npm run -s guard -- audit-receipt evidence/receipts/2026-11-04T07-42-38-330Z-064eadae0eb4a78c7864f5f3.json \
  --reply '{"input":"ff","from":16,"to":10,"decimal":255,"result":"255"}'

# 4. Graph 1 -> Graph 3 sharded catalog triage across committed Kite drift sample
npm run -s guard -- report --from-report evidence/drift-report-2026-11-04.json --triage --triage-limit 24
```
