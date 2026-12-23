import type { Facts } from "./extract.js";

export type SubmittedDocument = { id: string; documentText: string; facts: Facts | null };

export function findDuplicates(documents: SubmittedDocument[]): Map<string, string[]> {
  const idsByKey = new Map<string, Set<string>>();
  for (const document of documents) {
    for (const key of documentKeys(document)) {
      idsByKey.set(key, (idsByKey.get(key) ?? new Set()).add(document.id));
    }
  }
  return new Map(
    documents.map((document) => {
      const ids = new Set(documentKeys(document).flatMap((key) => [...idsByKey.get(key)!]));
      ids.delete(document.id);
      return [document.id, [...ids]];
    }),
  );
}

function documentKeys({ documentText, facts }: SubmittedDocument): string[] {
  const normalize = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();
  const keys: string[] = [];
  if (documentText) keys.push(`text:${normalize(documentText)}`);
  if (facts?.documentNumber) keys.push(`number:${normalize(facts.vendor)}|${normalize(facts.documentNumber)}`);
  return keys;
}
