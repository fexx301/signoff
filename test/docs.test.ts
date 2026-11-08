// Keeps the README's published numbers, links and documented test count in step with the committed artifacts. Offline.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(p, "utf8");
const readme = read("README.md");
const evidenceIndex = read("evidence/README.md");
const reports = ["evidence/drift-report-2026-11-04.json", "evidence/drift-report-2026-11-04-0817.json"];
const receiptDir = "evidence/receipts";
const receipts = readdirSync(receiptDir).filter((f) => f.endsWith(".json"))
  .map((f) => ({ f, r: JSON.parse(read(join(receiptDir, f))) }));
const has = (row: any, code: string) => !!row.decision?.reasons?.some((x: any) => x.code === code);

describe.each(reports)("%s matches the README", (path) => {
  const { words, rows } = JSON.parse(read(path));
  const works = rows.filter((r: any) => r.catalogState === "works" && r.decision);
  const drift = works.filter((r: any) => has(r, "price_drift"));
  const ratio = (r: any) => r.live.offer.amountUsd / r.listedUsd;

  it("has the published sample counts", () => {
    expect([rows.length, words.length, rows.filter((r: any) => r.decision).length, rows.filter((r: any) => r.error).length]).toEqual([343, 39, 310, 33]);
    expect([works.length, drift.length, works.filter((r: any) => has(r, "retired")).length]).toEqual([165, 24, 1]);
    expect(Math.max(...drift.map(ratio))).toBeCloseTo(10, 6);
    expect(Math.max(...rows.filter((r: any) => has(r, "price_drift")).map(ratio)).toFixed(1)).toBe("454.5");
  });

  it("is stated that way in the README", () => {
    for (const s of ["24 of 165", "343-endpoint", "price_drift: 24", "310 checked, 33 skipped", "454.5x", "455×", "up to 10×"]) expect(readme).toContain(s);
  });
});

describe("receipts", () => {
  it("are all listed in evidence/README.md", () => {
    for (const { f } of receipts) expect(evidenceIndex).toContain(f.slice(11, 19).replace(/-/g, ":"));
  });

  it("include three paid ALLOW calls whose transactions are linked", () => {
    const paid = receipts.filter(({ r }) => r.decision?.decision === "ALLOW" && r.paid?.tx);
    expect(paid).toHaveLength(3);
    for (const { r } of paid) expect(evidenceIndex).toContain(r.paid.tx);
    expect(readme).toContain("three paid `ALLOW` calls");
  });

  it("cover the five refusal types the docs name", () => {
    const codes = new Set(receipts.flatMap(({ r }) => (r.decision?.reasons ?? []).map((x: any) => x.code)));
    for (const c of ["price_drift", "over_budget", "retired", "off_intent", "payee_changed"]) expect(codes).toContain(c);
  });
});

describe("documentation", () => {
  it("states the real number of tests", () => {
    const count = (t: string) => t.match(/^\s*it\(/gm)?.length ?? 0;
    const [perReport, rest] = read("test/docs.test.ts").split('\ndescribe("receipts"'); // describe.each runs its tests once per report
    const n = readdirSync("test").filter((f) => f.endsWith(".test.ts") && f !== "docs.test.ts")
      .reduce((sum, f) => sum + count(read(join("test", f))), 0) + count(perReport!) * reports.length + count(rest!);
    expect(readme).toContain(`Tests  ${n} passed (${n})`);
  });

  it("has no broken relative links or anchors", () => {
    const slug = (h: string) => h.trim().toLowerCase().replace(/[^\w\- ]/g, "").replace(/ /g, "-");
    for (const file of ["README.md", "evidence/README.md", "media/signoff-demo-transcript.md", "DEMO.md", "AGENTS.md"]) {
      const text = read(file);
      const anchors = new Set([...text.matchAll(/^#+ (.+)$/gm)].map((m) => slug(m[1]!)));
      for (const [, target] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
        if (/^https?:/.test(target!)) continue;
        const [p, hash] = target!.split("#");
        if (!p) expect(anchors, `${file}: #${hash}`).toContain(hash);
        else expect(existsSync(join(dirname(file), p)), `${file}: ${p}`).toBe(true);
      }
    }
  });
});
