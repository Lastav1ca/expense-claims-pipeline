import assert from "node:assert/strict";
import { test } from "node:test";
import { isPrinted } from "./money.js";

test("finds an amount in common number formats", () => {
  for (const text of ["TOTAL 1200.00 EUR", "TOTAL 1,200.00 EUR", "TOTAL 1.200,00 EUR", "TOTAL 1 200,00 EUR", "TOTAL 1200 EUR"]) {
    assert.equal(isPrinted(1200, text), true, text);
  }
  assert.equal(isPrinted(-20, "TOTAL -20.00 EUR"), true);
});

test("does not accept a part of another amount", () => {
  assert.equal(isPrinted(200, "TOTAL 1,200.00 EUR"), false);
  assert.equal(isPrinted(10, "TOTAL 110.00 EUR"), false);
  assert.equal(isPrinted(12, "TOTAL 12.50 EUR"), false);
  assert.equal(isPrinted(-20, "TOTAL 20.00 EUR"), false);
});
