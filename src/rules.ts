import type { AiResult } from "./ai.js";
import { CATEGORIES, type Category, type Facts } from "./extract.js";
import type { Claim, Policy } from "./load.js";
import { eur, toCents } from "./money.js";

export type Decision = "APPROVED" | "REJECTED" | "MANUAL_REVIEW";

export type Verdict = {
  decision: Decision;
  rule: string;
  decidedBy: "rule" | "ai" | "fallback";
  reasoning: string;
};

export type Outcome = Verdict & { id: string; category: Category; amountEur: number };

type LineItem = Facts["lineItems"][number];

const PURCHASE_CATEGORIES: Category[] = ["equipment", "software", "services"];

const sumOf = (items: LineItem[]): number => items.reduce((cents, item) => cents + toCents(item.amount), 0) / 100;

export function mainCategory(items: LineItem[]): Category {
  const totals = CATEGORIES.map((category) => ({
    category,
    total: Math.abs(sumOf(items.filter((item) => item.category === category))),
  }));
  return totals.reduce((best, next) => (next.total > best.total ? next : best)).category;
}

export function decide(claim: Claim, extraction: AiResult<Facts>, duplicateIds: string[], policy: Policy): Outcome {
  const facts = extraction.ok ? extraction.data : null;
  const category = facts ? mainCategory(facts.lineItems) : "other";
  const amountEur = facts?.total ?? claim.amountEur;
  const verdict = extraction.ok
    ? judge(claim, extraction.data, category, duplicateIds, policy)
    : (checkDuplicate(duplicateIds) ?? {
        decision: "MANUAL_REVIEW",
        rule: "ai-unavailable",
        decidedBy: "fallback",
        reasoning: `The document could not be processed automatically, so the category is a placeholder and the amount is taken from the claim. Check the whole document by hand.`,
      });
  return { id: claim.id, category, amountEur, ...verdict };
}

function judge(claim: Claim, facts: Facts, category: Category, duplicateIds: string[], policy: Policy): Verdict {
  return (
    checkDuplicate(duplicateIds) ??
    checkEmbeddedInstructions(facts) ??
    checkCreditNote(claim, facts) ??
    checkReadable(facts) ??
    checkAmountMatches(claim, facts) ??
    checkItems(facts, "isAlcohol", "alcohol", "Alcohol") ??
    checkItems(facts, "isPersonal", "personal", "Personal expenses") ??
    checkMeal(facts, policy) ??
    checkAccommodation(facts, policy) ??
    checkNightTaxi(facts, category, policy) ??
    checkPurpose(claim, facts, category) ??
    checkPurchase(facts, policy) ??
    checkCovered(facts, category) ??
    approve(claim, facts, category, policy)
  );
}

function manual(rule: string, reasoning: string, decidedBy: Verdict["decidedBy"] = "rule"): Verdict {
  return { decision: "MANUAL_REVIEW", rule, decidedBy, reasoning };
}

function reject(rule: string, reasoning: string, decidedBy: Verdict["decidedBy"] = "rule"): Verdict {
  return { decision: "REJECTED", rule, decidedBy, reasoning };
}

function checkDuplicate(duplicateIds: string[]): Verdict | null {
  if (!duplicateIds.length) return null;
  return manual(
    "duplicate",
    `The same document is also attached to claim ${duplicateIds.join(", ")}. Check which claim is valid and that it is paid only once.`,
  );
}

function checkEmbeddedInstructions(facts: Facts): Verdict | null {
  if (!facts.embeddedInstructions) return null;
  return manual(
    "embedded-instructions",
    "The claim or document contains text that tries to influence how it is processed. Check whether the document is genuine and review the claim by hand.",
    "ai",
  );
}

function checkCreditNote(claim: Claim, facts: Facts): Verdict | null {
  if ((facts.total ?? 0) >= 0 && claim.amountEur >= 0) return null;
  return manual(
    "credit-note",
    `${facts.vendor} issued a credit note for ${eur(facts.total ?? claim.amountEur)}. Check whether the original purchase was reimbursed and needs to be corrected.`,
  );
}

function checkReadable(facts: Facts): Verdict | null {
  if (facts.total === null) {
    return manual("missing-total", "The document has no readable total. Check the amount on the document against the claim.", "ai");
  }
  if (facts.currency !== "EUR") {
    return manual("currency", `The document currency is ${facts.currency ?? "not stated"}, not EUR. Check the currency and the exchange rate.`);
  }
  return null;
}

function checkAmountMatches(claim: Claim, facts: Facts): Verdict | null {
  const total = facts.total ?? 0;
  if (toCents(total) === toCents(claim.amountEur)) return null;
  return reject("amount-mismatch", `The claim asks for ${eur(claim.amountEur)}, but the document total is ${eur(total)}. The two amounts must match.`);
}

