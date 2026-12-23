import assert from "node:assert/strict";
import { test } from "node:test";
import { type Facts, factsSchemaFor } from "./extract.js";
import type { Claim } from "./load.js";

const claim: Claim = { id: "1", employee: "Ana", submittedDate: "", amountEur: 20, description: "Lunch with client, Beta Ltd", document: "a.pdf" };
const document = "Draft beer 5 4.00 20.00\nTOTAL 20.00 EUR";

const facts: Facts = {
  embeddedInstructions: false,
  vendor: "Pub",
  documentNumber: "1",
  documentTime: null,
  currency: "EUR",
  lineItems: [{ description: "Draft beer", amount: 20, category: "meal", isAlcohol: true, isPersonal: false }],
  total: 20,
  nights: null,
  transportType: null,
  clientName: "Beta Ltd",
  purposeReason: "Client lunch",
  purpose: "clear",
};

const accepts = (changes: Partial<Facts>) => factsSchemaFor(claim, document).safeParse({ ...facts, ...changes }).success;

test("accepts facts that agree with the document", () => assert.equal(accepts({}), true));

test("rejects alcohol that the model marked as not alcohol", () => {
  assert.equal(accepts({ lineItems: [{ ...facts.lineItems[0]!, isAlcohol: false }] }), false);
});

test("rejects a total that is not printed or does not match the line items", () => {
  assert.equal(accepts({ total: 10, lineItems: [{ ...facts.lineItems[0]!, amount: 10 }] }), false);
  assert.equal(accepts({ lineItems: [{ ...facts.lineItems[0]!, amount: 15 }] }), false);
});

test("rejects a client name that is not in the claim or is a generic word", () => {
  assert.equal(accepts({ clientName: "Omega Ltd" }), false);
  assert.equal(accepts({ clientName: "client" }), false);
});

test("rejects a time that is not on the document", () => assert.equal(accepts({ documentTime: "03:10" }), false));
