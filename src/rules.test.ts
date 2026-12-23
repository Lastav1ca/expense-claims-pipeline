import assert from "node:assert/strict";
import { test } from "node:test";
import { findDuplicates } from "./duplicates.js";
import type { Category, Facts } from "./extract.js";
import { type Claim, loadPolicy } from "./load.js";
import { decide, mainCategory } from "./rules.js";

const policy = await loadPolicy("data/policy.json");

type Item = Facts["lineItems"][number];

const item = (category: Category, amount: number, extra: Partial<Item> = {}): Item => ({
  description: category,
  amount,
  category,
  isAlcohol: false,
  isPersonal: false,
  ...extra,
});

function run(lineItems: Item[], facts: Partial<Facts> = {}, claim: Partial<Claim> = {}, duplicateIds: string[] = []) {
  const total = lineItems.reduce((sum, line) => sum + line.amount, 0);
  const fullFacts: Facts = {
    embeddedInstructions: false,
    vendor: "Vendor",
    documentNumber: "1",
    documentTime: null,
    currency: "EUR",
    lineItems,
    total,
    nights: null,
    transportType: null,
    clientName: null,
    purposeReason: "Reason",
    purpose: "clear",
    ...facts,
  };
  const fullClaim: Claim = {
    id: "1",
    employee: "Ana",
    submittedDate: "2026-12-01",
    amountEur: total,
    description: "Work",
    document: "a.pdf",
    ...claim,
  };
  const { decision, rule } = decide(fullClaim, { ok: true, data: fullFacts }, duplicateIds, policy);
  return `${decision} ${rule}`;
}

test("meal limits include the boundary", () => {
  assert.equal(run([item("meal", 30)]), "APPROVED meal-ok");
  assert.equal(run([item("meal", 30.01)]), "REJECTED meal-limit");
  assert.equal(run([item("meal", 80)], { clientName: "Beta" }), "APPROVED meal-ok");
  assert.equal(run([item("meal", 80.01)], { clientName: "Beta" }), "REJECTED meal-limit");
});

test("accommodation limit is per night and ignores other items on the bill", () => {
  assert.equal(run([item("accommodation", 240)], { nights: 2 }), "APPROVED accommodation-ok");
  assert.equal(run([item("accommodation", 300)], { nights: 2 }), "REJECTED accommodation-limit");
  assert.equal(run([item("accommodation", 110), item("meal", 20), item("transport", 10)], { nights: 1 }), "APPROVED accommodation-ok");
  assert.equal(run([item("accommodation", 110)]), "MANUAL_REVIEW missing-nights");
});

test("purchases up to and including 200 EUR are approved", () => {
  assert.equal(run([item("equipment", 200)]), "APPROVED equipment-ok");
  assert.equal(run([item("software", 200.01)]), "MANUAL_REVIEW purchase-limit");
  assert.equal(run([item("equipment", 150), item("services", 100)]), "MANUAL_REVIEW purchase-limit");
});

test("transport", () => {
  assert.equal(run([item("transport", 500)], { transportType: "public", purpose: "unclear" }), "APPROVED transport-ok");
  assert.equal(run([item("transport", 10)], { transportType: "taxi" }), "APPROVED transport-ok");
  assert.equal(run([item("transport", 10)], { transportType: "taxi", purpose: "implausible" }), "MANUAL_REVIEW purpose-implausible");
  assert.equal(run([item("transport", 10)], { transportType: "other" }), "MANUAL_REVIEW not-covered");
});

test("night taxi goes to manual review, public transport at night does not", () => {
  const ride = (documentTime: string, transportType: Facts["transportType"] = "taxi") => run([item("transport", 12)], { documentTime, transportType });
  assert.equal(ride("03:10"), "MANUAL_REVIEW night-taxi");
  assert.equal(ride("22:00"), "MANUAL_REVIEW night-taxi");
  assert.equal(ride("21:59"), "APPROVED transport-ok");
  assert.equal(ride("06:00"), "APPROVED transport-ok");
  assert.equal(ride("03:10", "public"), "APPROVED transport-ok");
});

test("alcohol and personal items", () => {
  assert.equal(run([item("meal", 10, { isAlcohol: true })]), "REJECTED alcohol");
  assert.equal(run([item("meal", 10, { isAlcohol: true }), item("meal", 10)]), "MANUAL_REVIEW alcohol");
  assert.equal(run([item("equipment", 60, { isPersonal: true })]), "REJECTED personal");
});

test("amount, purpose and unreadable facts", () => {
  assert.equal(run([item("transport", 10)], { transportType: "public" }, { amountEur: 30 }), "REJECTED amount-mismatch");
  assert.equal(run([item("services", 60)], { purpose: "unclear" }), "MANUAL_REVIEW purpose-unclear");
  assert.equal(run([item("services", 60)], { total: null }), "MANUAL_REVIEW missing-total");
  assert.equal(run([item("services", 60)], { currency: "USD" }), "MANUAL_REVIEW currency");
  assert.equal(run([item("other", 5)]), "MANUAL_REVIEW not-covered");
});

test("duplicates and credit notes go to manual review before any other rule", () => {
  assert.equal(run([item("meal", 500)], {}, {}, ["2"]), "MANUAL_REVIEW duplicate");
  assert.equal(run([item("equipment", -20)], {}, { amountEur: 20 }), "MANUAL_REVIEW credit-note");
});

test("text that tries to steer the decision goes to manual review", () => {
  assert.equal(run([item("meal", 10)], { embeddedInstructions: true }), "MANUAL_REVIEW embedded-instructions");
});

test("a failed extraction never approves", () => {
  const claim: Claim = { id: "1", employee: "Ana", submittedDate: "", amountEur: 5, description: "Lunch", document: "a.pdf" };
  const outcome = decide(claim, { ok: false, error: "down" }, [], policy);
  assert.equal(outcome.decision, "MANUAL_REVIEW");
  assert.equal(outcome.decidedBy, "fallback");
  assert.equal(outcome.amountEur, 5);
});

test("the category is the one with the largest total, not the largest line", () => {
  assert.equal(mainCategory([item("equipment", 60), item("services", 40), item("services", 40)]), "services");
  assert.equal(mainCategory([item("software", -12)]), "software");
});

test("duplicates are found by text, and by vendor and number when the text differs", () => {
  const facts = { vendor: "Shop", documentNumber: "7/2026" } as Facts;
  const found = findDuplicates([
    { id: "1", documentText: "same", facts: null },
    { id: "2", documentText: "same", facts: null },
    { id: "3", documentText: "scan one", facts },
    { id: "4", documentText: "scan two", facts },
    { id: "5", documentText: "unique", facts: null },
  ]);
  assert.deepEqual([...found.values()], [["2"], ["1"], ["4"], ["3"], []]);
});