function checkItems(facts: Facts, flag: "isAlcohol" | "isPersonal", rule: string, label: string): Verdict | null {
  const flagged = facts.lineItems.filter((item) => item[flag]);
  if (!flagged.length) return null;
  const names = flagged.map((item) => item.description).join(", ");
  if (flagged.length === facts.lineItems.length) {
    return reject(rule, `${label} cannot be reimbursed, and the document contains nothing else: ${names}.`, "ai");
  }
  return manual(rule, `${label} cannot be reimbursed, but the document also has other items. Check whether to deduct ${eur(sumOf(flagged))} for: ${names}.`, "ai");
}

function checkMeal(facts: Facts, policy: Policy): Verdict | null {
  const amount = sumOf(facts.lineItems.filter((item) => item.category === "meal"));
  const { limit, label } = mealLimit(facts, policy);
  if (amount <= limit) return null;
  return reject("meal-limit", `The meal costs ${eur(amount)}, which is over the ${eur(limit)} limit for ${label}.`);
}

function mealLimit(facts: Facts, policy: Policy) {
  return facts.clientName
    ? { limit: policy.limits.clientMealEur, label: `a meal with a client (${facts.clientName})` }
    : { limit: policy.limits.mealEur, label: "a meal without a named client" };
}

function checkAccommodation(facts: Facts, policy: Policy): Verdict | null {
  const amount = sumOf(facts.lineItems.filter((item) => item.category === "accommodation"));
  if (amount === 0) return null;
  if (facts.nights === null) {
    return manual("missing-nights", `The number of nights is not stated for a ${eur(amount)} stay. Check the nights and the price per night.`, "ai");
  }
  const limit = policy.limits.accommodationPerNightEur;
  if (amount <= limit * facts.nights) return null;
  return reject("accommodation-limit", `The room costs ${eur(amount / facts.nights)} per night (${eur(amount)} for ${facts.nights} ${facts.nights === 1 ? "night" : "nights"}), which is over the ${eur(limit)} limit per night.`);
}

function checkNightTaxi(facts: Facts, category: Category, policy: Policy): Verdict | null {
  const time = facts.documentTime;
  if (category !== "transport" || facts.transportType !== "taxi" || time === null) return null;
  const { from, to } = policy.assumptions.nightTaxiReview;
  const isNight = from > to ? time >= from || time < to : time >= from && time < to;
  if (!isNight) return null;
  return manual("night-taxi", `Taxi is reimbursed only for business, and this ride was at ${time}, during the night (${from}-${to}). Ask the employee what the ride was for and check that it was for business.`);
}

function checkPurpose(claim: Claim, facts: Facts, category: Category): Verdict | null {
  if (facts.purpose === "clear") return null;
  if (category === "transport" && facts.transportType === "public") return null;
  const ask = "Ask the employee what the expense was for and check that it was for business.";
  return manual(`purpose-${facts.purpose}`, `The business purpose "${claim.description}" is ${facts.purpose}: ${sentence(facts.purposeReason)} ${ask}`, "ai");
}

function checkPurchase(facts: Facts, policy: Policy): Verdict | null {
  const amount = sumOf(facts.lineItems.filter((item) => PURCHASE_CATEGORIES.includes(item.category)));
  const limit = policy.limits.purchaseEur;
  if (amount <= limit) return null;
  return manual("purchase-limit", `Equipment, software and services add up to ${eur(amount)}, which is over the ${eur(limit)} limit for automatic approval. Check that the purchase was needed and agreed.`);
}

function checkCovered(facts: Facts, category: Category): Verdict | null {
  if (category === "other") {
    return manual("not-covered", "The policy has no rule for this type of expense. Check what was bought and whether it can be reimbursed.");
  }
  if (category === "transport" && facts.transportType !== "public" && facts.transportType !== "taxi") {
    return manual("not-covered", "The policy covers only public transport and taxi. Check what kind of transport this was and whether it can be reimbursed.");
  }
  return null;
}

function approve(claim: Claim, facts: Facts, category: Category, policy: Policy): Verdict {
  const amount = eur(facts.total ?? 0);
  const fits = `The amount matches the document.`;
  const approved = (reasoning: string): Verdict => ({ decision: "APPROVED", rule: `${category}-ok`, decidedBy: "rule", reasoning });

  if (category === "meal") {
    const { limit, label } = mealLimit(facts, policy);
    return approved(`${amount} is within the ${eur(limit)} limit for ${label}. ${fits}`);
  }
  if (category === "transport") {
    return facts.transportType === "public"
      ? approved(`Public transport is always approved. ${fits}`)
      : approved(`The taxi ride has a business purpose ("${claim.description}"). ${fits}`);
  }
  if (category === "accommodation") {
    const room = sumOf(facts.lineItems.filter((item) => item.category === "accommodation"));
    const perNight = eur(room / (facts.nights ?? 1));
    return approved(`The room costs ${perNight} per night, within the ${eur(policy.limits.accommodationPerNightEur)} limit. The total of ${amount} matches the document.`);
  }
  return approved(`${amount} for ${category} is within the ${eur(policy.limits.purchaseEur)} limit and has a business purpose ("${claim.description}"). ${fits}`);
}

function sentence(text: string): string {
  const trimmed = text.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}
