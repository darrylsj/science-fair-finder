// Shared helpers for the judge page and the admin page.
// Everything hangs off one global object called SFF (Science Fair Finder).

const SFF = (() => {
  const SVG = "http://www.w3.org/2000/svg";
  const CODE_KEY = "sff-access-code";
  const EVENT_KEY = "sff-event";

  // ---------- small utilities ----------

  function $(selector) {
    return document.querySelector(selector);
  }

  function el(tag, attrs = {}, text) {
    const node = document.createElementNS(SVG, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function remember(key, value) {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch {
      // private browsing: fine, we just won't remember
    }
  }

  function recall(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  // "José  O'Neil" -> "jose o'neil" so searches are forgiving.
  function normalize(text) {
    return String(text || "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
  }

  // Partial search. Every word typed must match the scholar somewhere:
  // the start of their project number, any part of their name, or any part of the project title.
  // "zor", "wood", "112", "solar ov", "table 45" and a bracket like "7-2" all work.
  function search(students, query) {
    let text = normalize(query).replace(/#/g, "").replace(/\bbracket\b/g, " ").replace(/\s+/g, " ").trim();
    let tableWanted = null;
    const tableMatch = text.match(/\b(?:table|tbl)\s*(\w+)/);
    if (tableMatch) {
      tableWanted = tableMatch[1];
      text = text.replace(tableMatch[0], " ");
    }
    const words = text.split(" ").filter(Boolean);
    if (words.length === 0 && !tableWanted) return [];
    const scored = [];
    for (const s of students) {
      if (tableWanted && String(s.table || "") !== tableWanted) continue;
      const name = normalize(s.name);
      const title = normalize(s.title);
      const number = normalize(s.number);
      const bracket = normalize(s.bracket);
      const digits = number.replace(/\D/g, "").replace(/^0+/, ""); // "hyp-0104" -> "104"
      let score = 0;
      let ok = true;
      for (const word of words) {
        if (bracket && bracket === word) score += 7;
        else if (number && number === word) score += 6;
        else if (digits && /^\d+$/.test(word) && digits === word.replace(/^0+/, "")) score += 5;
        else if (number && (number.startsWith(word) || number.replace(/[^a-z0-9]/g, "").startsWith(word.replace(/[^a-z0-9]/g, "")))) score += 4;
        else if (digits && /^\d+$/.test(word) && digits.startsWith(word.replace(/^0+/, ""))) score += 3.5;
        else if (name.split(" ").some((part) => part.startsWith(word))) score += 3;
        else if (name.includes(word)) score += 2;
        else if (title.includes(word)) score += 1;
        else {
          ok = false;
          break;
        }
      }
      if (ok) scored.push([score, s]);
    }
    scored.sort((a, b) => b[0] - a[0] || a[1].name.localeCompare(b[1].name));
    return scored.map((pair) => pair[1]);
  }

  // If what was typed is exactly a judging bracket ("7-2" or "bracket 7-2"), returns that bracket.
  function bracketIn(students, query) {
    const text = normalize(query).replace(/\bbracket\b/g, "").trim();
    return text && students.some((s) => normalize(s.bracket) === text) ? students.find((s) => normalize(s.bracket) === text).bracket : null;
  }

  // Every bracket on the roster, in order: 3-1, 3-2, ... 10-4.
  function bracketList(students) {
    return [...new Set(students.map((s) => s.bracket).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }

  // Where a scholar is right now, in the words shown on the little coloured chips.
  //   here   - arrived, at their table
  //   absent - not coming (only judges and the desk are told)
  //   ""     - not arrived yet (they may already have a table in the seating plan)
  function chipFor(s) {
    if (s.status === "absent") return { text: "Absent", kind: "absent" };
    if (s.status === "here") return { text: s.table ? "Table " + s.table : "Here, no table", kind: s.table ? "" : "wait" };
    return { text: s.table ? "Table " + s.table : "Not here yet", note: s.table ? "not here yet" : "", kind: "wait" };
  }

  // Builds the chip itself: the main words, with an optional small second line.
  function chip(where) {
    const node = document.createElement("span");
    node.className = "chip " + where.kind;
    node.textContent = where.text;
    if (where.note) {
      const small = document.createElement("small");
      small.textContent = where.note;
      node.appendChild(small);
    }
    return node;
  }

  // Makes a list row behave like a button for keyboards and screen readers.
  function asButton(row, onPress) {
    row.setAttribute("role", "button");
    row.tabIndex = 0;
    row.addEventListener("click", onPress);
    row.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      onPress();
    });
  }

  // A short message at the bottom of the screen. Pass action = { label, onPress } to add a button (like Undo).
  function toast(message, ms = 2600, action) {
    document.querySelectorAll(".toast").forEach((t) => t.remove());
    const box = document.createElement("div");
    box.className = "toast";
    box.setAttribute("role", "status"); // read out by screen readers
    box.appendChild(document.createTextNode(message));
    if (action) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = action.label;
      button.addEventListener("click", () => {
        box.remove();
        action.onPress();
      });
      box.appendChild(button);
    }
    document.body.appendChild(box);
    setTimeout(() => box.remove(), ms);
  }

  // ---------- working without a connection ----------

  // Saves the pages on the phone so the finder still opens if the gym Wi-Fi drops (see /sw.js).
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});

  // The last scholar list this phone downloaded, kept so it can be shown while offline.
  function saveRoster(key, students) {
    remember("sff-roster-" + key, JSON.stringify({ at: Date.now(), students }));
  }
  function savedRoster(key) {
    try {
      return JSON.parse(recall("sff-roster-" + key) || "null");
    } catch {
      return null;
    }
  }
  function forgetRosters() {
    try {
      Object.keys(localStorage).filter((k) => k.startsWith("sff-roster-")).forEach((k) => localStorage.removeItem(k));
    } catch {
      // private browsing: nothing was saved
    }
  }
  function clock(ms) {
    return new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }

  // ---------- access code ----------

  // A link like https://site/#code=abc signs the judge in. The part after # never
  // leaves the phone, and we wipe it from the address bar right away.
  function codeFromLink() {
    const match = location.hash.match(/code=([^&]+)/);
    if (!match) return null;
    history.replaceState(null, "", location.pathname + location.search);
    return decodeURIComponent(match[1]);
  }

  let accessCode = null;

  // A random id for this phone or tablet, so "judged" marks belong to one judge without any sign-up.
  let deviceId = recall("sff-device");
  if (!deviceId) {
    deviceId = Math.random().toString(36).slice(2) + Date.now().toString(36);
    remember("sff-device", deviceId);
  }

  async function api(path, options = {}) {
    let response;
    try {
      response = await fetch("/api" + path, {
      method: options.method || "GET",
      headers: {
        "x-access-code": accessCode || "",
        "x-device-id": deviceId,
        ...(options.body ? { "content-type": "application/json" } : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    } catch {
      throw new Error("No connection"); // no status code = the phone could not reach the server
    }
    let data = {};
    try {
      data = await response.json();
    } catch {
      // not JSON; leave empty
    }
    if (!response.ok) {
      const error = new Error(data.error || "Something went wrong (" + response.status + ")");
      error.status = response.status;
      throw error;
    }
    return data;
  }

  async function login(code) {
    accessCode = code.trim();
    const result = await api("/login", { method: "POST", body: {} });
    remember(CODE_KEY, accessCode);
    return result; // { role, demo }
  }

  function logout() {
    accessCode = null;
    remember(CODE_KEY, null);
    forgetRosters();
  }

  function savedCode() {
    return codeFromLink() || recall(CODE_KEY);
  }

  // ---------- events and layouts ----------

  async function loadEvents(selectNode) {
    const events = await (await fetch("/layouts/index.json")).json();
    const saved = recall(EVENT_KEY);
    const start = events.find((e) => e.id === saved) || events.find((e) => e.default) || events[0];
    selectNode.innerHTML = "";
    for (const event of events) {
      const option = document.createElement("option");
      option.value = event.id;
      // Phones get just the year so the header stays on one line.
      option.textContent = window.innerWidth < 600 ? event.id : event.name;
      selectNode.appendChild(option);
    }
    selectNode.value = start.id;
    selectNode.addEventListener("change", () => remember(EVENT_KEY, selectNode.value));
    return start.id;
  }

  async function loadLayout(eventId) {
    return (await fetch(`/layouts/${eventId}.json`)).json();
  }

  // ---------- live updates ----------

  // Calls onChange(eventId) whenever the server says the roster changed.
  // Falls back to checking once a minute if the live connection is down.
  function live(onChange, onStatus) {
    let socket = null;
    let retryMs = 1000;
    let pingTimer = null;

    function connect() {
      if (socket && socket.readyState <= 1) return;
      const scheme = location.protocol === "https:" ? "wss:" : "ws:";
      socket = new WebSocket(`${scheme}//${location.host}/api/ws`);
      socket.onopen = () => {
        retryMs = 1000;
        onStatus(true);
        clearInterval(pingTimer);
        pingTimer = setInterval(() => socket.readyState === 1 && socket.send("ping"), 30000);
      };
      socket.onmessage = (message) => {
        if (message.data === "pong") return;
        try {
          const data = JSON.parse(message.data);
          // Small random delay so 130 phones do not all ask at the same instant.
          if (data.type === "changed") setTimeout(() => onChange(data.event), Math.random() * 1200);
        } catch {
          // ignore anything unexpected
        }
      };
      socket.onclose = () => {
        onStatus(false);
        clearInterval(pingTimer);
        if (!document.hidden) setTimeout(connect, retryMs);
        retryMs = Math.min(retryMs * 2, 20000);
      };
      socket.onerror = () => socket.close();
    }

    window.addEventListener("online", () => {
      connect();
      onChange(null);
    });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) {
        connect();
        onChange(null); // screen just woke up: refresh in case we missed something
      }
    });
    setInterval(() => {
      if (!document.hidden && (!socket || socket.readyState !== 1)) onChange(null);
    }, 60000);
    connect();
  }

  // ---------- the map ----------

  function textColorFor(hex) {
    const n = parseInt(hex.slice(1), 16);
    const brightness = ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114;
    return brightness > 150 ? "#14213d" : "#ffffff";
  }

  // Phones held upright get the room turned a quarter turn, so the long wall runs down
  // the screen and every table is about 50% bigger. Turn the phone sideways for the poster view.
  function portraitPhone() {
    return window.innerWidth < 600 && window.innerHeight > window.innerWidth;
  }

  // Returns a copy of a layout turned a quarter turn clockwise.
  // A spot (x, y) moves to (room height - y, x): the old left wall becomes the top wall.
  function turnLayout(layout) {
    const H = layout.height;
    const spot = (x, y) => [Math.round((H - y) * 10) / 10, x];
    return {
      ...layout,
      turned: true,
      width: layout.height,
      height: layout.width,
      tables: layout.tables.map((t) => {
        const [x, y] = spot(t.x, t.y);
        return { ...t, x, y, w: t.h, h: t.w };
      }),
      labels: (layout.labels || []).map((label) => {
        const [x, y] = spot(label.x, label.y);
        return { ...label, x, y };
      }),
      desks: (layout.desks || []).map((desk) => {
        const [x, y] = spot(desk.x, desk.y);
        return { ...desk, x, y, w: desk.h, h: desk.w };
      }),
      doors: (layout.doors || []).map((door) => ({ side: door.side === "left" ? "top" : "bottom", at: H - door.at })),
      lines: (layout.lines || []).map(([x1, y1, x2, y2, color]) => [...spot(x1, y1), ...spot(x2, y2), color]),
    };
  }

  // Draws the room into `holder` and returns helpers to highlight tables.
  // options.turn: true draws the quarter-turned phone version.
  // options.onTable(tableId) is called when someone taps a table.
  function drawMap(holder, originalLayout, options = {}) {
    const layout = options.turn ? turnLayout(originalLayout) : originalLayout;
    const W = layout.width;
    const H = layout.height;
    const svg = el("svg", { viewBox: `-1.5 -1.5 ${W + 3} ${H + 3}`, role: "group", "aria-label": "Map of project tables" });
    svg.appendChild(el("rect", { x: 0, y: 0, width: W, height: H, fill: "#ffffff", stroke: "#2b2f36", "stroke-width": 0.35 }));

    for (const [x1, y1, x2, y2, color] of layout.lines || []) {
      svg.appendChild(el("line", { x1, y1, x2, y2, stroke: color, "stroke-width": 0.5, "stroke-linecap": "round", opacity: 0.8 }));
    }
    for (const door of layout.doors || []) {
      // A dotted half-circle on the wall, with a gap in the wall line.
      const along = door.side === "top" || door.side === "bottom"; // door sits on a horizontal wall
      const wall = door.side === "left" || door.side === "top" ? 0 : along ? H : W;
      const into = wall === 0 ? 3 : -3; // which way the door swings into the room
      const sweep = (door.side === "left" || door.side === "bottom") ? 1 : 0;
      const a = door.at - 3;
      const b = door.at + 3;
      const d = along
        ? `M ${a} ${wall} A 3 3 0 0 ${sweep} ${door.at} ${wall + into} A 3 3 0 0 ${sweep} ${b} ${wall}`
        : `M ${wall} ${a} A 3 3 0 0 ${sweep} ${wall + into} ${door.at} A 3 3 0 0 ${sweep} ${wall} ${b}`;
      svg.appendChild(el("path", { d, fill: "none", stroke: "#8a93a3", "stroke-width": 0.25, "stroke-dasharray": "0.5 0.4" }));
      svg.appendChild(el("line", along ? { x1: a, y1: wall, x2: b, y2: wall, stroke: "#ffffff", "stroke-width": 0.6 } : { x1: wall, y1: a, x2: wall, y2: b, stroke: "#ffffff", "stroke-width": 0.6 }));
    }
    for (const desk of layout.desks || []) {
      svg.appendChild(el("rect", { x: desk.x - desk.w / 2, y: desk.y - desk.h / 2, width: desk.w, height: desk.h, rx: 0.3, fill: "#e3e6ea", stroke: "#6b7280", "stroke-width": 0.15 }));
      if (!desk.text) continue;
      if (layout.turned) {
        // Turned map: write the name down the side of the desk.
        const x = desk.x - desk.w / 2 - 2.6;
        svg.appendChild(el("text", { x, y: desk.y, "text-anchor": "middle", "font-size": 1.9, fill: "#14213d", transform: `rotate(90 ${x} ${desk.y})` }, desk.text));
      } else {
        svg.appendChild(el("text", { x: desk.x, y: desk.y + desk.h / 2 + 2.3, "text-anchor": "middle", "font-size": 1.9, fill: "#14213d" }, desk.text));
      }
    }
    for (const label of layout.labels || []) {
      const attrs = { x: label.x, y: label.y, "text-anchor": "middle", "font-size": label.size || 2.6, "font-weight": 600, fill: label.color || "#14213d" };
      if (layout.turned) attrs.transform = `rotate(90 ${label.x} ${label.y})`; // area names read down the page
      svg.appendChild(el("text", attrs, label.text));
    }

    const groups = {};
    for (const t of layout.tables) {
      // Tables are drawn a little fatter than real life so the numbers are readable on a phone.
      // Maps with board spots keep them slimmer, to leave room for the little squares beside them.
      const upright = t.h >= t.w;
      const fat = layout.slots ? 4.3 : 5.6;
      const w = upright ? Math.max(t.w, fat) : t.w;
      const h = upright ? t.h : Math.max(t.h, layout.slots ? 4.3 : 5.2);
      const g = el("g", { class: "map-table", "data-id": t.id, tabindex: 0, role: "button", "aria-label": `Table ${t.id}, ${t.section}` });
      g.appendChild(el("title", {}, `Table ${t.id} - ${t.section}`));
      g.appendChild(el("rect", { class: "body", x: t.x - w / 2, y: t.y - h / 2, width: w, height: h, rx: 0.8, fill: t.color }));
      g.appendChild(el("text", { x: t.x, y: t.y + (layout.slots ? 1.2 : 1.35), "text-anchor": "middle", "font-size": layout.slots ? 3.3 : 3.7, fill: textColorFor(t.color) }, t.id));
      // One small square per display board, like the committee's drawing. They are lettered
      // A, B (first pair) then C, D (second pair), left before right as the drawing is printed.
      const spots = {};
      if (layout.slots) {
        const places = t.capacity >= 3 ? [[-1, -1], [1, -1], [-1, 1], [1, 1]] : t.capacity === 2 ? [[-1, 0], [1, 0]] : [[-1, -1]];
        places.slice(0, t.capacity).forEach(([side, end], i) => {
          // Worked out for an upright table, then turned with the map if the map is turned.
          let dx = side * ((upright ? w : h) / 2 + 0.82);
          let dy = end * (upright ? h : w) * 0.23;
          if (!upright) [dx, dy] = [-dy, dx];
          const letter = "ABCD"[i];
          const box = el("rect", { class: "spot", x: t.x + dx - 0.65, y: t.y + dy - 0.65, width: 1.3, height: 1.3, rx: 0.2, fill: t.color });
          g.appendChild(box);
          spots[letter] = { box, x: t.x + dx, y: t.y + dy };
        });
      }
      g.addEventListener("click", (e) => {
        if (justDragged) return;
        // On a phone showing the whole room, tables are too small to hit reliably.
        // So the first tap zooms in on that spot; the next tap picks the table.
        const shown = g.getBoundingClientRect();
        const smallest = Math.min(shown.width, shown.height);
        if (smallest < 30 && e.clientX) return zoomAt(Math.min(3.2, 40 / smallest), e.clientX, e.clientY, true);
        if (options.onTable) options.onTable(t.id);
      });
      // Keyboard and switch-control users: Enter or Space picks the table.
      g.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        if (options.onTable) options.onTable(t.id);
      });
      svg.appendChild(g);
      groups[t.id] = { g, t, w, h, spots };
    }

    const overlay = el("g", {});
    svg.appendChild(overlay);
    holder.innerHTML = "";
    holder.appendChild(svg);

    // ----- pinch, drag and zoom -----
    // We zoom by changing which part of the room the picture shows (its "viewBox").
    const full = { x: -1.5, y: -1.5, w: W + 3, h: H + 3 };
    let view = { ...full };
    const MAX_ZOOM = 6;
    let justDragged = false; // so a drag or pinch is not mistaken for a tap on a table
    let animation = null;

    function setView(next) {
      const w = Math.min(full.w, Math.max(full.w / MAX_ZOOM, next.w));
      const h = (w * full.h) / full.w;
      view = {
        w,
        h,
        x: Math.min(full.x + full.w - w, Math.max(full.x, next.x)),
        y: Math.min(full.y + full.h - h, Math.max(full.y, next.y)),
      };
      svg.setAttribute("viewBox", `${view.x} ${view.y} ${view.w} ${view.h}`);
      const zoomed = view.w < full.w * 0.98;
      // Zoomed in: one finger moves the map. Whole room showing: one finger scrolls the page as usual.
      svg.style.touchAction = zoomed ? "none" : "pan-y";
      svg.style.cursor = zoomed ? "grab" : "";
      if (options.onZoom) options.onZoom(zoomed);
    }

    // Glide smoothly to a new view (used by the buttons and when a scholar is found).
    function glideTo(target) {
      cancelAnimationFrame(animation);
      const from = { ...view };
      const start = performance.now();
      const step = (now) => {
        const k = Math.min(1, (now - start) / 280);
        const e = 1 - Math.pow(1 - k, 3);
        setView({ x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e, w: from.w + (target.w - from.w) * e });
        if (k < 1) animation = requestAnimationFrame(step);
      };
      animation = requestAnimationFrame(step);
    }

    // Turn a spot on the screen into a spot in the room (feet).
    function roomPoint(clientX, clientY) {
      const box = svg.getBoundingClientRect();
      return { x: view.x + ((clientX - box.left) / box.width) * view.w, y: view.y + ((clientY - box.top) / box.height) * view.h };
    }

    // Zoom by `factor` while keeping the room spot under the finger/cursor in place.
    function zoomAt(factor, clientX, clientY, glide) {
      const anchor = roomPoint(clientX, clientY);
      const w = Math.min(full.w, Math.max(full.w / MAX_ZOOM, view.w / factor));
      const ratio = w / view.w;
      const target = { w, x: anchor.x - (anchor.x - view.x) * ratio, y: anchor.y - (anchor.y - view.y) * ratio };
      glide ? glideTo(target) : setView(target);
    }

    function zoomCenter(factor) {
      const box = svg.getBoundingClientRect();
      zoomAt(factor, box.left + box.width / 2, box.top + box.height / 2, true);
    }

    const fingers = new Map(); // finger id -> where it is on screen
    let moved = 0;
    let lastTap = 0;

    svg.addEventListener("pointerdown", (e) => {
      cancelAnimationFrame(animation);
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (fingers.size === 1) moved = 0;
    });
    svg.addEventListener("pointermove", (e) => {
      const before = fingers.get(e.pointerId);
      if (!before) return;
      const box = svg.getBoundingClientRect();
      if (fingers.size === 1) {
        // One finger (or the mouse): slide the map, but only when zoomed in.
        if (view.w >= full.w * 0.98) return;
        const dx = e.clientX - before.x;
        const dy = e.clientY - before.y;
        moved += Math.abs(dx) + Math.abs(dy);
        if (moved > 6 && !svg.hasPointerCapture(e.pointerId)) svg.setPointerCapture(e.pointerId);
        setView({ w: view.w, x: view.x - (dx / box.width) * view.w, y: view.y - (dy / box.height) * view.h });
        fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      } else if (fingers.size === 2) {
        // Two fingers: pinch to zoom, and the map follows the midpoint of the fingers.
        const [a0, b0] = [...fingers.values()];
        const gap0 = Math.hypot(a0.x - b0.x, a0.y - b0.y);
        const mid0 = { x: (a0.x + b0.x) / 2, y: (a0.y + b0.y) / 2 };
        fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const [a1, b1] = [...fingers.values()];
        const gap1 = Math.hypot(a1.x - b1.x, a1.y - b1.y);
        const mid1 = { x: (a1.x + b1.x) / 2, y: (a1.y + b1.y) / 2 };
        moved += 10;
        const anchor = roomPoint(mid0.x, mid0.y);
        const w = Math.min(full.w, Math.max(full.w / MAX_ZOOM, (view.w * gap0) / Math.max(gap1, 1)));
        setView({
          w,
          x: anchor.x - ((mid1.x - box.left) / box.width) * w,
          y: anchor.y - ((mid1.y - box.top) / box.height) * ((w * full.h) / full.w),
        });
      }
    });
    const lift = (e) => {
      if (!fingers.delete(e.pointerId)) return;
      if (fingers.size > 0) return;
      justDragged = moved > 6;
      setTimeout(() => (justDragged = false), 60);
      // Double-tap (or double-click) zooms in on that spot.
      if (!justDragged && e.type === "pointerup") {
        const now = Date.now();
        if (now - lastTap < 320) {
          zoomAt(2, e.clientX, e.clientY, true);
          lastTap = 0;
        } else lastTap = now;
      }
    };
    svg.addEventListener("pointerup", lift);
    svg.addEventListener("pointercancel", lift);
    // Trackpad pinch / Ctrl + scroll wheel on a computer.
    svg.addEventListener("wheel", (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY, false);
    }, { passive: false });
    // Stops iPhone/iPad Safari from zooming the whole page when the pinch starts on the map.
    svg.addEventListener("gesturestart", (e) => e.preventDefault());
    setView(full);

    return {
      zoomIn: () => zoomCenter(1.6),
      zoomOut: () => zoomCenter(1 / 1.6),
      wholeRoom: () => glideTo(full),
      // Light up one table (or pass null to clear). zoom: true also glides the map to it.
      // seat: the scholar's board spot at that table (a letter), which gets its own marker.
      highlight(tableId, zoom, seat) {
        overlay.innerHTML = "";
        svg.querySelectorAll(".spot.me").forEach((n) => n.classList.remove("me"));
        for (const id in groups) {
          groups[id].g.classList.toggle("hit", id === tableId);
          groups[id].g.classList.toggle("dim", Boolean(tableId) && id !== tableId);
        }
        const hit = groups[tableId];
        if (!hit) return;
        overlay.appendChild(el("circle", { class: "pulse", cx: hit.t.x, cy: hit.t.y, r: 7 }));
        const spot = hit.spots[seat];
        if (spot) {
          spot.box.classList.add("me");
          overlay.appendChild(el("circle", { class: "here", cx: spot.x, cy: spot.y, r: 1.25 }));
        }
        if (zoom) {
          // Phones get a closer look than tablets, where the whole room is already readable.
          const w = full.w / (layout.turned ? 1.6 : svg.getBoundingClientRect().width < 520 ? 2.2 : 1.5);
          glideTo({ w, x: hit.t.x - w / 2, y: hit.t.y - (w * full.h) / full.w / 2 });
        }
      },
      // Light up several scholars at once (a whole judging bracket). list: [{ table, seat }].
      highlightMany(list, zoom) {
        overlay.innerHTML = "";
        svg.querySelectorAll(".spot.me").forEach((n) => n.classList.remove("me"));
        const wanted = new Set(list.map((item) => item.table).filter((id) => groups[id]));
        for (const id in groups) {
          groups[id].g.classList.toggle("hit", wanted.has(id));
          groups[id].g.classList.toggle("dim", wanted.size > 0 && !wanted.has(id));
        }
        for (const item of list) {
          const spot = groups[item.table] && groups[item.table].spots[item.seat];
          if (!spot) continue;
          spot.box.classList.add("me");
          overlay.appendChild(el("circle", { class: "here", cx: spot.x, cy: spot.y, r: 1.25 }));
        }
        if (!zoom || wanted.size === 0) return;
        // Glide to a view that fits every table in the bracket.
        const xs = [...wanted].map((id) => groups[id].t.x);
        const ys = [...wanted].map((id) => groups[id].t.y);
        const w = Math.min(full.w, Math.max(Math.max(...xs) - Math.min(...xs) + 30, ((Math.max(...ys) - Math.min(...ys) + 30) * full.w) / full.h, full.w / 2.2));
        glideTo({ w, x: (Math.max(...xs) + Math.min(...xs)) / 2 - w / 2, y: (Math.max(...ys) + Math.min(...ys)) / 2 - (w * full.h) / full.w / 2 });
      },
      // Shade each board spot: taken in the seating plan, or the scholar has arrived.
      fill(students) {
        svg.querySelectorAll(".spot").forEach((n) => n.classList.remove("planned", "arrived", "away"));
        for (const s of students) {
          const spot = groups[s.table] && groups[s.table].spots[s.seat];
          if (spot) spot.box.classList.add(s.status === "here" ? "arrived" : s.status === "absent" ? "away" : "planned");
        }
      },
      hasSpots: Boolean(layout.slots),
      // A dark ring on the table whose "who is here" card is open (pass null to clear it).
      mark(tableId) {
        svg.querySelectorAll(".peekring").forEach((n) => n.remove());
        for (const id in groups) groups[id].g.classList.toggle("peek", id === tableId);
        const hit = groups[tableId];
        if (!hit) return;
        // The ring is drawn a little outside the table (and its board squares), so it shows up
        // on every table colour, black and white included.
        const upright = hit.t.h >= hit.t.w;
        const beside = layout.slots ? 2.3 : 0.9; // room for the board squares beside the table
        const w = hit.w + 2 * (upright ? beside : 0.9);
        const h = hit.h + 2 * (upright ? 0.9 : beside);
        svg.insertBefore(el("rect", { class: "peekring", x: hit.t.x - w / 2, y: hit.t.y - h / 2, width: w, height: h, rx: 1.4, "pointer-events": "none" }), overlay);
      },
      // Where a table is on the screen right now, so the card can keep clear of it.
      box(tableId) {
        return groups[tableId] ? groups[tableId].g.getBoundingClientRect() : null;
      },
      // Dashed outline on tables in a scholar's grade area (admin page).
      suggest(sectionName) {
        for (const id in groups) groups[id].g.classList.toggle("suggest", Boolean(sectionName) && groups[id].t.section === sectionName);
      },
      // Little counters showing how many scholars are at each table (admin page).
      counts(countByTable) {
        svg.querySelectorAll(".count").forEach((n) => n.remove());
        for (const id in groups) {
          const n = countByTable[id] || 0;
          if (!n) continue;
          const { t, w, h } = groups[id];
          const badge = el("g", { class: "count", "pointer-events": "none" });
          badge.appendChild(el("circle", { class: "count-badge" + (n >= t.capacity ? " full" : ""), cx: t.x + w / 2, cy: t.y - h / 2, r: 1.7 }));
          badge.appendChild(el("text", { x: t.x + w / 2, y: t.y - h / 2 + 0.75, "text-anchor": "middle", "font-size": 2.1, "font-weight": 700, fill: "#fff" }, n));
          svg.insertBefore(badge, overlay);
        }
      },
    };
  }

  // ---------- a picture for each experiment ----------

  // Picks an emoji from the words in a project title, so each experiment has its own look.
  // The list is read from the top and the FIRST line that matches wins, so specific things
  // (basketball) sit above general ideas (temperature).
  // To add one: add a line. Words are separated by commas. "plant" also finds "plants".
  // A star on the end ("recycl*") also finds longer words: recycle, recycling, recycled.
  const ICONS = [
    // sports and play
    ["🏀", "basketball"],
    ["⚽", "soccer, football"],
    ["⚾", "baseball, softball"],
    ["🎾", "tennis"],
    ["🏐", "volleyball"],
    ["🏊", "swim*"],
    ["🚲", "bike, bicycle, e-bike, ebike"],
    ["🛹", "skateboard*, scooter"],
    ["👟", "shoe, sneaker, cleat"],
    ["🎮", "video game, gaming, gamer"],
    ["🎈", "balloon"],
    // things people build and test
    ["🌉", "bridge"],
    ["✈️", "airplane, plane, glider, flight, wing"],
    ["🚀", "rocket"],
    ["🚁", "drone, helicopter"],
    ["🚗", "car, truck, vehicle"],
    ["⛵", "boat, ship, sail*, float*, buoyan*"],
    ["🤖", "robot*, ai, artificial intelligence, machine learning, chatbot"],
    ["🎒", "backpack"],
    ["🔋", "battery, batteries"],
    ["☀️", "solar, sun, sunlight, sunscreen"],
    ["🍃", "wind, windmill, turbine"],
    ["🧲", "magnet*"],
    ["💎", "crystal*, gem"],
    ["🌋", "volcano*, lava"],
    ["🧻", "paper towel, tissue, diaper"],
    ["🧱", "brick, concrete, cement"],
    ["🏠", "house, home, roof"],
    // living things
    ["🦠", "bacteria*, germ, virus*, mold, yeast, microb*, fung*"],
    ["🧬", "dna, gene, genetic*"],
    ["🐛", "worm, caterpillar, insect, bug"],
    ["🐜", "ant"],
    ["🐝", "bee, pollinat*"],
    ["🦋", "butterfl*"],
    ["🐟", "fish, aquarium"],
    ["🐦", "bird"],
    ["🐶", "dog, puppy, pet"],
    ["🐱", "cat, kitten"],
    ["🌧️", "rain*, weather, cloud, storm"],
    ["🌱", "plant, seed, sprout, bean, flower, garden, tree, leaf, leaves, grass, moss, algae, soil, fertilizer, germinat*, hydroponic*, photosynthesis"],
    ["🧠", "brain, memory, memor*, learn*, focus, attention, stroop"],
    ["😴", "sleep*"],
    ["❤️", "heart, pulse, blood, exercise"],
    ["🦷", "tooth, teeth, dental"],
    ["👁️", "eye, vision, sight, optical illusion"],
    ["👂", "hearing"],
    ["🧼", "soap, sanitizer, hand washing, handwashing, detergent"],
    // food and drink
    ["☕", "caffeine, coffee, tea"],
    ["🥤", "soda, juice, sports drink, energy drink"],
    ["🍦", "ice cream"],
    ["🍬", "candy, sugar, gum, chocolate"],
    ["🍿", "popcorn"],
    ["🍞", "bread, cookie, cake, dough, muffin"],
    ["🥚", "egg"],
    ["🥛", "milk"],
    ["🍎", "apple, fruit, banana, lemon, vegetable, potato, food"],
    ["🧂", "salt"],
    // technology
    ["📱", "phone, smartphone, app, screen time, tablet, texting"],
    ["💻", "computer, laptop, coding, code, program*, software, website, keyboard, typing, internet, wifi, wi-fi, password"],
    ["📡", "sensor, radio, antenna, signal"],
    ["⚡", "electric*, circuit, voltage, static, lightning, generator, energy"],
    ["💡", "light, bulb, led, lamp, laser"],
    // water, weather and the planet
    ["❄️", "ice, freez*, frozen, snow, melt*"],
    ["💧", "water, filter, liquid, evaporat*"],
    ["♻️", "recycl*, compost*, plastic, trash, waste"],
    ["💨", "air, pollution, smoke, gas"],
    ["🌍", "earth, climate, carbon, earthquake, erosion, ocean"],
    ["🌙", "moon, mars, planet, space, star, galaxy, astronom*"],
    // chemistry and general ideas (keep these last)
    ["🧪", "chemical, chemistry, acid, vinegar, baking soda, slime, ph"],
    ["🔥", "fire, flame, burn*, candle"],
    ["🌡️", "temperature, heat, hot, cold, thermal, insulat*"],
    ["🎵", "music, sound, noise, song, instrument, guitar"],
    ["🎨", "color, colour, paint, dye, art"],
    ["⏱️", "speed, fast, faster, reaction time"],
    ["📏", "measure*, length, height, distance"],
  ].map(([icon, words]) => {
    // Turn "plant, recycl*" into a pattern that matches whole words (plus a plural "s"), or word starts for the starred ones.
    const parts = words.split(",").map((word) => {
      const w = word.trim().replace(/[.+?^${}()|[\]\\]/g, "\\$&");
      return w.endsWith("*") ? w.slice(0, -1) + "\\w*" : w + "(?:s|es)?";
    });
    return [icon, new RegExp("\\b(?:" + parts.join("|") + ")\\b")];
  });

  function iconFor(title) {
    const text = normalize(title);
    for (const [icon, pattern] of ICONS) if (pattern.test(text)) return icon;
    return "🔬"; // nothing matched: a microscope, for science in general
  }

  // The map colour for a scholar's grade ("Grade 7 - blue"), or null if this map has no grade areas.
  function gradeColor(layout, student) {
    const area = ((layout && layout.areas) || []).find((a) => (a.grades || []).includes(String(student.grade).trim()));
    return area ? area.color : null;
  }

  // ---------- the "who is at this table?" card ----------

  // Tapping a table on the map opens this card. It slides up from the bottom of the screen
  // (on an iPad or laptop it sits bottom-left, under the list) so it is never hidden below the map.
  // It shows the table number in big type, then one row per scholar: name, experiment, and whether
  // they have arrived. Tapping a row picks that scholar.
  //
  // The card covers a lot of a phone screen, so it can be tucked away: tap the grab handle on its top
  // edge (or swipe the card down) and it slides down, leaving a slim bar. Tap the bar to bring the card
  // back. The card also tucks itself away after 30 seconds without a touch.
  //   options.onPick(studentId) - a scholar's row was tapped
  //   options.onClose()         - an X button or the Escape key
  function tableCard(options = {}) {
    const TUCK_AFTER_MS = 30000; // tuck the card away after this long without a touch
    const SLIDE_MS = 360; // how long the slide takes - keep the same as the .36s in app.css (.tablecard)

    // "closed" = nothing showing, "open" = the card is up, "down" = tucked away, with the slim bar showing
    let state = "closed";
    let shownId = null; // the table the card is about
    let tuckTimer = null;
    let settleTimer = null;
    let boxNow = null; // tells us where the open table is on the screen (see keepClear)

    // ----- the card -----
    const card = document.createElement("section");
    card.className = "tablecard down"; // "down" = slid off the bottom of the screen
    card.hidden = true;
    card.setAttribute("aria-label", "Who is at this table");

    // The grab handle: a small grey bar on the top edge.
    const grip = document.createElement("button");
    grip.type = "button";
    grip.className = "tablegrip";
    grip.setAttribute("aria-label", "Tuck this card away");
    grip.appendChild(document.createElement("span"));

    const big = document.createElement("div");
    big.className = "tablebig";
    const bigLabel = document.createElement("small");
    bigLabel.textContent = "Table";
    const bigNumber = document.createElement("strong");
    big.append(bigLabel, bigNumber);

    const meta = document.createElement("div");
    meta.className = "tablemeta";
    const area = document.createElement("h2");
    const count = document.createElement("p");
    meta.append(area, count);

    function closeButton() {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "tableclose";
      button.textContent = "\u00d7";
      button.setAttribute("aria-label", "Close this table");
      button.addEventListener("click", () => options.onClose && options.onClose());
      return button;
    }

    const head = document.createElement("div");
    head.className = "tablehead";
    head.append(big, meta, closeButton());

    const list = document.createElement("div");
    list.className = "results tablelist";
    list.setAttribute("role", "group");
    list.setAttribute("aria-label", "Scholars at this table");

    const empty = document.createElement("p");
    empty.className = "tableempty";

    // The part that scrolls when the list is longer than the card. The handle and heading stay put.
    const body = document.createElement("div");
    body.className = "tablebody";
    body.append(list, empty);

    card.append(grip, head, body);

    // ----- the slim bar that is left when the card is tucked away -----
    const bar = document.createElement("div");
    bar.className = "tablebar";
    bar.hidden = true;
    const barOpen = document.createElement("button");
    barOpen.type = "button";
    barOpen.className = "tablebaropen";
    const barPill = document.createElement("span");
    barPill.className = "tablebarpill";
    const barText = document.createElement("span");
    barText.className = "tablebartext";
    const barArrow = document.createElement("span");
    barArrow.className = "tablebararrow";
    barArrow.setAttribute("aria-hidden", "true");
    barOpen.append(barPill, barText, barArrow);
    bar.append(barOpen, closeButton());

    // The bar goes in first so the card sits on top of it.
    document.body.append(bar, card);

    // ----- up, down and closed -----

    // The page leaves room for whichever part is showing (and lifts pop-up messages above it): see .tableopen in app.css.
    function measure() {
      const height = state === "open" ? card.offsetHeight : state === "down" ? bar.offsetHeight : 0;
      document.body.style.setProperty("--tablecard-h", height + "px");
      document.body.classList.toggle("tableopen", state !== "closed");
    }
    window.addEventListener("resize", measure);

    // Starts the 30 second countdown again. Every touch on the card does this, so the card
    // never drops away while someone is reading or scrolling it.
    function restartTuckTimer() {
      clearTimeout(tuckTimer);
      if (state !== "open") return;
      tuckTimer = setTimeout(() => {
        if (state === "open") goTo("down");
      }, TUCK_AFTER_MS);
    }

    function goTo(next) {
      state = next;
      clearTimeout(settleTimer);
      clearTimeout(tuckTimer);
      card.style.transition = ""; // hand the card back to the style sheet after a finger drag
      card.style.transform = "";
      if (next === "open") {
        card.hidden = false;
        card.offsetHeight; // makes the browser notice the card where it is now, so the slide up plays
        card.classList.remove("down");
        // The slim bar stays underneath until the card has slid up over it.
        settleTimer = setTimeout(() => (bar.hidden = true), SLIDE_MS);
      } else {
        // Tucked away or closed: the card slides off the bottom of the screen. The slim bar is put
        // in place first, while the card still covers it, so the card uncovers it on the way down.
        bar.hidden = next !== "down";
        card.classList.add("down");
        if (next === "closed") settleTimer = setTimeout(() => (card.hidden = true), SLIDE_MS);
      }
      measure();
      restartTuckTimer();
    }

    // On a phone the card covers the bottom of the screen. If it would hide the open table,
    // slide the page up by just enough to show it.
    function keepTableInView() {
      const box = boxNow && boxNow();
      if (!box || state !== "open") return;
      // Work out where the card comes to rest (it may still be sliding in): it is pinned to the bottom of the screen.
      const style = getComputedStyle(card);
      const left = parseFloat(style.left) || 0;
      const top = window.innerHeight - (parseFloat(style.bottom) || 0) - card.offsetHeight;
      if (box.right < left || box.left > left + card.offsetWidth) return; // card is beside the map, not over it
      const covered = box.bottom + 16 - top;
      if (covered > 0) window.scrollBy({ top: covered, behavior: "smooth" });
    }

    function bringBack() {
      if (state !== "down") return;
      goTo("open");
      keepTableInView();
    }

    // ----- the grab handle: tap it, or swipe the card down -----

    // A swipe on the handle or the heading drags the card along with the finger. Let go after
    // pulling it down a fair way and it tucks away; let go sooner and it springs back up.
    let drag = null; // { id: which finger, y: where it started, moved: how far down it has gone, live: is the card following yet }
    let justDragged = false; // so letting go after a drag is not also counted as a tap on the handle
    function dragStart(e) {
      if (state !== "open" || e.target.closest(".tableclose")) return;
      drag = { id: e.pointerId, y: e.clientY, moved: 0, live: false };
    }
    function dragMove(e) {
      if (!drag || e.pointerId !== drag.id) return;
      drag.moved = Math.max(0, e.clientY - drag.y);
      if (!drag.live) {
        if (drag.moved < 6) return; // a small wobble is still a tap
        drag.live = true;
        bar.hidden = false; // waiting underneath, to be uncovered
        card.style.transition = "none"; // follow the finger exactly, with no lag
        e.currentTarget.setPointerCapture(e.pointerId);
      }
      card.style.transform = `translateY(${drag.moved}px)`;
    }
    function dragEnd(e) {
      if (!drag || e.pointerId !== drag.id) return;
      const { live, moved } = drag;
      drag = null;
      if (!live) return;
      justDragged = true;
      setTimeout(() => (justDragged = false), 80);
      goTo(moved > Math.min(80, card.offsetHeight / 3) ? "down" : "open");
    }
    for (const part of [grip, head]) {
      part.addEventListener("pointerdown", dragStart);
      part.addEventListener("pointermove", dragMove);
      part.addEventListener("pointerup", dragEnd);
      part.addEventListener("pointercancel", dragEnd);
      part.addEventListener("dragstart", (e) => e.preventDefault()); // a mouse must not pick the heading up as a "drag and drop"
    }
    grip.addEventListener("click", () => {
      if (!justDragged && state === "open") goTo("down");
    });

    // The slim bar: a tap brings the card back, and so does a swipe up.
    let barStartY = null;
    barOpen.addEventListener("click", bringBack);
    barOpen.addEventListener("pointerdown", (e) => (barStartY = e.clientY));
    barOpen.addEventListener("pointerup", (e) => {
      if (barStartY !== null && barStartY - e.clientY > 16) bringBack();
      barStartY = null;
    });

    // Any touch, scroll or key press on the card starts the 30 seconds again.
    for (const type of ["pointerdown", "pointermove", "wheel", "keydown", "focusin"]) card.addEventListener(type, restartTuckTimer, { passive: true });
    body.addEventListener("scroll", restartTuckTimer, { passive: true });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && state !== "closed" && options.onClose) options.onClose();
    });

    return {
      // table: one entry from the map's table list. students: the scholars to list, already in order.
      // extra.layout: the map (for the grade colours). extra.spots: true when this map has lettered board spots.
      // extra.empty: what to say for an empty table.
      show(table, students, extra = {}) {
        big.style.background = table.color;
        big.style.color = textColorFor(table.color);
        bigNumber.textContent = table.id;
        area.textContent = table.section + " area";
        const arrived = students.filter((s) => s.status === "here").length;
        const absent = students.filter((s) => s.status === "absent").length;
        const howMany = `${students.length} scholar${students.length === 1 ? "" : "s"}`;
        count.textContent = students.length ? `${howMany} · ${arrived} arrived` + (absent ? ` · ${absent} absent` : "") : "";
        count.hidden = students.length === 0;

        // The slim bar says the same thing in one line.
        barPill.style.background = table.color;
        barPill.style.color = textColorFor(table.color);
        barPill.textContent = "Table " + table.id;
        barText.textContent = table.section + " · " + (students.length ? howMany : "empty");
        barOpen.setAttribute("aria-label", `Table ${table.id}, ${table.section} area, ${students.length ? howMany : "empty"}. Show who is at this table`);

        list.innerHTML = "";
        for (const s of students) {
          // Each row is laid out as a small grid (see .tablelist in app.css):
          //   (icon)  Name ................. [Arrived]
          //           Experiment name, in full
          //           Spot A · #Entry ID · Bracket
          const row = document.createElement("div");
          // A picture for the experiment, on a circle in the scholar's grade colour.
          const circle = document.createElement("span");
          circle.className = "tableicon";
          circle.style.background = gradeColor(extra.layout, s) || table.color;
          circle.setAttribute("aria-hidden", "true"); // decoration only: screen readers skip it
          const picture = document.createElement("span");
          picture.textContent = iconFor(s.title);
          circle.appendChild(picture);
          const name = document.createElement("b");
          name.className = "tablename";
          name.textContent = s.name;
          const where =
            s.status === "here" ? { text: "Arrived", kind: "" } : s.status === "absent" ? { text: "Absent", kind: "absent" } : { text: "Not here yet", kind: "wait" };
          // The experiment: shown in full (it wraps) because it is what people look for at the table.
          const project = document.createElement("em");
          project.className = "tableproject" + (s.title ? "" : " none");
          project.textContent = s.title || "No project title on the roster";
          const more = document.createElement("small");
          more.className = "tablemore";
          more.textContent = [extra.spots && s.seat && "Spot " + s.seat, s.number && "#" + s.number, s.bracket && "Bracket " + s.bracket].filter(Boolean).join(" · ");
          row.append(circle, name, chip(where), project, more, judgedDots(s));
          asButton(row, () => options.onPick && options.onPick(s.id));
          list.appendChild(row);
        }
        list.hidden = students.length === 0;
        empty.textContent = extra.empty || "Nobody at this table yet.";
        empty.hidden = students.length > 0;

        // A different table (or the first one): slide the card up and start the 30 seconds.
        // The same table again (its list just refreshed itself): leave the card as it is, up or tucked away.
        const fresh = state === "closed" || shownId !== table.id;
        shownId = table.id;
        if (fresh) {
          body.scrollTop = 0;
          goTo("open");
        } else measure();
      },
      // Closes the card altogether (it slides away, and the slim bar goes too).
      hide() {
        shownId = null;
        if (state !== "closed") goTo("closed");
      },
      // True while the card is tucked away and only the slim bar is showing.
      isDown: () => state === "down",
      // Brings a tucked-away card back up.
      bringBack,
      // whereIsIt: a function that returns where the open table is on the screen (map.box). The card uses
      // it now, and again each time it comes back up, to keep that table from being hidden behind it.
      keepClear(whereIsIt) {
        boxNow = whereIsIt;
        keepTableInView();
      },
    };
  }

  // A row of small dots: one per judge who has judged this entry. Yours is the solid green one.
  function judgedDots(student) {
    const row = document.createElement("span");
    row.className = "dots";
    const count = student.judged || 0;
    if (!count) return row;
    row.title = count === 1 ? "Judged by 1 judge" : `Judged by ${count} judges`;
    for (let i = 0; i < Math.min(count, 6); i++) {
      const dot = document.createElement("i");
      if (i === 0 && student.mine) dot.className = "mine";
      row.appendChild(dot);
    }
    if (count > 6) row.appendChild(document.createTextNode("+" + (count - 6)));
    return row;
  }

  // Which area of this map a scholar belongs in (by grade), or null.
  function areaFor(layout, student) {
    if (student.section && layout.tables.some((t) => t.section === student.section)) return student.section;
    const area = (layout.areas || []).find((a) => (a.grades || []).includes(String(student.grade).trim()));
    return area ? area.name : null;
  }

  function drawLegend(holder, layout) {
    const colorsBySection = new Map(); // section name -> list of colors used for it
    for (const t of layout.tables) {
      if (!colorsBySection.has(t.section)) colorsBySection.set(t.section, []);
      if (!colorsBySection.get(t.section).includes(t.color)) colorsBySection.get(t.section).push(t.color);
    }
    holder.innerHTML = "";
    for (const [section, colors] of colorsBySection) {
      const item = document.createElement("span");
      for (const color of colors) {
        const swatch = document.createElement("i");
        swatch.style.background = color;
        item.appendChild(swatch);
      }
      // The colour name too ("Grade 7 - blue"): judge packets and table signs use the same colours.
      const area = (layout.areas || []).find((a) => a.name === section);
      item.appendChild(document.createTextNode(section + (area && area.colorName ? " - " + area.colorName : "")));
      holder.appendChild(item);
    }
  }

  async function showDemoBanner() {
    let config = { demo: false };
    try {
      config = await (await fetch("/api/config")).json();
    } catch {
      return config; // offline: skip the banner
    }
    const banner = $("#demo");
    if (config.demo && banner) {
      banner.hidden = false;
      // The public page is the link that gets passed around, so it never shows the judge code
      // or the check-in password - not even the test ones. The judge and check-in pages still do.
      banner.innerHTML =
        document.body.dataset.view === "public"
          ? "<b>Test mode</b> - fake scholars only."
          : `<b>Test mode</b> - fake scholars only. Judge code <code>${config.demoJudgeCode}</code>, check-in password <code>${config.demoAdminCode}</code>.`;
    }
    return config;
  }

  return { $, api, areaFor, asButton, bracketIn, bracketList, chip, chipFor, clock, forgetRosters, judgedDots, portraitPhone, savedRoster, saveRoster, login, logout, savedCode, loadEvents, loadLayout, live, drawMap, drawLegend, iconFor, search, tableCard, toast, showDemoBanner };
})();
