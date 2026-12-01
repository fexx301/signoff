# Graph Sharding runs (2026-12-01)

Files written by the guard on 2026-12-01 while running through Signoff's three OpenServ Graph Sharding graphs, plus captures from the OpenServ Console. The graph specs are in [`graphs/README.md`](../../graphs/README.md).

**One new payment was made on this day:** the 21:50:45 receipt, $0.001 through Graph 1 and Graph 2 end to end ([`0x71613f03…ae53`](https://basescan.org/tx/0x71613f034420dbda9958069d692cb5294bc15a812f3e029f479b97307437ae53)). The three receipts marked "re-audit" re-check payments from 2026-11-04 through Graph 2, using `guard audit-receipt` on the original receipts; their Base transactions are the Nov 4 ones. All of these are kept out of [`../receipts/`](../receipts/), which holds the Nov 4 run.

## Receipts

| Receipt (UTC time) | Command | Decision | Graph runs (tier, tokens) | Notes |
|---|---|---|---|---|
| [18:49:49](receipts/2026-12-01T18-49-49-004Z-15fe9b33456ee3843e045c0d.json) | `check` sitecheck `/api/validate`, intent "Validate test@example.com" | REFUSE `price_drift` (2.00x) | Graph 1 `6c1d0329` (`deterministic_only`, 0) | 762 ms CLI round trip; 162 ms in-graph per the Console. The run shown in the demo. |
| [18:50:14](receipts/2026-12-01T18-50-14-669Z-064eadae0eb4a78c7864f5f3.json) | `check` base-convert `to:10`, intent "Convert the hex value ff to decimal" | ALLOW | Graph 1 `544e24f4` (`fast_llm`, 9182) | Not paid (`check`). |
| [18:50:33](receipts/2026-12-01T18-50-33-290Z-064eadae0eb4a78c7864f5f3.json) | `check` base-convert `to:2`, same intent | REFUSE `off_intent` | Graph 1 `c0976971` (`fast_llm`, 9283) | Quotes `"to":2`. |
| [18:50:57](receipts/2026-12-01T18-50-57-609Z-064eadae0eb4a78c7864f5f3.json) | re-audit of [Nov 4 07:42:38](../receipts/2026-11-04T07-42-38-330Z-064eadae0eb4a78c7864f5f3.json) (tx `0x210b1a2f…f2b7`) with its real reply | ALLOW, delivery `satisfied`, `pin_payee` | Graph 1 `044a05df` (`fast_llm`, 9180) → Graph 2 `63fde9dd` (`fast_llm`, 7259) | Quote grounded. |
| [18:52:10](receipts/2026-12-01T18-52-10-777Z-064eadae0eb4a78c7864f5f3.json) | re-audit of [Nov 4 07:15:53](../receipts/2026-11-04T07-15-53-500Z-064eadae0eb4a78c7864f5f3.json) (tx `0x2796c0ea…4055`), no intent | ALLOW, delivery `unverified_no_intent`, `pin_payee` | Graph 1 `23c7db25` (`deterministic_only`, 0) → Graph 2 `17ed59f3` (`deterministic_only`, 0) | Both graphs at 0 tokens. |
| [18:52:44](receipts/2026-12-01T18-52-44-218Z-064eadae0eb4a78c7864f5f3.json) | re-audit of [Nov 4 08:16:34](../receipts/2026-11-04T08-16-34-564Z-064eadae0eb4a78c7864f5f3.json) (tx `0x4889b7f1…a4f0`) with **simulated** inputs: a `$0.002` settlement and a reply carrying a prompt injection | delivery `race_drift`, `quarantine_payee` | Graph 1 `adde2db0` (`fast_llm`, 9225) → Graph 2 `50fa3932` (`deep_llm`, 7803) | An adversarial test of Graph 2, not an observed attack: the real payment was $0.001 and its real reply was fine. Graph 2 flagged the amount mismatch, the missing promised fields and the injection marker. |
| [21:42:51](receipts/2026-12-01T21-42-51-060Z-064eadae0eb4a78c7864f5f3.json) | `pay` base-convert `to:10`, same intent | ALLOW, payment failed, delivery `failed`, `do_not_pin` | Graph 1 `d29bee65` (`fast_llm`, 9190) → Graph 2 `7df00c0a` (`deterministic_only`, 0) | Nothing paid: Passport refused because the CLI used an agent registered to a different Kite account. Graph 2 recorded the failure at 0 tokens and did not pin. |
| [21:50:45](receipts/2026-12-01T21-50-45-347Z-064eadae0eb4a78c7864f5f3.json) | `pay` base-convert `to:10`, same intent, through a new 1-hour Passport session (max $0.01 per call, $0.05 total) | ALLOW, **paid $0.001**, delivery `satisfied`, `pin_payee` | Graph 1 `3ebe37e6` (`fast_llm`, 9232) → Graph 2 `43c45659` (`fast_llm`, 7202) | The live end-to-end payment through both graphs: [`0x71613f03…ae53`](https://basescan.org/tx/0x71613f034420dbda9958069d692cb5294bc15a812f3e029f479b97307437ae53) on Base, reply HTTP 200, reply check quoting `"decimal":255,"result":"255"`. |

The prompt-injection preflight fixture named in [`graphs/README.md`](../../graphs/README.md) (run `aa3cbd44…`, `deep_llm`) was not saved as a receipt.

## Catalog triage

[`triage-2026-12-01T18-55-15-958Z.json`](triage-2026-12-01T18-55-15-958Z.json): `guard report --from-report evidence/drift-report-2026-11-04.json --triage --triage-limit 24`. 32 Graph 1 runs at 0 tokens in total, then 24 Graph 3 runs (281,654 tokens in total): priorities P0 3, P1 5, P2 12, P3 4; tiers `deterministic_only` 7 (0 tokens), `fast_llm` 3, `deep_llm` 14. Each row carries its Graph 1 and Graph 3 run IDs.

## OpenServ Console captures

Cropped to the Console content (the account sidebar is cut).

- [`console/g1-run-6c1d0329.png`](console/g1-run-6c1d0329.png): `signoff-preflight` run `6c1d0329`, the three DONE Script nodes on the `short_circuit_refuse` path.
- [`console/what-if-replay-diff.png`](console/what-if-replay-diff.png) and [`console/what-if-replay-final.png`](console/what-if-replay-final.png): a What-if replay of that run's first Script node with `policy.slippageBps` `0` → `10000`. The price check clears; the run ends in `REFUSE off_intent`. A replay writes nothing back. These captures are from the first of the replays run that day; the one in the demo video words its reason slightly differently.
- [`console/usage-2026-11-01-to-12-01.png`](console/usage-2026-11-01-to-12-01.png): Usage, Nov 1 to Dec 1, 2026, by model, for the whole account: $0.14 across 112 requests.
