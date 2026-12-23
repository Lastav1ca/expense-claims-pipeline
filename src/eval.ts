import { readFile } from "node:fs/promises";
import { parseCsv } from "./csv.js";

const FIELDS = ["category", "amount_eur", "decision", "rule"];

const expected = parseCsv(await readFile("eval/expected.csv", "utf8"));
const results = parseCsv(await readFile("results.csv", "utf8"));
const audit: { id: string; rule: string }[] = JSON.parse(await readFile("audit.json", "utf8"));

const correct = Object.fromEntries(FIELDS.map((field) => [field, 0]));
let fullyCorrect = 0;

for (const want of expected) {
  const rule = audit.find((entry) => entry.id === want.id)?.rule;
  const got: Record<string, string | undefined> = { ...results.find((row) => row.id === want.id), rule };
  const wrong = FIELDS.filter((field) => got[field] !== want[field]);
  for (const field of FIELDS) if (!wrong.includes(field)) correct[field]! += 1;
  if (wrong.length === 0) fullyCorrect++;
  else console.log(`claim ${want.id}: ${wrong.map((field) => `${field} expected ${want[field]}, got ${got[field]}`).join("; ")}`);
}

for (const field of FIELDS) console.log(`${field}: ${correct[field]}/${expected.length}`);
console.log(`all fields: ${fullyCorrect}/${expected.length}`);
process.exitCode = fullyCorrect === expected.length ? 0 : 1;
