// Small building blocks shared by the public, judge and admin pages (phone design).
const UI = (() => {
  // h("div.cd", {onclick}, child, "text", ...) -> element
  function h(spec, attrs, ...children) {
    const [tag, ...classes] = spec.split(".");
    const n = document.createElement(tag || "div");
    if (classes.length) n.className = classes.join(" ");
    if (attrs && (typeof attrs !== "object" || attrs instanceof Node || Array.isArray(attrs))) {
      children.unshift(attrs);
      attrs = null;
    }
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else if (k === "style") n.style.cssText = v;
      else n.setAttribute(k, v === true ? "" : v);
    }
    for (const c of children.flat(Infinity)) {
      if (c === null || c === undefined || c === false) continue;
      n.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return n;
  }

  function icon(name, cls = "") {
    const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    s.setAttribute("class", "ic " + cls);
    s.setAttribute("viewBox", "0 0 24 24");
    s.setAttribute("aria-hidden", "true");
    const u = document.createElementNS("http://www.w3.org/2000/svg", "use");
    u.setAttribute("href", "/img/icons.svg#" + name);
    s.appendChild(u);
    return s;
  }

  function textColor(hex) {
    const n = parseInt(String(hex || "#eceef2").slice(1), 16);
    return ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114 > 150 ? "#14213d" : "#ffffff";
  }

  let colors = {};
  function useLayout(layout) {
    colors = {};
    for (const t of layout.tables) colors[t.id] = t.color;
  }

  // The table tile, in the colour of that table in the gym.
  function tile(table, xl) {
    if (!table) return h("span.tl.none" + (xl ? ".xl" : ""), h("small", "Table"), "?");
    const c = colors[table] || "#eceef2";
    const white = /^#f{3}(f{3})?$/i.test(c);
    return h("span.tl" + (xl ? ".xl" : "") + (white ? ".wh" : ""), { style: `background:${c};color:${textColor(c)}` }, h("small", "Table"), String(table));
  }

  // "Hyp-0048" -> small "Hyp", big "0048".
  function num(number, xl) {
    const m = String(number || "").match(/^(.*?)[-\s]?(\d+)$/);
    if (!m) return h("span.nu" + (xl ? ".xl" : ""), String(number || ""));
    return h("span.nu" + (xl ? ".xl" : ""), m[1] ? h("small", m[1]) : null, m[2]);
  }

  function normalize(text) {
    return String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9' -]/g, " ").replace(/\s+/g, " ").trim();
  }

  // Search by first name, words in the project title, or project number.
  // Last names are never searched (judges and visitors only ever get an initial).
  // Returns [{ s, by: "name" | "title" | "number" }].
  function find(students, query) {
    const words = normalize(query).split(" ").filter(Boolean);
    if (!words.length) return [];
    const out = [];
    for (const s of students) {
      const first = normalize(String(s.name).replace(/\s+\S\.?$/, "")).split(" ");
      const title = normalize(s.title).split(" ");
      const number = normalize(s.number).replace(/[^a-z0-9]/g, "");
      const digits = number.replace(/\D/g, "").replace(/^0+/, "");
      let byName = 0;
      let byTitle = 0;
      let byNumber = 0;
      let ok = true;
      for (const w of words) {
        const wd = w.replace(/^0+/, "");
        if (first.some((p) => p.startsWith(w))) byName++;
        else if (/\d/.test(w) && (number.startsWith(w.replace(/[^a-z0-9]/g, "")) || (wd && digits.startsWith(wd)))) byNumber++;
        else if (w.length >= 2 && title.some((p) => p.startsWith(w))) byTitle++;
        else {
          ok = false;
          break;
        }
      }
      if (ok) out.push({ s, by: byNumber ? "number" : byName >= byTitle ? "name" : "title", score: byNumber * 4 + byName * 2 + byTitle });
    }
    out.sort((a, b) => b.score - a.score || String(a.s.table || "zz").localeCompare(String(b.s.table || "zz"), undefined, { numeric: true }) || a.s.name.localeCompare(b.s.name));
    return out;
  }

  function byTable(a, b) {
    return String(a.table || "zzz").localeCompare(String(b.table || "zzz"), undefined, { numeric: true }) || String(a.number).localeCompare(String(b.number), undefined, { numeric: true });
  }

  // A bottom sheet. Returns { close }.
  function sheet(...children) {
    const veil = h("div.veil");
    const box = h("div.sh", { role: "dialog", "aria-modal": "true" }, h("u"), ...children);
    const close = () => {
      veil.remove();
      box.remove();
      document.removeEventListener("keydown", onKey);
    };
    const onKey = (e) => e.key === "Escape" && close();
    veil.addEventListener("click", close);
    document.addEventListener("keydown", onKey);
    document.body.append(veil, box);
    const first = box.querySelector("button, input");
    if (first) first.focus({ preventScroll: true });
    return { close, box };
  }

  // The floating confirmation at the bottom; the list underneath stays put.
  let toastNode = null;
  let toastTimer = 0;
  function hideToast() {
    clearTimeout(toastTimer);
    if (toastNode) toastNode.remove();
    toastNode = null;
  }
  function toast(content, undo, low) {
    if (toastNode) toastNode.remove();
    clearTimeout(toastTimer);
    toastNode = h("div.ts" + (low ? ".low" : ""), { role: "status" }, content, undo ? h("button", { type: "button", onclick: () => { hide(); undo(); } }, "Undo") : null);
    document.body.append(toastNode);
    toastTimer = setTimeout(hide, 6000);
    function hide() {
      if (toastNode) toastNode.remove();
      toastNode = null;
    }
  }

  async function defaultEvent() {
    try {
      const events = await (await fetch("/layouts/index.json")).json();
      return (events.find((e) => e.default) || events[0]).id;
    } catch {
      return "2027";
    }
  }

  // Swipe left/right on an element. onSwipe(+1 next | -1 previous), onDrag(dx) while moving.
  function swipe(el, onSwipe, onDrag) {
    let x0 = null;
    let y0 = 0;
    let dx = 0;
    let lock = null;
    el.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button, .zm, input")) return;
      x0 = e.clientX;
      y0 = e.clientY;
      dx = 0;
      lock = null;
    });
    el.addEventListener("pointermove", (e) => {
      if (x0 === null) return;
      dx = e.clientX - x0;
      const dy = e.clientY - y0;
      if (lock === null && Math.abs(dx) + Math.abs(dy) > 8) lock = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
      if (lock === "x") {
        if (!el.hasPointerCapture(e.pointerId)) el.setPointerCapture(e.pointerId);
        onDrag(dx);
      }
    });
    const end = () => {
      if (x0 === null) return;
      const moved = lock === "x" ? dx : 0;
      x0 = null;
      if (Math.abs(moved) > 60) onSwipe(moved < 0 ? 1 : -1);
      else onDrag(0, true);
    };
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
  }

  return { h, icon, tile, num, find, byTable, sheet, toast, hideToast, useLayout, defaultEvent, swipe, normalize };
})();
