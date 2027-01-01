// The grocery-list parser: amounts, units, merging and aisles (static/grocery-lib.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const mod = { exports: {} };
vm.runInNewContext(fs.readFileSync(new URL("../static/grocery-lib.js", import.meta.url), "utf8"), { module: mod });
const L = mod.exports;

test("parses amounts and units", () => {
  const p = L.parseLine("1 1/2 cups sugar, divided");
  assert.equal(p.qty, 1.5); assert.equal(p.unit, "cup"); assert.equal(p.key, "sugar");
  assert.equal(L.parseLine("½ tsp salt").qty, 0.5);
  assert.equal(L.parseLine("2 T. butter").unit, "tbsp");
  assert.equal(L.parseLine("2 t. vanilla").unit, "tsp");
  assert.equal(L.parseLine("4–5 cups flour").qty, 5);          // a range buys the larger amount
  assert.equal(L.parseLine("7-Up, for serving").qty, null);     // not a quantity
});

test("package sizes stay with package words only", () => {
  assert.equal(L.parseLine("1 (15 oz) can black beans").unit, "can (15 oz)");
  assert.equal(L.parseLine("7 (31g) ancho chiles").unit, null);
});

test("combines the same ingredient across recipes", () => {
  const rows = L.combine([
    { id: 1, text: "1 cup sugar", recipe_title: "A" }, { id: 2, text: "2 tbsp sugar", recipe_title: "B" },
    { id: 3, text: "2 eggs" }, { id: 4, text: "1 egg" }, { id: 5, text: "3 garlic cloves" }, { id: 6, text: "2 cloves garlic, minced" },
    { id: 7, text: "1 c. butter" }, { id: 8, text: "1/2 stick butter" }, { id: 9, text: "2 cups water" },
  ]).flatMap((g) => g.rows.map((r) => [g.aisle, r.label, r.amount]));
  const find = (label) => rows.find((r) => r[1] === label);
  assert.deepEqual(find("Sugar"), ["Baking", "Sugar", "1⅛ cups"]);
  assert.deepEqual(find("Eggs"), ["Dairy & Eggs", "Eggs", "3"]);
  assert.deepEqual(find("Garlic"), ["Produce", "Garlic", "5 cloves"]);
  assert.deepEqual(find("Butter"), ["Dairy & Eggs", "Butter", "1¼ cups"]);
  assert.equal(rows.some((r) => /water/i.test(r[1])), false);  // nobody buys tap water
});

test("scales a line", () => {
  assert.equal(L.scaleLine("1 1/2 cups flour", 2), "3 cups flour");
  assert.equal(L.scaleLine("Salt to taste", 2), "Salt to taste");
});
