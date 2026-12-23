import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { extractText } from "unpdf";
import { z } from "zod";
import { parseCsv } from "./csv.js";

const ClaimSchema = z
  .object({
    id: z.string().min(1),
    employee: z.string(),
    submitted_date: z.string(),
    amount_eur: z.string().trim().min(1).pipe(z.coerce.number()),
    description: z.string(),
    document: z.string().min(1),
  })
  .transform((row) => ({
    id: row.id,
    employee: row.employee,
    submittedDate: row.submitted_date,
    amountEur: row.amount_eur,
    description: row.description,
    document: row.document,
  }));

const TimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

const PolicySchema = z.object({
  limits: z.object({
    mealEur: z.number(),
    clientMealEur: z.number(),
    accommodationPerNightEur: z.number(),
    purchaseEur: z.number(),
  }),
  assumptions: z.object({
    nightTaxiReview: z.object({ from: TimeSchema, to: TimeSchema }),
  }),
  rules: z.array(z.string()).min(1),
});

export type Claim = z.infer<typeof ClaimSchema>;
export type Policy = z.infer<typeof PolicySchema>;

export async function loadClaims(path: string): Promise<Claim[]> {
  return z.array(ClaimSchema).parse(parseCsv(await readFile(path, "utf8")));
}

export async function loadPolicy(path: string): Promise<Policy> {
  return PolicySchema.parse(JSON.parse(await readFile(path, "utf8")));
}

export async function loadDocumentText(directory: string, fileName: string): Promise<string> {
  const bytes = await readFile(join(directory, basename(fileName)));
  const { text } = await extractText(new Uint8Array(bytes), { mergePages: true });
  return text.trim();
}
