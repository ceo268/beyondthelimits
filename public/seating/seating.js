"use strict";

// Interactive, view-only seat map. Zoomed out: coloured blocks. Zoomed in: numbered seats.
// Seat positions come from layout.js; pass names and prices from /js/content.js.
(() => {
  const $ = (selector) => document.querySelector(selector);
  const map = $("#seat-map");
  const world = $("#seat-world");
  const hint = $("#seat-hint");
  const card = $("#seat-card");
  const SVG = "http://www.w3.org/2000/svg";
  const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
  const passes = Object.fromEntries(CONTENT.passes.tiers.map(({ variant, title, price }) => [variant, { title, price }]));
  const { seats, blocks, zones, rowEnds, doors, bounds } = SEATING;
  // Design preview, on this computer only: made-up blocked seats, marked "(sample)" when tapped, never shown on the live site.
  const SAMPLE = { vip: 25, premium: 60, standard: 65 };
  const isLocal = ["localhost", "127.0.0.1"].includes(location.hostname);
  const isSample = isLocal && SEATING.status.size === 0;
  const status = isSample ? sampleStatus() : SEATING.status;
  const statusNames = { booked: "Blocked", reserved: "Reserved" };
  const partNames = { left: "Left", centre: "Centre", right: "Right" };
  const SEATS_AT = 0.95; // zoom level where blocks turn into seats
  const NUMBERS_AT = 1.2;
  const MAX_ZOOM = 4;
  const view = { k: 1, x: 0, y: 0 };
  const seatById = new Map(seats.map((seat) => [seat.id, seat]));
  const seatNodes = new Map();
  const blockNodes = new Map();
  let level = "all";
  let minZoom = 0.2;
  let moved = false; // false while the map is still showing a whole level, so resizing can refit it
  let selected = null;
  let animation = 0;

  // Groups of 2–4 neighbouring seats, the same every time the page loads.
  function sampleStatus() {
    const result = new Map();
    let seed = 2027;
    const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    Object.entries(SAMPLE).forEach(([tier, target]) => {
      const pool = seats.filter((seat) => seat.tier === tier);
      let left = target;
      while (left > 0) {
        const first = pool[Math.floor(random() * pool.length)];
        const group = Math.min(left, 2 + Math.floor(random() * 3));
        for (let i = 0; i < group; i += 1) {
          const seat = pool.find(({ id }) => id === first.row + (first.number + i * 2));
          if (seat && !result.has(seat.id)) { result.set(seat.id, "booked"); left -= 1; }
        }
      }
    });
    return result;
  }

  function showLegend() {
    const states = new Set(status.values());
    document.querySelectorAll("#seat-legend [data-status]").forEach((item) => { item.hidden = !states.has(item.dataset.status); });
    if (SEATING.unknown.length) console.warn("Not seats in this hall:", SEATING.unknown.join(", "));
  }

  function make(tag, attributes = {}, text) {
    const node = document.createElementNS(SVG, tag);
    Object.entries(attributes).forEach(([name, value]) => node.setAttribute(name, value));
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function draw() {
    world.append(make("path", { class: "map-stage", d: SEATING.stage }), make("text", { class: "map-stage-label", x: 567, y: 665 }, "STAGE"));
    world.append(make("rect", { class: "map-console", rx: 4, ...SEATING.console }));
    world.append(make("text", { class: "map-level", x: 567, y: 1436 }, "BALCONY"));
    doors.forEach(({ number, x, y }) => world.append(make("text", { class: "map-door", x, y }, `Door ${number}`)));

    const seatLayer = make("g", { class: "map-seats", "aria-hidden": "true" });
    seats.forEach((seat) => {
      const group = make("g", {
        class: "seat", "data-tier": seat.tier, ...(status.has(seat.id) ? { "data-status": status.get(seat.id) } : {}),
        transform: `translate(${seat.x.toFixed(1)} ${seat.y.toFixed(1)}) rotate(${(-seat.angle * 180 / Math.PI).toFixed(1)})`,
      });
      group.append(make("rect", { x: -6.4, y: -6.4, width: 12.8, height: 12.8, rx: 3.2 }), make("text", { y: 2.2 }, seat.number));
      seatNodes.set(seat.id, group);
      seatLayer.append(group);
    });
    rowEnds.forEach(({ row, x, y }) => seatLayer.append(make("text", { class: "map-row", x: x.toFixed(1), y: (y + 3).toFixed(1) }, row)));
    world.append(seatLayer);

    const blockLayer = make("g", { class: "map-blocks" });
    blocks.forEach((block) => {
      const name = `${passes[block.tier].title}, ${block.level}, rows ${block.label}, ${partNames[block.part]}`;
      const group = make("g", { class: "block", "data-tier": block.tier, "data-block": block.id, role: "button", tabindex: "0", "aria-label": `${name}, ${block.count} seats. Zoom in.` });
      group.append(
        make("polygon", { points: block.points.map((point) => point.map((n) => n.toFixed(1)).join(",")).join(" ") }),
        make("text", { class: "block-name", x: block.labelX.toFixed(1), y: (block.labelY - 3).toFixed(1) }, block.label),
        make("text", { class: "block-price", x: block.labelX.toFixed(1), y: (block.labelY + 20).toFixed(1) }, money.format(passes[block.tier].price)),
      );
      group.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        openBlock(block);
      });
      blockNodes.set(block.id, group);
      blockLayer.append(group);
    });
    world.append(blockLayer);
  }

  function size() {
    const { width, height } = map.getBoundingClientRect();
    return { width, height };
  }

  function apply() {
    const { width, height } = size();
    view.k = Math.min(MAX_ZOOM, Math.max(minZoom, view.k));
    // Keep the middle of the screen inside the hall, so it can't be dragged out of sight.
    const [left, top, right, bottom] = bounds.all;
    view.x = Math.min(width / 2 - left * view.k, Math.max(width / 2 - right * view.k, view.x));
    view.y = Math.min(height / 2 - top * view.k, Math.max(height / 2 - bottom * view.k, view.y));
    world.setAttribute("transform", `translate(${view.x} ${view.y}) scale(${view.k})`);
    const showSeats = view.k >= SEATS_AT;
    map.classList.toggle("show-seats", showSeats);
    map.classList.toggle("show-numbers", view.k >= NUMBERS_AT);
    blockNodes.forEach((node) => node.setAttribute("tabindex", showSeats ? "-1" : "0"));
    hint.textContent = showSeats ? "Tap a seat for details" : "Tap a block to see its seats";
  }

  function frame([left, top, right, bottom], padding, smallest = 0) {
    const { width, height } = size();
    const k = Math.min(MAX_ZOOM, Math.max(smallest,
      Math.min((width - padding * 2) / (right - left), (height - padding * 2) / (bottom - top))));
    return { k, x: width / 2 - ((left + right) / 2) * k, y: height / 2 - ((top + bottom) / 2) * k };
  }

  function go(target) {
    cancelAnimationFrame(animation);
    const from = { ...view };
    const { width, height } = size();
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      Object.assign(view, target);
      apply();
      return;
    }
    // Move between the map points at the middle of the screen, so zooming doesn't swing sideways.
    const centre = (v) => ({ x: (width / 2 - v.x) / v.k, y: (height / 2 - v.y) / v.k });
    const a = centre(from);
    const b = centre(target);
    const began = performance.now();
    const step = (now) => {
      const t = Math.min(1, Math.max(0, (now - began) / 380));
      const ease = 1 - (1 - t) ** 3;
      const k = from.k * (target.k / from.k) ** ease;
      view.k = k;
      view.x = width / 2 - (a.x + (b.x - a.x) * ease) * k;
      view.y = height / 2 - (a.y + (b.y - a.y) * ease) * k;
      apply();
      if (t < 1) animation = requestAnimationFrame(step);
    };
    animation = requestAnimationFrame(step);
  }

  function pressLevel(name) {
    document.querySelectorAll("[data-level]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.level === name)));
  }

  function showLevel(name, animate = true) {
    level = name;
    moved = false;
    pressLevel(name);
    minZoom = frame(bounds.all, 14).k * 0.9;
    const target = frame(bounds[name], 14);
    if (animate) go(target);
    else { Object.assign(view, target); apply(); }
  }

  function openBlock(block) {
    moved = true;
    go(frame(block.box, 34, NUMBERS_AT + 0.1));
  }

  function zoomAt(factor, px, py) {
    cancelAnimationFrame(animation);
    moved = true;
    const k = Math.min(MAX_ZOOM, Math.max(minZoom, view.k * factor));
    view.x = px - ((px - view.x) * k) / view.k;
    view.y = py - ((py - view.y) * k) / view.k;
    view.k = k;
    apply();
  }

  function select(seat) {
    if (selected) seatNodes.get(selected.id).classList.remove("is-selected");
    selected = seat;
    card.hidden = !seat;
    if (!seat) return;
    const node = seatNodes.get(seat.id);
    node.classList.add("is-selected");
    card.dataset.tier = seat.tier;
    $("#seat-card-id").textContent = seat.id;
    $("#seat-card-tier").textContent = passes[seat.tier].title;
    $("#seat-card-place").textContent = `${seat.level} · Row ${seat.row} · Seat ${seat.number} · ${partNames[seat.part]}`;
    const state = status.get(seat.id);
    $("#seat-card-price").textContent = state ? statusNames[state] + (isSample ? " (sample)" : "") : money.format(passes[seat.tier].price);
  }

  function setTier(tier) {
    const next = map.dataset.filter === tier ? "" : tier;
    map.dataset.filter = next;
    document.querySelectorAll("[data-tier-filter]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.tierFilter === next)));
  }

  // Dragging, pinching and tapping. Pointers are only captured once a drag starts, so taps stay simple.
  const pointers = new Map();
  let start = null;
  let dragging = false;
  let pinch = null;
  const local = (event) => {
    const box = map.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  const pinchState = () => {
    const [a, b] = [...pointers.values()];
    return { distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };

  map.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || pointers.size >= 2) return;
    cancelAnimationFrame(animation);
    const point = local(event);
    pointers.set(event.pointerId, point);
    if (pointers.size === 1) {
      start = { ...point, target: event.target };
      dragging = false;
    } else {
      dragging = true;
      pinch = pinchState();
      pointers.forEach((_, id) => map.setPointerCapture(id));
    }
  });
  map.addEventListener("pointermove", (event) => {
    const before = pointers.get(event.pointerId);
    if (!before) return;
    const point = local(event);
    if (pointers.size === 2) {
      pointers.set(event.pointerId, point);
      const next = pinchState();
      view.x += next.x - pinch.x;
      view.y += next.y - pinch.y;
      zoomAt(next.distance / pinch.distance, next.x, next.y);
      pinch = next;
      return;
    }
    if (!dragging) {
      if (Math.hypot(point.x - start.x, point.y - start.y) < 7) return;
      dragging = true;
      moved = true;
      map.setPointerCapture(event.pointerId);
      map.classList.add("is-dragging");
    }
    view.x += point.x - before.x;
    view.y += point.y - before.y;
    pointers.set(event.pointerId, point);
    apply();
  });
  function release(event, cancelled) {
    if (!pointers.delete(event.pointerId)) return;
    pinch = null;
    if (pointers.size) return;
    map.classList.remove("is-dragging");
    if (!dragging && !cancelled) tap(local(event), start.target);
  }
  map.addEventListener("pointerup", (event) => release(event, false));
  map.addEventListener("pointercancel", (event) => release(event, true));
  // A mouse that leaves before a drag starts would otherwise stay "pressed".
  map.addEventListener("pointerleave", (event) => { if (!dragging) release(event, true); });

  function tap(point, target) {
    if (!map.classList.contains("show-seats")) {
      const id = target.closest?.("[data-block]")?.dataset.block;
      if (id) openBlock(blocks.find((block) => block.id === id));
      return;
    }
    // Pick the nearest seat, so small seats are easy to tap.
    const x = (point.x - view.x) / view.k;
    const y = (point.y - view.y) / view.k;
    let best = null;
    let distance = 13;
    seats.forEach((seat) => {
      const d = Math.hypot(seat.x - x, seat.y - y);
      if (d < distance && (!map.dataset.filter || map.dataset.filter === seat.tier)) { best = seat; distance = d; }
    });
    select(best && best !== selected ? best : null);
  }

  map.addEventListener("wheel", (event) => {
    event.preventDefault();
    const point = local(event);
    const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
    zoomAt(Math.exp(-Math.max(-120, Math.min(120, delta)) * 0.0022), point.x, point.y);
  }, { passive: false });

  document.querySelectorAll("[data-zoom]").forEach((button) => button.addEventListener("click", () => {
    const { width, height } = size();
    if (button.dataset.zoom === "reset") showLevel("all");
    else zoomAt(button.dataset.zoom === "in" ? 1.5 : 1 / 1.5, width / 2, height / 2);
  }));
  document.querySelectorAll("[data-level]").forEach((button) => button.addEventListener("click", () => showLevel(button.dataset.level)));
  $("#seat-card-close").addEventListener("click", () => select(null));
  addEventListener("keydown", (event) => { if (event.key === "Escape") select(null); });

  $("#seat-find").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = $("#seat-query");
    const seat = seatById.get(input.value.toUpperCase().replace(/[^A-Z0-9]/g, ""));
    input.setCustomValidity(seat ? "" : "No such seat. Try a row and number, like C12.");
    if (!seat) { input.reportValidity(); return; }
    input.blur();
    if (map.dataset.filter && map.dataset.filter !== seat.tier) setTier(map.dataset.filter);
    moved = true;
    select(seat);
    const { width, height } = size();
    go({ k: 2, x: width / 2 - seat.x * 2, y: height / 2 - seat.y * 2 });
  });
  $("#seat-query").addEventListener("input", (event) => event.target.setCustomValidity(""));

  ["vip", "premium", "standard"].forEach((tier) => {
    const total = seats.filter((seat) => seat.tier === tier).length;
    if (!total) return;
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.tierFilter = tier;
    button.dataset.tier = tier;
    button.setAttribute("aria-pressed", "false");
    const name = document.createElement("strong");
    name.textContent = passes[tier].title.replace(" Pass", "");
    const details = document.createElement("span");
    const rows = zones.filter((zone) => zone.tier === tier).map(({ label }) => label).join(", ");
    details.textContent = `${money.format(passes[tier].price)} · ${rows}`;
    button.append(name, details);
    button.addEventListener("click", () => setTier(tier));
    $("#seat-tiers").append(button);
  });

  showLegend();
  draw();
  showLevel("all", false);
  // Links on the pass cards open the map with that pass highlighted, e.g. /seating/?pass=vip
  const linkedPass = new URLSearchParams(location.search).get("pass");
  if (zones.some((zone) => zone.tier === linkedPass)) setTier(linkedPass);
  // Rotating or resizing keeps whatever is in the middle of the screen in the middle.
  let last = size();
  new ResizeObserver(() => {
    const next = size();
    cancelAnimationFrame(animation);
    if (moved) {
      view.x += (next.width - last.width) / 2;
      view.y += (next.height - last.height) / 2;
      minZoom = frame(bounds.all, 14).k * 0.9;
      apply();
    } else {
      showLevel(level, false);
    }
    last = next;
  }).observe(map);
})();
