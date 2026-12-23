import { readFile } from "node:fs/promises";
import { extractFacts } from "./extract.js";
import { type Claim, loadPolicy } from "./load.js";
import { decide, type Decision } from "./rules.js";

type Case = { name: string; amountEur: number; description: string; document: string[]; decision: Decision; rule: string };

const file = process.argv[2];
if (!file) throw new Error("Usage: eval-cases.ts <cases.json>");

const cases: Case[] = JSON.parse(await readFile(file, "utf8"));
const policy = await loadPolicy("data/policy.json");
let passed = 0;

for (const { name, amountEur, description, document, decision, rule } of cases) {
  const claim: Claim = { id: "1", employee: "Test", submittedDate: "2026-12-10", document: "test.pdf", amountEur, description };
  const outcome = decide(claim, await extractFacts(claim, document.join("\n"), policy), [], policy);
  const ok = outcome.decision === decision && outcome.rule === rule;
  if (ok) passed++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}: ${outcome.decision} (${outcome.rule})${ok ? "" : `, expected ${decision} (${rule})`}`);
}

console.log(`${passed}/${cases.length} cases as expected`);
process.exitCode = passed === cases.length ? 0 : 1;
