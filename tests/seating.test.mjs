import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../public/seating/layout.js", import.meta.url), "utf8");
function load(code) {
  const context = {};
  vm.runInNewContext(code + ";this.SEATING = SEATING", context);
  return context.SEATING;
}
const { seats, blocks, zones } = load(source);
const count = (zone) => seats.filter((seat) => seat.zone === zone).length;

test("seat counts match the venue's printed totals", () => {
  assert.equal(count("front"), 182);
  assert.equal(count("middle"), 282);
  assert.equal(count("rear"), 228);
  assert.equal(count("balcony"), 500);
  assert.equal(seats.length, 1192);
});

test("every seat is unique, numbered without gaps and belongs to one block", () => {
  assert.equal(new Set(seats.map(({ id }) => id)).size, seats.length);
  for (const row of zones.flatMap(({ rows }) => [...rows])) {
    for (const parity of [0, 1]) {
      const numbers = seats.filter((seat) => seat.row === row && seat.number % 2 === parity)
        .map(({ number }) => number).sort((a, b) => a - b);
      numbers.forEach((number, i) => assert.equal(number, (parity ? 1 : 2) + i * 2, `row ${row}`));
    }
  }
  assert.equal(blocks.length, 12);
  assert.equal(blocks.reduce((sum, block) => sum + block.count, 0), seats.length);
});

test("odd seats are on the left, even on the right, and no seats overlap", () => {
  for (const seat of seats.filter(({ part }) => part !== "centre")) {
    assert.equal(seat.part, seat.number % 2 ? "left" : "right", seat.id);
  }
  for (let i = 0; i < seats.length; i += 1) {
    for (let j = i + 1; j < seats.length; j += 1) {
      const gap = Math.hypot(seats[i].x - seats[j].x, seats[i].y - seats[j].y);
      assert.ok(gap > 14, `${seats[i].id} and ${seats[j].id} are ${gap.toFixed(1)} apart`);
    }
  }
});

test("the booked and reserved lists only name real seats", () => {
  assert.deepEqual([...load(source).unknown], []);
});

test("seat lists expand ranges on one side and report mistakes", () => {
  const edited = source.replace(/const taken = .*;/, 'const taken = { booked: "A1-A5, zz 57", reserved: "B2-4, C99, D1-D4" };');
  const { status, unknown } = load(edited);
  assert.deepEqual([...status].map((entry) => entry.join(":")), ["A1:booked", "A3:booked", "A5:booked", "ZZ57:booked", "B2:reserved", "B4:reserved"]);
  assert.deepEqual([...unknown], ["C99", "D1-D4"]);
});
