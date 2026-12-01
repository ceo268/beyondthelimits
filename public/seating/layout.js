"use strict";

// Seat data for Sir Mutha Venkatasubba Rao Concert Hall, copied from the venue's plans
// (stalls 692 + balcony 500 = 1,192). Facing the stage on the plan, odd numbers run in from the left
// and even numbers run in from the right. tests/seating.test.mjs checks the counts against the plans.
const SEATING = (() => {
  // ---- EDIT HERE: which pass each group of rows belongs to ("vip", "premium" or "standard"). ----
  const zones = [
    { id: "front", label: "A–E", level: "Stalls", tier: "vip", rows: ["A", "B", "C", "D", "E"] },
    { id: "middle", label: "F–L", level: "Stalls", tier: "premium", rows: ["F", "G", "H", "I", "J", "K", "L"] },
    { id: "rear", label: "M–Q", level: "Stalls", tier: "standard", rows: ["M", "N", "O", "P", "Q"] },
    { id: "balcony", label: "R–ZZ", level: "Balcony", tier: "standard", rows: ["R", "S", "T", "U", "V", "W", "X", "Y", "Z", "ZZ"] },
  ];

  // ---- EDIT HERE: seats that are REALLY taken. Separate with commas. A range keeps to one side:
  // "A1-A9" means A1, A3, A5, A7, A9. booked = sold or closed (shown as "Blocked"); reserved = held for speakers, sponsors, guests or crew.
  // Only list real bookings and holds: people use this page to decide what to buy.
  const taken = { booked: "", reserved: "" };

  // [row, radius, last odd side seat, last odd seat, last even seat, middle gap]
  // Odd seats up to "last odd side seat" are in the left block (the right block mirrors it with evens).
  // Rows without side aisles use 0 there. gap = empty space in the middle (aisle or console).
  const stalls = [
    ["A", 383, 27, 33, 34, 0], ["B", 413, 27, 35, 34, 0], ["C", 443, 27, 35, 36, 0], ["D", 475, 27, 37, 36, 0],
    ["E", 505, 29, 39, 40, 0],
    ["F", 552, 23, 35, 34, 0], ["G", 585, 27, 39, 40, 0], ["H", 616, 27, 41, 40, 0], ["I", 648, 27, 41, 42, 0],
    ["J", 679, 27, 37, 38, 104], ["K", 710, 27, 37, 38, 104], ["L", 743, 0, 47, 48, 110],
    ["M", 773, 0, 31, 32, 110], ["N", 833, 27, 45, 46, 50], ["O", 865, 27, 45, 46, 50], ["P", 897, 27, 47, 48, 50],
    ["Q", 929, 0, 55, 56, 0],
  ];
  const balcony = [
    ["R", 769, 25, 45, 46, 38], ["S", 797, 25, 45, 46, 38], ["T", 827, 25, 47, 48, 38], ["U", 857, 25, 47, 48, 38],
    ["V", 887, 25, 49, 50, 38], ["W", 916, 25, 49, 50, 38], ["X", 945, 25, 51, 52, 38], ["Y", 975, 25, 51, 52, 38],
    ["Z", 1004, 21, 49, 50, 38], ["ZZ", 1038, 0, 57, 58, 0],
  ];
  // Rows without side aisles still belong to left/centre/right blocks on the overview: split at this angle.
  const splitAngle = { L: 0.212, M: 0.2245, Q: 0.2245, ZZ: 0.247 };
  const pitchFor = { Q: 17.2, ZZ: 15.5 };
  const AISLE = 36;
  const seats = [];
  const rowEnds = [];

  function addRow([row, radius, sideLast, lastOdd, lastEven, gap], centre, basePitch) {
    const zone = zones.find(({ rows }) => rows.includes(row));
    const pitch = pitchFor[row] || basePitch;
    const odd = [];
    const even = [];
    for (let n = lastOdd; n >= 1; n -= 2) odd.push(n); // from the middle outwards
    for (let n = lastEven; n >= 2; n -= 2) even.push(n);
    const inSide = (n) => n <= sideLast + (n % 2 ? 0 : 1);
    const middleOdd = odd.filter((n) => !inSide(n)).length;
    const middleEven = even.filter((n) => !inSide(n)).length;
    // One centre block with an uneven count is still centred on the stage.
    const shift = gap || !sideLast ? 0 : ((middleOdd - middleEven) * pitch) / 2;
    const place = (numbers, sign, middleCount) => numbers.forEach((number, index) => {
      const side = sideLast > 0 && index >= middleCount;
      const arc = sign * (gap / 2 + (index + 0.5) * pitch + (side ? AISLE : 0)) + shift;
      const angle = arc / radius;
      const part = side || (!sideLast && Math.abs(angle) > splitAngle[row]) ? (sign < 0 ? "left" : "right") : "centre";
      seats.push({
        id: row + number, row, number, zone: zone.id, tier: zone.tier, level: zone.level, part,
        block: `${zone.id}-${part}`, angle, radius,
        x: centre.x + radius * Math.sin(angle), y: centre.y + radius * Math.cos(angle),
      });
    });
    place(odd, -1, middleOdd);
    place(even, 1, middleEven);
    const mine = seats.filter((seat) => seat.row === row).sort((a, b) => a.angle - b.angle);
    [[mine[0], -1], [mine.at(-1), 1]].forEach(([seat, sign]) => {
      const angle = seat.angle + (sign * 19) / radius;
      rowEnds.push({ row, x: centre.x + radius * Math.sin(angle), y: centre.y + radius * Math.cos(angle) });
    });
  }

  const stallsCentre = { x: 567, y: 465 };
  const balconyCentre = { x: 567, y: 705 };
  stalls.forEach((row) => addRow(row, stallsCentre, 16));
  balcony.forEach((row) => addRow(row, balconyCentre, 15));

  // Expand the lists above into seat → status. Anything that is not a real seat lands in "unknown".
  const status = new Map();
  const unknown = [];
  const ids = new Set(seats.map(({ id }) => id));
  Object.entries(taken).forEach(([state, list]) => list.split(",").map((part) => part.replace(/\s/g, "").toUpperCase())
    .filter(Boolean).forEach((part) => {
      const [, row, first, lastRow, last] = part.match(/^([A-Z]+)(\d+)(?:-([A-Z]+)?(\d+))?$/) || [];
      const from = Number(first);
      const to = Number(last || first);
      if (!row || (lastRow && lastRow !== row) || from > to || (to - from) % 2) { unknown.push(part); return; }
      for (let number = from; number <= to; number += 2) {
        if (ids.has(row + number)) status.set(row + number, state);
        else unknown.push(row + number);
      }
    }));

  // Outline of each block for the zoomed-out view: along the front row, down the side, back along the last row.
  const blocks = [];
  zones.forEach((zone) => ["left", "centre", "right"].forEach((part) => {
    const id = `${zone.id}-${part}`;
    const centre = zone.level === "Balcony" ? balconyCentre : stallsCentre;
    const own = seats.filter((seat) => seat.block === id);
    const rows = zone.rows.map((row) => own.filter((seat) => seat.row === row).sort((a, b) => a.angle - b.angle))
      .filter((list) => list.length);
    const at = (radius, angle) => [centre.x + radius * Math.sin(angle), centre.y + radius * Math.cos(angle)];
    const edge = (seat, sign, offset) => at(seat.radius + offset, seat.angle + (sign * 8) / seat.radius);
    const arc = (first, last, offset) => Array.from({ length: 9 }, (_, i) => {
      const from = first.angle - 8 / first.radius;
      const to = last.angle + 8 / last.radius;
      return at(first.radius + offset, from + ((to - from) * i) / 8);
    });
    const front = rows[0];
    const back = rows.at(-1);
    const points = [
      ...arc(front[0], front.at(-1), -9),
      ...rows.map((list) => edge(list.at(-1), 1, 0)),
      ...arc(back[0], back.at(-1), 9).reverse(),
      ...rows.slice().reverse().map((list) => edge(list[0], -1, 0)),
    ];
    const xs = points.map(([x]) => x);
    const ys = points.map(([, y]) => y);
    const middle = rows[Math.floor(rows.length / 2)];
    const [labelX, labelY] = at(middle[0].radius, (middle[0].angle + middle.at(-1).angle) / 2);
    blocks.push({
      id, part, zone: zone.id, tier: zone.tier, level: zone.level, label: zone.label, count: own.length, points,
      labelX, labelY, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
    });
  }));

  const doors = [
    [1, 205, 682], [2, 929, 682], [3, 150, 872], [4, 984, 872], [5, 84, 1100], [6, 1050, 1100],
    [7, 84, 1350], [8, 1050, 1350],
  ].map(([number, x, y]) => ({ number, x, y }));

  return {
    zones, seats, blocks, rowEnds, doors, status, unknown,
    stage: "M355 695 A313 313 0 0 0 779 695 L779 590 Q567 560 355 590 Z",
    console: { x: 523, y: 1130, width: 88, height: 106 },
    bounds: { all: [30, 560, 1104, 1765], stalls: [30, 560, 1104, 1410], balcony: [80, 1335, 1054, 1765] },
  };
})();
