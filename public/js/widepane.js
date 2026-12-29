// Laptops, tablets and open foldables (see fit.js). On a laptop every map the column would draw
// is drawn once, big, in the pane on the right instead, the room standing whichever way makes
// its tables biggest. On an open foldable the map stays in the column, fitted to the screen.
(function () {
  const root = document.documentElement;
  if (!root.classList.contains("w2")) return;
  const { open } = RoomMap;

  // Draw with the room standing as it does (flat) or turned, and always put the switch back.
  function drawAs(flat, holder, layout, options) {
    RoomMap.flat = flat;
    try {
      return open(holder, layout, options);
    } finally {
      RoomMap.flat = false;
    }
  }
  // A page may build its screen before adding it to the page: wait for the holder to be there.
  function whenOnPage(holder, then) {
    if (holder.isConnected) return then();
    let tries = 0;
    const wait = () => {
      if (holder.isConnected) then();
      else if (++tries < 20) requestAnimationFrame(wait);
    };
    requestAnimationFrame(wait);
  }

  // Open foldable / tablet held upright: one wide column; the whole-room map is fitted to the
  // space left on screen, drawn the way the room stands.
  if (root.classList.contains("w2f")) {
    const PAD = 14; // .w2f .mapbox padding
    RoomMap.open = function (holder, layout, options = {}) {
      whenOnPage(holder, () => {
        const top = holder.getBoundingClientRect().top;
        const pw = (holder.parentElement ? holder.parentElement.clientWidth : innerWidth) - 28;
        const ph = options.height || Math.max(300, innerHeight - top - 16 - (document.querySelector(".tb") ? 86 : 0));
        RoomMap.flat = true;
        const geo = RoomMap.geometry(layout);
        RoomMap.flat = false;
        holder.style.width = Math.max(200, Math.min(pw, ((ph - 2 * PAD) * geo.W) / geo.H + 2 * PAD)) + "px";
        holder.style.margin = "0 auto";
        drawAs(true, holder, layout, options);
      });
      return {};
    };
    // A found table: the whole room with the table picked; the tables are big enough here
    // that no zoom is needed.
    RoomMap.find = function (holder, layout, table, options = {}) {
      return RoomMap.open(holder, layout, { ...options, pick: table });
    };
    return;
  }

  // Laptop: the pane on the right. Only the column scrolls, so a page that goes back to the
  // top (a new screen) moves the column.
  const app = document.getElementById("app");
  const scrollWindow = window.scrollTo.bind(window);
  try {
    window.scrollTo = (x, y) => {
      const top = typeof x === "object" && x ? x.top : y;
      if (typeof top === "number") app.scrollTop = top;
      else scrollWindow(x, y);
    };
    // ...and a page keeping its place through a live refresh reads the column's position.
    Object.defineProperty(window, "scrollY", { configurable: true, get: () => app.scrollTop });
  } catch (e) {
    window.scrollTo = scrollWindow;
  }
  const side = document.createElement("aside");
  side.className = "side";
  side.setAttribute("aria-label", "Side pane");
  const box = document.createElement("div");
  box.className = "sidebox";
  side.appendChild(box);
  document.body.appendChild(side);
  // While a sheet is open the map can't be tapped, or reached or pressed with the keyboard.
  // The table the sheet was opened from keeps its focus (and so its outline).
  let held = false;
  function holdTables(open) {
    side.querySelectorAll(".map-table").forEach((t) => {
      if (open) {
        if ("tab" in t.dataset) return;
        t.dataset.tab = t.getAttribute("tabindex") || "";
        t.setAttribute("tabindex", "-1");
      } else if ("tab" in t.dataset) {
        if (t.dataset.tab) t.setAttribute("tabindex", t.dataset.tab);
        else t.removeAttribute("tabindex");
        delete t.dataset.tab;
      }
    });
  }
  new MutationObserver(() => {
    const open = !!document.querySelector("body > .veil");
    if (open === held) return;
    held = open;
    side.classList.toggle("held", open);
    holdTables(open);
  }).observe(document.body, { childList: true });
  side.addEventListener("keydown", (e) => {
    if (held && e.key !== "Tab" && e.key !== "Escape") {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);
  let last = null; // the last thing drawn, redrawn when the window changes size
  let lastHolder = null; // the column's map holder it was drawn for
  let seq = 0;
  let layoutSeen = null;
  function draw(call) {
    last = call;
    seq++;
    const layout = call.layout;
    layoutSeen = layout;
    const holder = document.createElement("div");
    box.innerHTML = "";
    box.appendChild(holder);
    const pw = box.clientWidth;
    const ph = box.clientHeight;
    const flat = Math.min(pw / layout.width, ph / layout.height) >= Math.min(pw / layout.height, ph / layout.width);
    const o = { ...call.options };
    if (call.table) o.pick = call.table;
    RoomMap.flat = flat;
    const geo = RoomMap.geometry(layout);
    RoomMap.flat = false;
    // the whole room fitted in the pane (36 = the holder's padding, both sides)
    holder.style.width = Math.min(pw, ((ph - 36) * geo.W) / geo.H + 36) + "px";
    drawAs(flat, holder, layout, o);
    if (held) holdTables(true); // redrawn under an open sheet
  }
  // Only a holder in the column's own view counts (a judge's next and previous cards sit
  // beside it, off screen).
  function visible(holder) {
    const r = holder.getBoundingClientRect();
    const col = document.getElementById("app").getBoundingClientRect();
    return r.left >= col.left - 2 && r.left < col.right - 10;
  }
  function place(holder, call) {
    holder.innerHTML = "";
    whenOnPage(holder, () => {
      if (!visible(holder)) return;
      lastHolder = holder;
      draw(call);
    });
    return {};
  }
  RoomMap.open = (holder, layout, options = {}) => place(holder, { layout, options });
  RoomMap.find = (holder, layout, table, options = {}) => place(holder, { layout, options, table });
  let sizeTimer = null;
  addEventListener("resize", () => {
    clearTimeout(sizeTimer);
    sizeTimer = setTimeout(() => last && draw(last), 150);
  });
  // A screen with no map of its own: the pane shows the whole room, with the table of the
  // screen's big table tile (a found student, a judge card, a table being walked) picked.
  new MutationObserver(() => {
    const before = seq;
    setTimeout(() => {
      if (seq !== before || !layoutSeen) return;
      if (lastHolder && lastHolder.isConnected) return; // this screen's own map is up
      const big = app.querySelector(".tl.xl, .hero .tl");
      const t = big ? (big.textContent.match(/\d+/) || [])[0] : null;
      draw({ layout: layoutSeen, options: {}, table: t || undefined });
    }, 150);
  }).observe(app, { childList: true });
  fetch("/layouts/index.json").then((r) => r.json()).then((events) => {
    const e = events.find((x) => x.default) || events[0];
    return SFF.loadLayout(e.id);
  }).then((layout) => {
    if (!layoutSeen) layoutSeen = layout;
    if (seq === 0) draw({ layout, options: {} });
  }).catch(() => {});
})();
