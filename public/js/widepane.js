// Laptops, tablets and open foldables (see fit.js). On a laptop every map the column would draw
// is drawn once, big, in the pane on the right instead, the room standing whichever way makes
// its tables biggest. On an open foldable the map stays in the column, fitted to the screen.
(function () {
  const root = document.documentElement;
  if (!root.classList.contains("w2")) return;
  const { open, find } = RoomMap;
  // Open foldable / tablet held upright: one wide column; the whole-room map is fitted to the
  // space left on screen, drawn the way the room stands.
  if (root.classList.contains("w2f")) {
    RoomMap.open = function (holder, layout, options = {}) {
      const top = holder.getBoundingClientRect().top;
      const pw = holder.parentElement ? holder.parentElement.clientWidth - 28 : innerWidth - 28;
      const ph = options.height || Math.max(300, innerHeight - top - 16 - (document.querySelector(".tb") ? 86 : 0));
      RoomMap.flat = true; // the room as it stands, the same as on a laptop
      const geo = RoomMap.geometry(layout);
      holder.style.width = Math.min(pw, (ph * geo.W) / geo.H) + "px";
      holder.style.margin = "0 auto";
      const r = open(holder, layout, options);
      RoomMap.flat = false;
      return r;
    };
    // A found table: the whole room with the table picked; the tables are big enough here
    // that no zoom is needed.
    RoomMap.find = function (holder, layout, table, options = {}) {
      return RoomMap.open(holder, layout, { ...options, pick: table });
    };
    return;
  }
  const side = document.createElement("aside");
  side.className = "side";
  const box = document.createElement("div");
  box.className = "sidebox";
  side.appendChild(box);
  document.body.appendChild(side);
  let last = null;
  let seq = 0;
  function draw(call) {
    last = call; seq++;
    const layout = call.layout; layoutSeen = layout;
    const pw = box.clientWidth, ph = box.clientHeight;
    const flatScale = Math.min(pw / layout.width, ph / layout.height);
    const turnScale = Math.min(pw / layout.height, ph / layout.width);
    RoomMap.flat = flatScale >= turnScale;
    const o = { ...call.options };
    if (call.table) o.pick = call.table;
    const geo = RoomMap.geometry(layout);
    const holder = document.createElement("div");
    box.innerHTML = "";
    box.appendChild(holder);
    // fit the whole room in the pane
    const w = Math.min(pw, ((ph - 36) * geo.W) / geo.H + 36);
    holder.style.width = w + "px";
    open(holder, layout, o);
    RoomMap.flat = false;
  }
  function visible(holder) {
    const r = holder.getBoundingClientRect();
    const col = document.getElementById("app").getBoundingClientRect();
    return r.left >= col.left - 2 && r.left < col.right - 10;
  }
  RoomMap.open = function (holder, layout, options = {}) {
    holder.innerHTML = "";
    if (visible(holder)) draw({ layout, options });
    return {};
  };
  RoomMap.find = function (holder, layout, table, options = {}) {
    holder.innerHTML = "";
    if (visible(holder)) draw({ layout, options, table });
    return {};
  };
  addEventListener("resize", () => last && draw(last));
  // A screen with no map of its own: the pane shows the whole room, with the table of the
  // screen's big table tile (a found student, a judge card, a table being walked) picked.
  let layoutSeen = null;
  const app = document.getElementById("app");
  new MutationObserver(() => {
    const before = seq;
    setTimeout(() => {
      if (seq !== before || !layoutSeen) return;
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
