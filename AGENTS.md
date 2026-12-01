# Notes for coding agents

Signoff is a TypeScript CLI (`scripts/guard.ts`, logic in `src/guard.ts`) that checks a Kite catalog endpoint's live x402 payment terms against its listing before Kite Passport pays.

## Verify

- Offline, no keys: `npm ci && npm test && npm run -s typecheck`. `npm test` includes `test/docs.test.ts`, which recomputes the README's published numbers from the committed files in `evidence/`.
- Live, free, needs Kite's `ksearch` and network: the commands, expected output and exit codes are in the README under "Quick check" and "Longer check".
- Exit codes of `guard check|pay`: `0` allow or paid, `2` refused, `3` held, `1` error. Receipts are JSON in `.signoff/receipts/`; `report` writes `.signoff/report-<time>.json`.

## Do not run

- `npm run guard -- pay …`: spends USDC on Base mainnet from the owner's Passport session. Use `check`.
- `scripts/audit-probe.ts`, `scripts/arbiter-probe.ts`: owner-only research scripts (one pays, one needs the owner's key file).

## Where things are

- OpenServ Graph Sharding specs and IDs: `graphs/README.md` (runtime client in `src/graph.ts`).
- Evidence index: `evidence/README.md` (drift reports, receipts, the feedback sent to Kite).
- Demo videos as text: `media/signoff-sharded-demo-transcript.md` (Graph Sharding, 1:07) and `media/signoff-demo-transcript.md` (original, 1:25).
- Agent skill for using the guard: `skills/signoff-guard/SKILL.md`.
- Files under `evidence/` and `media/` are recorded results; don't regenerate or edit them.
