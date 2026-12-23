import { rm, writeFile } from "node:fs/promises";
import { AiConfigError, type AiResult } from "./ai.js";
import { toCsv } from "./csv.js";
import { findDuplicates } from "./duplicates.js";
import { extractFacts, type Facts } from "./extract.js";
import { type Claim, loadClaims, loadDocumentText, loadPolicy } from "./load.js";
import { formatAmount } from "./money.js";
import { decide } from "./rules.js";

const CACHE_DIR = ".cache";

type Processed = { claim: Claim; documentText: string; extraction: AiResult<Facts> };

async function main() {
  if (process.argv.includes("--fresh")) await rm(CACHE_DIR, { recursive: true, force: true });

  const claims = await loadClaims("data/claims.csv");
  const policy = await loadPolicy("data/policy.json");

  const processed: Processed[] = [];
  for (const [index, claim] of claims.entries()) {
    console.log(`[${index + 1}/${claims.length}] claim ${claim.id}: ${claim.document}`);
    const documentText = await loadDocumentText("data/documents", claim.document).catch((err) => {
      console.warn(`[pdf] ${claim.document}: ${err instanceof Error ? err.message : String(err)}`);
      return "";
    });
    processed.push({ claim, documentText, extraction: await extractFacts(claim, documentText, policy, CACHE_DIR) });
  }

  const duplicates = findDuplicates(
    processed.map(({ claim, documentText, extraction }) => ({
      id: claim.id,
      documentText,
      facts: extraction.ok ? extraction.data : null,
    })),
  );

  const results = processed.map(({ claim, extraction }) => ({
    outcome: decide(claim, extraction, duplicates.get(claim.id) ?? [], policy),
    extraction,
  }));

  await writeFile(
    "results.csv",
    toCsv(
      ["id", "category", "amount_eur", "decision", "reasoning"],
      results.map(({ outcome }) => [outcome.id, outcome.category, formatAmount(outcome.amountEur), outcome.decision, outcome.reasoning]),
    ),
  );
  await writeFile(
    "audit.json",
    JSON.stringify(
      results.map(({ outcome, extraction }) => ({
        id: outcome.id,
        decision: outcome.decision,
        rule: outcome.rule,
        decidedBy: outcome.decidedBy,
        ...(extraction.ok ? { facts: extraction.data } : { error: extraction.error }),
      })),
      null,
      2,
    ) + "\n",
  );

  const count = (decision: string) => results.filter(({ outcome }) => outcome.decision === decision).length;
  console.log(`\nSaved results.csv: ${count("APPROVED")} approved, ${count("REJECTED")} rejected, ${count("MANUAL_REVIEW")} for manual review`);
  const failed = results.filter(({ outcome }) => outcome.decidedBy === "fallback").length;
  if (failed) console.warn(`${failed} claim(s) could not be processed by the AI. Run again to retry only those.`);
}

main().catch((err) => {
  console.error(err instanceof AiConfigError ? err.message : err);
  process.exit(1);
});
