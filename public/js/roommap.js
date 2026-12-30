// The gym map, phone style: the room is drawn upright (long wall down the screen) in the
// tables' real colours. Two ways to show it:
//   RoomMap.open(holder, layout, options)          the whole room; tap a table; pinch and drag.
//   RoomMap.find(holder, layout, tableId, options) the whole room for a second, then it glides in
//       on one table. A small whole-room map sits beside the zoomed one, joined by a soft beam.
// Tables never shrink to fit: on a small phone the map zooms in further instead.
const RoomMap = (() => {
  const NS = "http://www.w3.org/2000/svg";
  const U = 4; // drawing units per foot
  const reduced = () => window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;

  function node(tag, attrs = {}, text) {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    if (text !== undefined) n.textContent = text;
    return n;
  }

  function textColor(hex) {
    const n = parseInt(String(hex).slice(1), 16);
    return ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114 > 150 ? "#14213d" : "#ffffff";
  }
  const isWhite = (c) => /^#f{3}(f{3})?$/i.test(String(c));

  // The room turned a quarter turn: a spot (x, y) moves to (room height - y, x).
  function geometry(layout) {
    const flat = RoomMap.flat; // wide screens (widepane.js) may draw the room as it really stands
    const H0 = layout.height;
    const turn = flat ? (x, y) => [x * U, y * U] : (x, y) => [(H0 - y) * U, x * U];
    const W = (flat ? layout.width : layout.height) * U;
    const H = (flat ? layout.height : layout.width) * U;
    const tables = {};
    for (const t of layout.tables) {
      const [cx, cy] = turn(t.x, t.y);
      const w = flat ? Math.max(t.w, 5) * U : Math.max(t.h, 8.5) * U; // turned: the table's long side runs across
      const h = flat ? Math.max(t.h, 8.5) * U : Math.max(t.w, 5) * U;
      tables[t.id] = { id: t.id, cx, cy, w, h, x: cx - w / 2, y: cy - h / 2, color: t.color, section: t.section, capacity: t.capacity };
    }
    const labels = (layout.labels || []).map((l) => {
      const [x, y] = turn(l.x, l.y);
      return { x, y, text: l.text };
    });
    return { W, H, tables, labels };
  }

  // Draws the room. options: numbers (default true), checks: Set, missing: Set, dots: {table: free places}
  function drawRoom(g, geo, options = {}) {
    const root = node("g");
    root.appendChild(node("rect", { x: 1, y: 1, width: geo.W - 2, height: geo.H - 2, rx: 10, fill: "#fff", stroke: "#c5cad3", "stroke-width": 2 }));
    for (const l of geo.labels) {
      const entrance = /entrance/i.test(l.text);
      root.appendChild(node("text", {
        x: l.x, y: l.y, ...(RoomMap.flat ? {} : { transform: `rotate(90 ${l.x} ${l.y})` }), "text-anchor": entrance ? "start" : "middle",
        "font-size": entrance ? 12 : 11, "font-weight": entrance ? 700 : 600, fill: entrance ? "#b42318" : "#5c6370",
      }, l.text));
    }
    for (const t of Object.values(geo.tables)) {
      const tg = node("g", { class: "map-table", "data-id": t.id, role: "button", tabindex: options.tap ? 0 : -1, "aria-label": `Table ${t.id}` });
      tg.appendChild(node("rect", { x: t.x, y: t.y, width: t.w, height: t.h, rx: 5, fill: t.color, ...(isWhite(t.color) ? { stroke: "#8a909c", "stroke-width": 1.5 } : {}) }));
      if (options.numbers !== false) {
        tg.appendChild(node("text", { x: t.cx, y: t.cy + 5, "text-anchor": "middle", "font-size": 14, "font-weight": 700, fill: textColor(t.color) }, t.id));
      }
      root.appendChild(tg);
      const free = options.dots ? options.dots[t.id] || 0 : 0;
      for (let i = 0; i < free; i++) root.appendChild(node("circle", { cx: t.x + 5 + i * 8, cy: t.y + t.h + 5, r: 3, fill: "#1a9e5c" }));
      if (options.checks && options.checks.has(t.id)) {
        root.appendChild(node("circle", { cx: t.x + t.w, cy: t.y, r: 7, fill: "#14213d", stroke: "#fff", "stroke-width": 1.5 }));
        root.appendChild(node("path", { d: `M${t.x + t.w - 3} ${t.y}l2.5 2.5 4.5-5`, fill: "none", stroke: "#fff", "stroke-width": 1.8 }));
      }
      if (options.missing && options.missing.has(t.id)) {
        root.appendChild(node("circle", { cx: t.x + t.w, cy: t.y, r: 7, fill: "#c81e1e", stroke: "#fff", "stroke-width": 1.5 }));
        root.appendChild(node("text", { x: t.x + t.w, y: t.y + 4, "text-anchor": "middle", "font-size": 11, "font-weight": 800, fill: "#fff" }, "!"));
      }
    }
    g.appendChild(root);
    return root;
  }

  // The picked table: its own colour, a dark ring and white edge, pulsing (still with reduced motion).
  function drawPick(g, t, big) {
    const grow = big ? 1.45 : 1;
    const w = t.w * grow;
    const h = t.h * grow;
    const ring = big ? 4 : 9;
    g.appendChild(node("rect", { class: "pi", x: t.cx - w / 2 - ring, y: t.cy - h / 2 - ring, width: w + ring * 2, height: h + ring * 2, rx: big ? 13 : 24, "stroke-width": big ? 4 : 10 }));
    const pu = node("g", { class: "pu" });
    pu.appendChild(node("rect", { x: t.cx - w / 2 - ring, y: t.cy - h / 2 - ring, width: w + ring * 2, height: h + ring * 2, rx: big ? 13 : 24 }));
    pu.appendChild(node("rect", { x: t.cx - w / 2, y: t.cy - h / 2, width: w, height: h, rx: big ? 9 : 14, fill: t.color, "stroke-width": big ? 2.5 : 9 }));
    if (big) pu.appendChild(node("text", { x: t.cx, y: t.cy + 7, "font-size": 21, fill: textColor(t.color) }, t.id));
    g.appendChild(pu);
  }

  // Pinch, drag and double-tap on an <svg>. view = {x, y, w, h} in room units; the shown
  // height always follows the box's shape. onView(view) after every change.
  function pannable(svg, geo, start, onView, fixedRatio) {
    let view = { ...start };
    const box = () => svg.getBoundingClientRect();
    // The shape of the box: fixed for the whole-room map, measured for the zoomed pane.
    const shape = () => {
      if (fixedRatio) return fixedRatio;
      const b = box();
      return b.width ? b.height / b.width : geo.H / geo.W;
    };
    const minW = 60;
    const maxW = geo.W + 40;
    function set(next) {
      const ratio = shape();
      const w = Math.min(maxW, Math.max(minW, next.w));
      const h = w * ratio;
      const pad = 20;
      const x = w >= geo.W ? (geo.W - w) / 2 : Math.min(geo.W + pad - w, Math.max(-pad, next.x));
      const y = h >= geo.H ? (geo.H - h) / 2 : Math.min(geo.H + pad - h, Math.max(-pad, next.y));
      view = { x, y, w, h };
      svg.setAttribute("viewBox", `${x} ${y} ${w} ${h}`);
      if (onView) onView(view);
    }
    let anim = 0;
    function glide(target, ms) {
      cancelAnimationFrame(anim);
      if (reduced() || !ms) return set(target);
      const from = { ...view };
      const t0 = performance.now();
      const step = (now) => {
        const k = Math.min(1, (now - t0) / ms);
        const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
        set({ x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e, w: from.w + (target.w - from.w) * e });
        if (k < 1) anim = requestAnimationFrame(step);
      };
      anim = requestAnimationFrame(step);
    }
    const point = (cx, cy) => {
      const b = box();
      return { x: view.x + ((cx - b.left) / b.width) * view.w, y: view.y + ((cy - b.top) / b.height) * view.h };
    };
    function zoomAt(f, cx, cy, ms) {
      const p = point(cx, cy);
      const w = Math.min(maxW, Math.max(minW, view.w / f));
      const r = w / view.w;
      glide({ w, x: p.x - (p.x - view.x) * r, y: p.y - (p.y - view.y) * r }, ms);
    }
    const fingers = new Map();
    let moved = 0;
    let lastTap = 0;
    svg.addEventListener("pointerdown", (e) => {
      cancelAnimationFrame(anim);
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (fingers.size === 1) moved = 0;
    });
    svg.addEventListener("pointermove", (e) => {
      const before = fingers.get(e.pointerId);
      if (!before) return;
      const b = box();
      if (fingers.size === 1) {
        const dx = e.clientX - before.x;
        const dy = e.clientY - before.y;
        moved += Math.abs(dx) + Math.abs(dy);
        // Whole room showing on a phone: one finger scrolls the page instead.
        if (svg.style.touchAction !== "none" && e.pointerType === "touch") return;
        if (moved > 6 && !svg.hasPointerCapture(e.pointerId)) svg.setPointerCapture(e.pointerId);
        set({ w: view.w, x: view.x - (dx / b.width) * view.w, y: view.y - (dy / b.height) * view.h });
        fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      } else if (fingers.size === 2) {
        const [a0, b0] = [...fingers.values()];
        const gap0 = Math.hypot(a0.x - b0.x, a0.y - b0.y);
        const mid = { x: (a0.x + b0.x) / 2, y: (a0.y + b0.y) / 2 };
        fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const [a1, b1] = [...fingers.values()];
        const gap1 = Math.hypot(a1.x - b1.x, a1.y - b1.y);
        moved += 10;
        zoomAt(gap1 / Math.max(gap0, 1), mid.x, mid.y, 0);
      }
    });
    const lift = (e) => {
      if (!fingers.delete(e.pointerId) || fingers.size) return;
      svg.dataset.dragged = moved > 6 ? "1" : "";
      setTimeout(() => (svg.dataset.dragged = ""), 60);
      if (moved <= 6 && e.type === "pointerup") {
        const now = Date.now();
        if (now - lastTap < 320) {
          zoomAt(2, e.clientX, e.clientY, 260);
          lastTap = 0;
        } else lastTap = now;
      }
    };
    svg.addEventListener("pointerup", lift);
    svg.addEventListener("pointercancel", lift);
    svg.addEventListener("wheel", (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY, 0);
    }, { passive: false });
    svg.addEventListener("gesturestart", (e) => e.preventDefault());
    set(view);
    return { set, glide, get view() { return view; } };
  }

  function wireTaps(svg, onTable) {
    if (!onTable) return;
    svg.addEventListener("click", (e) => {
      if (svg.dataset.dragged) return;
      const g = e.target.closest(".map-table");
      if (g) onTable(g.dataset.id);
    });
    svg.addEventListener("keydown", (e) => {
      const g = e.target.closest && e.target.closest(".map-table");
      if (g && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        onTable(g.dataset.id);
      }
    });
  }

  // The whole room at the holder's width. It keeps its width and runs off the bottom on a
  // small phone (the page scrolls). options: onTable, checks, missing, dots, pick (a table id).
  function open(holder, layout, options = {}) {
    const geo = geometry(layout);
    holder.innerHTML = "";
    holder.classList.add("mapbox");
    const svg = node("svg", { viewBox: `0 0 ${geo.W} ${geo.H}`, role: "group", "aria-label": "Map of the gym" });
    holder.appendChild(svg);
    drawRoom(svg, geo, { ...options, tap: Boolean(options.onTable) });
    if (options.pick && geo.tables[options.pick]) drawPick(svg, geo.tables[options.pick], true);
    svg.style.aspectRatio = `${geo.W} / ${geo.H}`;
    const pan = pannable(svg, geo, { x: 0, y: 0, w: geo.W }, (v) => {
      svg.style.touchAction = v.w < geo.W - 1 ? "none" : "pan-y";
    }, geo.H / geo.W);
    wireTaps(svg, options.onTable);
    return { svg, geo, pan };
  }

  // One table, found. options.height: the space available (px); options.least: the smallest
  // the map may get (220 px unless said); options.onMini: makes the small map a button.
  // Re-call on resize.
  function find(holder, layout, tableId, options = {}) {
    const geo = geometry(layout);
    const t = geo.tables[tableId];
    holder.innerHTML = "";
    if (!t) {
      return open(holder, layout, options);
    }
    const cw = holder.clientWidth || 360;
    const ch = Math.max(options.least || 220, Math.round(options.height || cw * 1.15));
    const miniW = Math.round(Math.min(cw * 0.36, (ch * geo.W) / geo.H));
    const miniH = Math.round((miniW * geo.H) / geo.W);
    const miniTop = Math.round((ch - miniH) / 2);
    const gap = 20;
    const zl = miniW + gap;
    const zw = cw - zl;
    const wrap = document.createElement("div");
    wrap.className = "lk2 wide";
    wrap.style.width = cw + "px";
    wrap.style.height = ch + "px";
    holder.appendChild(wrap);

    const mini = node("svg", { class: "mi", width: miniW, height: miniH, viewBox: `0 0 ${geo.W} ${geo.H}`, "aria-hidden": "true" });
    mini.style.top = miniTop + "px";
    drawRoom(mini, geo, { numbers: false });
    drawPick(mini, t, false);
    // With options.onMini the small map is a button for the whole room (a corner mark shows it).
    let miniTap = null;
    if (options.onMini) {
      miniTap = document.createElement("button");
      miniTap.type = "button";
      miniTap.className = "mt";
      miniTap.setAttribute("aria-label", "Whole map");
      miniTap.style.top = miniTop - 8 + "px";
      miniTap.style.width = miniW + 16 + "px";
      miniTap.style.height = miniH + 16 + "px";
      miniTap.innerHTML = '<svg class="ex" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M10 20H4v-6M20 4l-6.5 6.5M4 20l6.5-6.5"/></svg>';
      miniTap.addEventListener("click", options.onMini);
    }

    const zoomBox = document.createElement("div");
    zoomBox.className = "zm";
    zoomBox.style.left = zl + "px";
    zoomBox.style.width = zw + "px";
    const zsvg = node("svg", { role: "group", "aria-label": `Map, zoomed in on table ${tableId}` });
    zoomBox.appendChild(zsvg);
    drawRoom(zsvg, geo, { tap: Boolean(options.onTable) });
    drawPick(zsvg, t, true);

    const beam = node("svg", { class: "bm", width: cw, height: ch, "aria-hidden": "true" });
    const cone = node("path");
    const veil = node("path", { class: "o" });
    const frame = node("rect", { rx: 4 });
    beam.append(cone, veil, frame);
    wrap.append(mini, zoomBox, beam);
    if (miniTap) wrap.append(miniTap);

    // Readable numbers: about 2.1 screen pixels per drawing unit, never less.
    const scale = 2.1;
    const target = { w: (zw - 5) / scale, x: 0, y: 0 };
    const th = ((ch - 5) / scale);
    target.x = t.cx - target.w / 2;
    target.y = t.cy - th / 2;
    const k = miniW / geo.W;
    function drawBeam(v) {
      const x = Math.max(0, v.x) * k;
      const y = miniTop + Math.max(0, v.y) * k;
      const x2 = Math.min(geo.W, v.x + v.w) * k;
      const y2 = miniTop + Math.min(geo.H, v.y + v.h) * k;
      cone.setAttribute("d", `M${x2} ${y}L${zl} 2V${ch - 2}L${x2} ${y2}Z`);
      veil.setAttribute("d", `M0 ${miniTop}h${miniW}v${miniH}H0zM${x} ${y}V${y2}H${x2}V${y}z`);
      frame.setAttribute("x", x);
      frame.setAttribute("y", y);
      frame.setAttribute("width", Math.max(2, x2 - x));
      frame.setAttribute("height", Math.max(2, y2 - y));
    }
    const pan = pannable(zsvg, geo, { x: -8, y: (geo.H - (geo.W + 16) * (ch / zw)) / 2, w: geo.W + 16 }, drawBeam);
    zsvg.style.touchAction = "none";
    wireTaps(zsvg, options.onTable);
    const go = () => {
      pan.glide(target, 750);
      setTimeout(() => wrap.classList.remove("wide"), reduced() ? 0 : 500);
    };
    if (reduced() || options.instant) go();
    else setTimeout(go, 1000);
    return { geo, pan };
  }

  const api = { open, find, geometry, flat: false };
  return api;
})();
