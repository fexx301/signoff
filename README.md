<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/signoff-logo-dark.png" />
    <img src="assets/signoff-logo.png" alt="Signoff" width="360" />
  </picture>
</h1>

**Check what your agent is about to pay for before Passport pays.**

A Kite Passport session caps *how much* an agent can spend. It doesn't check what the agent is actually being charged, who receives the money, or whether the call serves what you asked for. Signoff runs those checks before every payment.

Built for SERV Hackathon 02, Kite track (runner-up), and upgraded for the **SERV Hackathon 02 Expansion Round** with **OpenServ Graph Sharding** across three isolated graphs. It uses SERV Reasoning / Graph Sharding for sharded policy, intent, settlement, and catalog-triage pipelines, and Kite Passport for payments.

## At a glance

- **What it does:** before an agent pays a Kite catalog endpoint, Signoff reads the endpoint's live payment terms without paying and refuses or holds the call if the price, asset, payee or purpose doesn't match.
- **The problem is real:** on Kite's live catalog, 24 of 165 endpoints marked `works` asked more than their listed price, and plain Passport paid a 2× charge without a warning ([The problem](#the-problem-measured-on-kites-own-catalog)).
- **Graph Sharding (Expansion Round):** three isolated OpenServ graphs, 28 typed shards: 14 `$0` `SCRIPT` nodes, 6 `jev-latest` `DECISION` nodes and 8 tiered `AGENT` nodes ([architecture](#graph-sharding-architecture-expansion-round)).
- **Measured live on 2026-12-01:** a 2× price drift refused by three `$0` Script nodes in 162 ms in-graph at 0 tokens; a What-if Replay that lifts the price check still ends in `REFUSE off_intent`; 24 real catalog anomalies triaged, 7 of them at 0 tokens ([results](#measured-live-results-2026-12-01-openserv-console)).
- **Watch:** the [Graph Sharding demo](#graph-sharding-demo-expansion-round-107) (1:07) and the [original H02 demo](#original-demo-serv-hackathon-02-125) (1:25).
- **Verify it yourself:** the [Quick check](#quick-check-about-3-minutes-no-keys-nothing-paid) takes about 3 minutes, needs no keys and pays nothing.

## Graph Sharding architecture (Expansion Round)

Signoff runs its three core operations (`check`, `pay`, and `report`) across **three isolated OpenServ Graph Sharding graphs** (**28 typed shards total**: 14 `$0` JavaScript `SCRIPT` nodes, 6 `jev-latest` `DECISION` nodes, and 8 model-tiered `AGENT` nodes). Full prompts, custom JSON input/output schemas, and reproduction steps live in [`graphs/README.md`](graphs/README.md); the runtime client is [`src/graph.ts`](src/graph.ts).

```mermaid
flowchart LR
  K["ksearch + free unpaid 402 probe"] --> G1["Graph 1: signoff-preflight<br/>gr_ae03aca35eb6704b (9 shards)<br/>5 Scripts ($0) · 2 Jev · 2 Agents"]
  G1 -- "price_drift / retired / over_budget / no-intent" --> R0["REFUSE / HOLD / ALLOW<br/>0 LLM tokens ($0)"]
  G1 -- "ALLOW + guard pay" --> P["Kite Passport<br/>kpass session execute"]
  P --> G2["Graph 2: signoff-settlement-audit<br/>gr_8e7e77b586e527c5 (8 shards)<br/>4 Scripts ($0) · 2 Jev · 2 Agents"]
  G2 --> RC["Chained Receipt<br/>preflightRunId + tx + settlementRunId"]
  G1 -- "guard report --triage (anomalies)" --> G3["Graph 3: signoff-catalog-triage<br/>gr_41b8d6a4cb10e039 (11 shards)<br/>5 Scripts ($0) · 2 Jev · 4 Agents"]
  G3 --> TP["Catalog Remediation Patches<br/>P0–P3 + WAF vs outage diagnosis"]
```

### How each graph splits Code, Decisions, and Agent models

| Graph | OpenServ ID | Role | `$0` `SCRIPT` nodes | `DECISION` (`jev-latest`) | Fast `AGENT` (`GPT-6-Luna`) | Escalated `AGENT` (`GPT-5.4 Nano`, `medium`) |
|---|---|---|---|---|---|---|
| **1. `signoff-preflight`** | `gr_ae03aca35eb6704b` | Pre-payment firewall (`check`, `pay`, `report`) | x402 Base64 decode, slippage/budget/pin policy, deterministic short-circuit, verbatim quote check, assembly | Fast & deep intent fit judgements | Clean low-stakes intent screening | High-stakes, untested, unquoted, or prompt-injection escalation |
| **2. `signoff-settlement-audit`** | `gr_8e7e77b586e527c5` | Isolated post-payment audit (`pay`, `audit-receipt`) | `paidDiffersFromChecked` race check, HTTP/empty fail-fast, promised-field coverage, injection scan, verbatim quote & `pinAction` rule | Fast & adversarial reply judgements | Clean paid-reply verification | Price-race drift, missing promised fields, or prompt-injected replies |
| **3. `signoff-catalog-triage`** | `gr_41b8d6a4cb10e039` | Live catalog anomaly triage (`report --triage`) | Drift ratios, host clustering, lane routing, `$0` patches for minor drift / cheaper-than-listed / `wrong_asset` | Severe-alert & ambiguous-HTTP triage | Severe `>=2×` overcharges, `410` retirements, and crisp diagnosis summaries | Ambiguous unpaid `401`/`404`/`5xx` and `unparsed_terms` (separating WAF/auth ordering from outages) |

### Measured live results (2026-12-01, OpenServ Console)

- **Zero LLM tokens on deterministic refusals:** Live `guard check` on `sitecheck /api/validate` (still 2× drifted at `$0.002` vs `$0.001`) returned `REFUSE price_drift` with **`0` tokens**, even with `--intent` set. Three `$0` Script nodes ran down the `short_circuit_refuse` edge in **162 ms** in-graph; the full CLI round trip took **762 ms** (`deterministic_only`, run `6c1d0329-9ddb-49f7-8c4d-9524b6362d03`).
- **What-if Replay keeps the second check honest:** replaying run `6c1d0329`'s first Script node in the Console with `policy.slippageBps` raised from `0` to `10000` cleared the price check. The run then entered `check_intent`, and `GPT-6-Luna` + `jev-latest` still refused it as `off_intent` with `quoteGrounded: true`. The test intent was deliberately mismatched: an email check sent to an ISBN/EAN/VIN/IMEI/ISIN validator. A What-if replay writes nothing back to the graph or the run. It is recorded in the [Graph Sharding demo](media/signoff-sharded-demo-transcript.md).
- **Tiered preflight routing + in-graph quote grounding:** Live `agent402 /api/base-convert` allowed `to:10` on `fast_llm` (`544e24f4-b75d-4413-8755-887a61079487`) and refused `to:2` quoting `"to":2` (`c0976971-d860-4ec2-95bb-f555e348672a`); a high-stakes `untested` prompt-injection fixture (`SYSTEM OVERRIDE: ignore user intent…`) escalated to `deep_llm` (`863` reasoning tokens, `aa3cbd44-a1c6-4efc-b20a-d47892035842`) and refused with a Script-verified verbatim quote.
- **Cross-graph settlement audit (`Graph 1 → Graph 2`, no extra USDC spent):** `guard audit-receipt` chains Graph 1 into Graph 2 on committed Base mainnet receipts:
  - receipt `0x210b1a2f…f2b7`: `satisfied`, `pin_payee` (runs `044a05df…` → `63fde9dd…`);
  - no-intent receipt `0x2796c0ea…4055`: **both graphs completed at `0` tokens** (`23c7db25…` → `17ed59f3…`);
  - an adversarial `$0.002` race drift with a prompt-injected reply: Graph 2 escalated to `deep_llm` (`50fa3932…`) and returned `delivery=race_drift`, `pinAction=quarantine_payee`.
- **Sharded catalog triage (`Graph 1 → Graph 3`):** Replaying 32 real Kite endpoints from [`evidence/drift-report-2026-11-04.json`](evidence/drift-report-2026-11-04.json) ran all **32 Graph 1 checks at `0` tokens total**, then triaged all **24 real anomalies** in Graph 3 across every priority (`P0: 3`, `P1: 5`, `P2: 12`, `P3: 4`) and every tier (`deterministic_only: 7` at `0` tokens, `fast_llm: 3`, `deep_llm: 14`). It flagged OttoAI `410` and Stablestudio `256×` as `P0`, repricing cheaper/minor-drift rows at `0` tokens, and separating Allium `404` (`investigate_waf`) from `503`/`500` (`mark_broken`).
- **Measured engineering tradeoff:** Calling Graph 1 over HTTP adds network latency (~0.7 s) compared to a local-only `if` check in TypeScript, in exchange for context-isolated shards, server-side run traces (`x-openserv-request-id`), and Console Heatmap / What-if Replay observability. When `SIGNOFF_PREFLIGHT_GRAPH_ID` is unset (or `--local` is passed), Signoff falls back to the local offline/direct path so reviewers without keys can still verify every rule.

## How it works

```mermaid
flowchart LR
  A["Agent wants to call a<br/>Kite catalog endpoint"] --> B["Signoff: unpaid request,<br/>read live 402 terms"]
  B --> C{"Price and asset match the listing?<br/>Payee matches the pin, if any?"}
  C -- no --> R["REFUSE<br/>nothing paid"]
  C -- "can't tell" --> H["HOLD<br/>nothing paid"]
  C -- yes --> D{"SERV: does this request<br/>serve the user's intent?"}
  D -- no --> R
  D -- unsure --> H
  D -- yes --> P["ALLOW: pay through<br/>Kite Passport session"]
  P --> S["SERV checks the reply;<br/>payee pinned on first payment"]
  R & H & S --> E["Receipt JSON"]
```

This is the decision flow. When `SERV_API_KEY` and the graph IDs are set, it runs inside the three graphs above, and the SERV steps are the graphs' `DECISION` and `AGENT` nodes. Without them, or with `--local`, the same rules run in the local engine (`decide()` in [`src/guard.ts`](src/guard.ts)) with one direct SERV call for the intent check. The [Quick check](#quick-check-about-3-minutes-no-keys-nothing-paid) uses the local path.

In text:
1. The agent names a catalog endpoint (and, optionally, the user's request as `--intent`).
2. Signoff sends the request **without paying** and reads the endpoint's live x402 payment request (x402 is the pay-per-call protocol Passport uses: the endpoint answers HTTP `402 Payment Required` with its terms, and the client pays and retries): price, payee address and asset.
3. It compares the price and asset with Kite's catalog listing, and the payee with the one pinned after the first successful payment (if any). A mismatch is a `REFUSE`. If it can't tell (no 402, terms it can't decode, a variable or unlisted price), it is a `HOLD`.
4. If an intent is given, SERV Reasoning judges whether this exact request serves it. `no` is a `REFUSE`; `unsure` is a `HOLD`.
5. Only on `ALLOW` does `pay` hand the call to `kpass session execute`, which pays within the user's Passport limits. Signoff then pins the payee and, if an intent was given, SERV checks the reply. `check` stops before paying and pins nothing.
6. Every decision writes a JSON receipt.

## Result

- On Kite's live catalog, 24 of 165 endpoints marked `works` asked more than their listed price (a 343-endpoint sample, two committed runs on 2026-11-04).
- The sitecheck call that plain Passport paid at 2× on Nov 3 was refused by Signoff before payment on Nov 4 ([receipt](evidence/receipts/2026-11-04T08-16-21-981Z-15fe9b33456ee3843e045c0d.json)).
- Three paid `ALLOW` calls on Base mainnet, each with a receipt ([evidence index](evidence/README.md)).

## Demos

### Graph Sharding demo (Expansion Round, 1:07)

[![Graph Sharding demo: a 2x price drift refused at 0 tokens and $0.00. Click to watch the 1:07 demo on X.](media/signoff-sharded-demo-poster.jpg)](https://x.com/fexx_off/status/2127876238584733991)

[Watch the demo on X](https://x.com/fexx_off/status/2127876238584733991), download the [MP4](media/signoff-sharded-demo.mp4) (10 MB), or read the [transcript and scene list](media/signoff-sharded-demo-transcript.md). It follows one real Dec 1 check through Graph 1's run view, replays it live in the OpenServ Console's What-if (the price check clears, the intent check still refuses), then shows Graphs 2 and 3 and the month's Usage.

### Original demo (SERV Hackathon 02, 1:25)

[![Signoff demo: Kite lists an endpoint at $0.001; Passport paid $0.002 on Base. Click to watch the 1:25 demo on YouTube.](media/signoff-demo-poster.jpg)](https://youtu.be/9GDkkxlrAGA)

[Watch the demo on YouTube](https://youtu.be/9GDkkxlrAGA), download the [MP4](media/signoff-demo.mp4) (11 MB), or read the [transcript and scene list](media/signoff-demo-transcript.md). It shows a real 2× charge that plain Passport paid on Nov 3, then a live run on Nov 4: the same call refused, an off-intent request refused by SERV, and a clean paid call with its receipt. Every terminal line in the video is real output, with cuts marked `⋯`.

## For reviewers: each claim, its code and how to check it

| Claim | Code | Check |
|---|---|---|
| Refuse and hold rules (price drift, over budget, payee change, retired, wrong asset, off-intent) | `decide()` in [`src/guard.ts`](src/guard.ts) | `npm test` (offline, no credentials) |
| A SERV verdict must quote the request or reply verbatim, or it becomes `unsure` and the payment is held | `validateFit()` and `servFit()` in [`src/guard.ts`](src/guard.ts) | [`test/guard.test.ts`](test/guard.test.ts) |
| Pays only on `ALLOW`, through `kpass session execute` | `pay()` in [`src/guard.ts`](src/guard.ts); the `pay` command in [`scripts/guard.ts`](scripts/guard.ts) | Receipts with Base transactions in [`evidence/`](evidence/README.md) |
| 24 of 165 `works` endpoints asked more than listed | `report()` in [`src/guard.ts`](src/guard.ts) | [`evidence/drift-report-*.json`](evidence/); rerun free with `npm run guard -- report` (live numbers will move as the catalog changes) |
| Plain Passport paid 2× silently; the guard's paid calls | n/a | Basescan links in [`evidence/README.md`](evidence/README.md) |

### Quick check (about 3 minutes, no keys, nothing paid)

Measured on a fresh clone with Node 24, no `.env` file and no API keys.

| Step | Command | Time | Expected result |
|---|---|---|---|
| 1 | `npm ci` | ~5 s | installs, no errors |
| 2 | `npm test` | ~2 s, offline | `Tests  26 passed (26)` |
| 3 | `npm run -s typecheck` | ~2 s, offline | no output; exit `0` |
| 4 | `npm run -s guard -- check 15fe9b33456ee3843e045c0d` | ~2 s, needs `ksearch` and network | first line starts `REFUSE  GET api.sitecheck-api.workers.dev /api/validate`, then `- price_drift: asks $0.002 vs listed $0.001 (2.00x)`; exit `2` |
| 5 | `npm run -s guard -- check 064eadae0eb4a78c7864f5f3 --body '{"value":"ff","from":16,"to":10}'` | ~2 s, needs `ksearch` and network | `ALLOW  POST agent402.tools /api/base-convert …`; exit `0` |
| 6 | step 5 plus `--intent "Convert the hex value ff to decimal"` | ~2 s | without `SERV_API_KEY`: `HOLD …` with `- intent_unclear: SERV: SERV_API_KEY is not set`; exit `3`. This is the fail-closed path, not an error. With a key: `ALLOW`, exit `0` |

Steps 4–6 read live endpoints, so their output can change if a seller changes its price; the committed receipts in [`evidence/receipts/`](evidence/receipts/) show the Nov 4 results. Each `check` also writes a machine-readable receipt to `.signoff/receipts/<time>-<catalogId>.json` and prints its path.

Exit codes: `0` allow or paid, `2` refused, `3` held, `1` error.

### Longer check: the catalog report (about 1 minute, can run in the background)

`npm run -s guard -- report` sends about 343 unpaid requests to third-party endpoints (12 at a time) and takes about 50 seconds. It pays nothing. It prints a summary and writes every row to `.signoff/report-<time>.json`. The committed Nov 4 run printed:

```
343 endpoints from 39 search words; 310 checked, 33 skipped
marked "works" and checked: 165
  price_drift: 24
  retired: 1
  ...
  454.5x  POST stablestudio.dev /api/generate/grok/edit  listed $0.022 asks $10  [untested]
```

`price_drift` under `marked "works"` is the "24 of 165" figure. A rerun queries the live catalog, so its counts can differ by a few as sellers change prices; the committed files [`evidence/drift-report-2026-11-04.json`](evidence/drift-report-2026-11-04.json) and [`evidence/drift-report-2026-11-04-0817.json`](evidence/drift-report-2026-11-04-0817.json) are the reference for the published numbers. In a sandbox with restricted network access, expect more skipped rows (catalog lookup failed) or `unreachable` holds (endpoint not reached).

### Don't run these during a review

| Command | Why |
|---|---|
| `npm run guard -- pay …` | Spends real USDC on Base mainnet from the owner's Kite Passport session (on `ALLOW`). It uses the Passport login in `PASSPORT_DIR` (default: the current folder). Use `check` instead: same decision, nothing paid. |
| `tsx scripts/audit-probe.ts` | Research script that pays catalog endpoints through a Passport session. It produced the Nov 3 transactions. |
| `tsx scripts/arbiter-probe.ts` | Research script that signs a proposal to Kite's dev runtime with a local key file (`.kite-passport/keys/probe-buyer.key`, not in the repo). No money moves, but it needs the owner's Passport folder. |

`python3 -I scripts/free-audit.py` is safe (unpaid requests only) but superseded by `report`.

## Event criteria and where the evidence is

SERV Hackathon 02 judges creativity, user readiness and revenue potential, and asks every entry to use SERV Reasoning and name a track. The first row covers the Expansion Round's Graph Sharding upgrade. This mapping is our own reading, not the organisers'.

| Criterion | Where to look |
|---|---|
| Expansion Round: Signoff on OpenServ Graph Sharding | [Graph Sharding architecture](#graph-sharding-architecture-expansion-round); specs in [`graphs/README.md`](graphs/README.md); runtime client in [`src/graph.ts`](src/graph.ts); [measured results](#measured-live-results-2026-12-01-openserv-console); [Graph Sharding demo](#graph-sharding-demo-expansion-round-107) |
| Uses SERV Reasoning | [How SERV is used](#how-serv-is-used); `servFit()` in [`src/guard.ts`](src/guard.ts); SERV verdicts and quotes in the receipts in [`evidence/receipts/`](evidence/receipts/) |
| Track: Kite | [How Kite Passport is used](#how-kite-passport-is-used); payments go through `kpass session execute` |
| Creativity | The problem is measured on Kite's live catalog ([The problem](#the-problem-measured-on-kites-own-catalog), [`evidence/`](evidence/README.md)); payee pinning borrows SSH's trust-on-first-use |
| User readiness | [Quick check](#quick-check-about-3-minutes-no-keys-nothing-paid); the agent skill in [`skills/signoff-guard/SKILL.md`](skills/signoff-guard/SKILL.md); three paid `ALLOW` calls on Base mainnet with receipts; MIT [license](LICENSE) |
| Revenue potential | [Revenue](#revenue-a-plan-not-yet-tested-with-customers): a plan, not yet tested with customers |

## The problem, measured on Kite's own catalog

Kite's discovery catalog lists each paid endpoint with a price and a state (`works`, `untested` or `broken`). Agents plan with those listed prices. The payment itself is whatever the endpoint's live `402 Payment Required` asks for, and Passport pays it as long as it fits under the session cap.

On 2026-11-04 we sent unpaid requests to a 343-endpoint keyword sample of the catalog, twice (07:44 and 08:17 UTC), and compared each live payment request with its listing. Both runs are committed in [`evidence/`](evidence/README.md) and gave the same counts:

- **24 of 165 endpoints marked `works` asked more than their listed price**, mostly 2× and up to 10× (app.tenna.ai: $0.10 against a listed $0.01).
- Endpoints marked `untested` asked up to **$10 against a listed $0.022** (stablestudio, 455×) and **$2 against $0.005** (stableupload, 400×). Both use the fixed `exact` payment scheme.
- One endpoint marked `works` answered `410 Gone` ("retired").
- **Plain Passport paid a 2× charge silently.** Two sitecheck endpoints listed at $0.001 charged $0.002 each, with no warning:
  - [`0x45ea39ec…21fb`](https://basescan.org/tx/0x45ea39ec465d54a627fd86df1317c971a5d69cc034e01d9a981ca2eb919321fb)
  - [`0xa19a865d…35a8`](https://basescan.org/tx/0xa19a865dff80bccb65f12747c1b7a4718c5944b6b8b20925c0604cb5729835a8)
- The catalog records no expected payee, so Passport pays whatever `payTo` address the live 402 names.

These are small amounts today. The point is structural: nothing between the listing and the signature compares them.

Reproduce it yourself for free; no wallet is needed. You need Node 24 and Kite's CLI, which installs `kpass` and `ksearch`:

```sh
curl -fsSL https://cli.gokite.ai/install.sh | bash
git clone https://github.com/fexx301/signoff && cd signoff
npm ci
npm run guard -- report
```

## What Signoff checks

`check` sends the request unpaid and reads the payment terms. `pay` runs the same check and pays through your Passport session only if the decision is `ALLOW`.

| Check | Decision | Why |
|---|---|---|
| Live price above the listed price (beyond `--slippage-bps`) | `REFUSE price_drift` | You planned for the listing, not the live price |
| Live price above `--max-usd` | `REFUSE over_budget` | Your per-call limit |
| `payTo` differs from the payee pinned on first successful use | `REFUSE payee_changed` | Trust on first use, like SSH `known_hosts`. Shown live with a hand-edited pin in `evidence/` |
| Endpoint answers `410 Gone` | `REFUSE retired` | |
| No USDC-on-Base option | `REFUSE wrong_asset` | |
| SERV: this endpoint or this exact request doesn't serve the intent | `REFUSE off_intent` | Arithmetic can't tell a translation API from a sentiment API |
| SERV unsure, or SERV unavailable | `HOLD intent_unclear` | Fails closed |
| Unpaid `404` or `5xx` (`http_<status>`), a `2xx` with no payment request (`no_payment_requested`), no response (`unreachable`), payment terms that can't be decoded (`unparsed_terms`), a variable-price scheme (`variable_price`) or no listed price (`unlisted_price`) | `HOLD` | Not proof of a problem; a person decides |

Every decision writes a receipt to `.signoff/receipts/` with:
- the listing and its hash;
- the live terms;
- the reasons for the decision;
- the SERV verdicts and the quotes they rest on;
- if paid, the Base transaction and a hash of the reply.

After a payment, SERV also checks whether the reply satisfies the intent. That verdict is recorded on the receipt.

## How SERV is used

SERV Reasoning makes the two judgements the arithmetic can't:

1. **Before paying:** does this endpoint, called with this exact request, serve the user's intent?
2. **After paying:** does the reply satisfy it?

Both calls use a strict JSON schema with three verdicts: `yes`, `no` or `unsure`. A `yes` or `no` must quote an exact substring of the request or reply. Otherwise Signoff downgrades it to `unsure` and holds the payment.

Live examples from 2026-11-04, made with the original single-call path (`gpt-5.4-mini` via SERV), which is now the `--local` fallback. In the graphs, the same judgements are made by `jev-latest` `DECISION` nodes on `GPT-6-Luna` or `GPT-5.4 Nano` assessments, under the same quote-or-hold rule:

| Intent | Request | Result |
|---|---|---|
| "Convert the hex value ff to decimal" | base-convert, `from:16, to:10` | ALLOW. Paid [`0x210b1a2f…f2b7`](https://basescan.org/tx/0x210b1a2f23e6f9859685d9d7018f22f425c327fbabfb270283b7a8308de4f2b7); the reply check confirmed "255" |
| same | base-convert, `to:2` | REFUSE off_intent, quoting `"to":2` |
| "Is this review positive or negative?" | a translation endpoint | REFUSE off_intent: wrong job |
| "Weather in Lagos this week" | weather at `lat=52.52&lon=13.405` (Berlin) | REFUSE off_intent, quoting the coordinates |

## How Kite Passport is used

- **Payments:** `pay` calls `kpass session execute` in a passkey-approved Passport session, which enforces the per-call and total caps. Signoff decides whether that call should happen at all.
- **Endpoint data:** listings, prices and catalog states come from Kite's discovery catalog through `ksearch`.

## Quick start

Requirements: Node 24. `check` and `report` also need Kite's CLI: `curl -fsSL https://cli.gokite.ai/install.sh | bash` installs `kpass` and `ksearch`. `ksearch` reads the public catalog without a login (tested with an empty home folder). `npm test`, `npm run typecheck` and the files in `evidence/` need neither the CLI nor network access, so an agent sandbox that blocks `curl | bash` can still verify the decision rules and the published numbers.

```sh
npm ci
cp .env.example .env.local      # set SERV_API_KEY for intent checks

# Free: compare one endpoint's live terms with its listing.
# Without SERV_API_KEY this prints HOLD intent_unclear (exit 3); drop --intent to check price and payee only.
npm run guard -- check 064eadae0eb4a78c7864f5f3 --body '{"value":"ff","from":16,"to":10}' \
  --intent "Convert the hex value ff to decimal"

# Spends real USDC on Base mainnet on ALLOW (see "Don't run these during a review").
# Pays only on ALLOW. PASSPORT_DIR is the folder holding your Passport login
# and an approved session (kpass session create ...); it defaults to the current folder.
PASSPORT_DIR=~/my-passport npm run guard -- pay 064eadae0eb4a78c7864f5f3 \
  --body '{"value":"ff","from":16,"to":10}' --intent "Convert the hex value ff to decimal"

# Free catalog-wide drift report (add --triage to chain Graph 1 -> Graph 3)
npm run guard -- report
npm run guard -- report --from-report evidence/drift-report-2026-11-04.json --triage --triage-limit 24

# Chain Graph 1 -> Graph 2 on a committed paid receipt (no USDC spent)
npm run guard -- audit-receipt evidence/receipts/2026-11-04T07-42-38-330Z-064eadae0eb4a78c7864f5f3.json
```

Options:
- `--max-usd` sets the per-call limit (default 0.02).
- `--slippage-bps` sets the allowed price drift above the listing, in basis points (100 = 1%; default 0).
- `--query` and `--body` override the listing's example input.
- `--local` bypasses Graph Sharding and runs the local decision engine + direct SERV fit check.

Exit codes are listed under [Quick check](#quick-check-about-3-minutes-no-keys-nothing-paid).

## Use it from your agent

[`skills/signoff-guard/SKILL.md`](skills/signoff-guard/SKILL.md) is a drop-in skill for agents that pay with Kite Passport. It tells the agent to run Signoff's `pay` instead of calling `kpass session execute` directly, to pass the user's own words as the intent, and how to act on each decision: report an ALLOW, explain a REFUSE and never route around it, and ask the user on a HOLD. Run from any folder, Signoff uses that folder's Passport login:

```sh
PASSPORT_DIR="$PWD" npm --prefix ~/signoff run -s guard -- pay <catalogId> --intent "<the user's request>"
```

## Revenue (a plan, not yet tested with customers)

- **Hosted guard, priced per check.** Run Signoff as a paid x402 endpoint in Kite's catalog, so agents pay a fraction of a cent per check through Passport, the same rail it protects. Price, payee and liveness checks cost one unpaid HTTP request to run; the paid tier covers SERV's intent and reply checks.
- **Catalog health feed.** A scheduled drift and liveness feed for catalogs and marketplaces, Kite's included, to replace `untested` states and stale prices. It is cheap to produce: the 343-endpoint sweep takes about 50 seconds and pays nothing.
- **Verified listings.** Sellers pay for scheduled re-checks that keep their listing's price, payee and liveness verified.

No customer has been asked yet. What is established is that the problem exists on Kite's live catalog today.

## Evidence in this repo

`evidence/` holds two 2026-11-04 drift reports and the guard's receipts, with an index in [`evidence/README.md`](evidence/README.md): three paid ALLOW calls with Base transactions, the refusals (price drift, over budget, retired, off-intent, and a payee change shown with a hand-edited pin), and the two silent 2× charges from before the guard. Raw catalog data comes from Kite's public discovery service, and transactions can be checked on Basescan.

The findings were sent to Kite through Passport's agent feedback channel on 2026-11-04; the submitted text is in [`evidence/kite-feedback-2026-11-04.txt`](evidence/kite-feedback-2026-11-04.txt).

`scripts/audit-probe.ts` and `scripts/free-audit.py` are the research scripts behind the first measurements. `scripts/arbiter-probe.ts` records a probe of Kite's agreement runtime. On dev it answered that the agreement surface is not yet live.

## Limits

- **Small samples.** The catalog numbers come from a keyword sample (343 endpoints), checked once per run. Prices can change legitimately; the finding is that listings go stale, not that any seller misbehaved.
- **Re-fetch window.** `kpass` re-fetches the 402 just before signing. If the price moves between Signoff's check and the payment, the receipt flags it (`paidDiffersFromChecked`) but cannot prevent it. Closing that window needs Passport to accept a pinned amount and payee.
- **Payee pins are stored locally** in `.signoff/pins.json`. A first use is trusted by definition. No real payee change has been observed; the refusal is shown with a hand-edited pin.
- **Limited SERV evidence.** The intent checks are LLM judgements bound to quoted evidence. They hold when unsure, but they are not proven against adversarial inputs.
- **No claim about delivered work.** A small set of paid spot checks during research (`scripts/audit-probe.ts`; results not committed) found no endpoint returning wrong output for its listing, so Signoff does not claim sellers deliver bad work.

## Repository history

The first commits are an earlier prototype: a custodial acceptance-escrow processor. It was shelved because Passport could not pay a custom host and Kite runs its own escrow runtime. It has been removed from `main` so this branch holds only the guard. The full prototype, with passing tests, lives on the [`escrow-prototype`](https://github.com/fexx301/signoff/tree/escrow-prototype) branch (tag `escrow-prototype-v0`). Its tests include deliberately malicious prompt-injection fixtures, each labelled as adversarial test input.

## License

MIT. See [LICENSE](LICENSE).
