// The judge page: who is next, and which table are they at?
// A judge picks their name once; the list is their bracket. One mark by any judge is enough.
(async () => {
  const { h, icon, tile, num } = UI;
  const app = document.getElementById("app");
  const eventId = await UI.defaultEvent();
  const layout = await SFF.loadLayout(eventId);
  UI.useLayout(layout);
  const WHO_KEY = "sff-judge-v2-" + eventId;

  let students = [];
  let judges = [];
  let me = null; // { id, name, bracket }
  let view = { name: "list" }; // list | card | menu-search | found | pick | gate
  let deck = null; // { ids: [...], i } frozen while the judge is on the cards

  try {
    me = JSON.parse(localStorage.getItem(WHO_KEY) || "null");
  } catch {
    me = null;
  }
  const saveMe = () => {
    try {
      if (me) localStorage.setItem(WHO_KEY, JSON.stringify(me));
      else localStorage.removeItem(WHO_KEY);
    } catch {
      // private browsing: lasts until the page closes
    }
  };

  // ---------- signing in ----------
  function gate(message) {
    const input = h("input", { type: "text", autocomplete: "off", autocapitalize: "none", spellcheck: "false", placeholder: "Code from your judge packet", "aria-label": "Judge code" });
    const form = h("form.screen", { onsubmit: async (e) => {
      e.preventDefault();
      try {
        await SFF.login(input.value);
        start();
      } catch (error) {
        gate(error.message);
      }
    } },
      h("div.hd", h("h1", "Judge code"), h("label.sr", icon("i-s"), input)),
      message ? h("p.err", message) : null,
      h("div.ft", h("button.btn", { type: "submit" }, "Go")));
    app.innerHTML = "";
    app.append(form);
    input.focus();
  }

  // ---------- data ----------
  async function load() {
    try {
      students = (await SFF.api(`/events/${eventId}/students`)).students;
      SFF.saveRoster("judge-" + eventId, students);
      // Fetched every time: if the judge list is uploaded again, ids change and we re-match below.
      judges = (await SFF.api(`/events/${eventId}/judges`)).judges;
    } catch (error) {
      if (error.status === 401) return gate("");
      // No connection: show the last list this phone saw.
      const saved = SFF.savedRoster("judge-" + eventId);
      if (!students.length && saved) students = saved.students;
    }
    // The judge list was uploaded again: find this judge's new id by name and bracket.
    if (me && judges.length && !judges.some((j) => j.id === me.id)) {
      const again = judges.find((j) => j.name === me.name && j.bracket === me.bracket);
      me = again ? { id: again.id, name: again.name, bracket: again.bracket } : me;
      saveMe();
    }
    liveRender();
  }

  const mine = () => students.filter((s) => me && s.bracket === me.bracket);
  const isJudged = (s) => Number(s.judged) > 0;
  function ordered() {
    const list = mine().slice().sort(UI.byTable);
    return [...list.filter((s) => !isJudged(s)), ...list.filter(isJudged)];
  }
  const byWho = (s) => (Number(s.mine) ? "you" : s.judgedBy || "");

  async function post(action, body) {
    try {
      await SFF.api(`/events/${eventId}/${action}`, { method: "POST", body: { ...body, judge: me && me.id, bracket: me && me.bracket } });
    } catch (error) {
      UI.toast(h("div.g", h("b", "Not saved"), h("i", error.message)), null, true);
    }
    await load();
  }

  // ---------- who's judging ----------
  function pickName() {
    const input = h("input", { type: "search", placeholder: "Your name", autocomplete: "off", "aria-label": "Your name" });
    const list = h("div.cd");
    const fill = () => {
      const q = UI.normalize(input.value);
      list.innerHTML = "";
      const rows = judges.length
        ? judges.filter((j) => !q || UI.normalize(j.name).split(" ").some((p) => p.startsWith(q)))
            .map((j) => h("button.rw.sl", { type: "button", onclick: () => choose({ id: j.id, name: j.name, bracket: j.bracket }) },
              h("span.jd", icon("i-j")), h("div.g", h("b", j.name)), h("i", j.bracket)))
        : [...new Set(students.map((s) => s.bracket).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
            .map((b) => h("button.rw.sl", { type: "button", onclick: () => choose({ id: null, name: "", bracket: b }) },
              h("span.jd", icon("i-j")), h("div.g", h("b", "Bracket " + b))));
      list.append(...(rows.length ? rows : [h("p.empty", "No judges match that.")]));
    };
    input.addEventListener("input", fill);
    fill();
    return h("div.screen", h("div.hd", h("h1", judges.length ? "Who\u2019s judging?" : "Which bracket?"), judges.length ? h("label.sr", icon("i-s"), input) : null), list);
  }
  function choose(who) {
    me = who;
    saveMe();
    go({ name: "list" });
  }

  // ---------- the list ----------
  function top() {
    return h("div.top", h("button.jn", { type: "button", onclick: menu, "aria-label": "Judge menu" }, h("span.jd", icon("i-j")), me.name || "Bracket " + me.bracket));
  }
  function list() {
    const all = ordered();
    const left = all.filter((s) => !isJudged(s)).length;
    const pct = all.length ? Math.round((100 * (all.length - left)) / all.length) : 0;
    return h("div.screen",
      top(),
      h("div.hd", { style: "padding-top:0" }, h("h1", all.length ? `${left} left to judge` : "Nobody in this bracket yet"), h("div.pg", h("i", { style: `width:${pct}%` }))),
      all.length ? h("div.cd", all.map((s, i) => {
        const done = isJudged(s);
        const who = byWho(s);
        return h("button.rw" + (done ? ".dn" : ""), { type: "button", onclick: () => openDeck(s.id) },
          tile(s.table),
          h("div.g", num(s.number),
            h("i", done ? `${s.name}, judged${who ? " by " + who : ""}` : s.name),
            !done && Number(s.notAtTable) ? h("em.am", "Wasn\u2019t at table") : !done && s.status !== "here" ? h("em.am", "Not here yet") : null),
          done ? h("span.cb.on", icon("i-k")) : icon("i-r"));
      })) : null);
  }

  // ---------- the cards ----------
  function openDeck(id) {
    const ids = ordered().map((s) => s.id);
    deck = { ids, i: Math.max(0, ids.indexOf(id)) };
    go({ name: "card" });
  }
  function card(s, current) {
    const done = isJudged(s);
    const away = !done && Number(s.notAtTable);
    const mapHolder = h("div.lkh", { style: "margin-top:auto;width:100%" });
    const status = done
      ? [h("span.ok", icon("i-k"), "Judged"), Number(s.mine) ? h("button.lk", { type: "button", onclick: () => post("judged", { id: s.id, done: false }) }, "Undo") : h("i", byWho(s) ? "by " + byWho(s) : "")]
      : away
        ? [h("span.am.b", "Wasn\u2019t at table"), h("button.lk", { type: "button", onclick: () => post("notat", { id: s.id, on: false }) }, "Undo")]
        : [h("span.no", s.status === "here" ? "Not judged yet" : "Not here yet"), h("button.lk", { type: "button", onclick: () => post("notat", { id: s.id, on: true }) }, "Not at table?")];
    const node = h("div.jc", { "aria-hidden": current ? null : "true" },
      h("div.jh", tile(s.table, true), num(s.number, true)),
      h("div.nm2", h("b", s.name), h("span", s.title)),
      h("div.stt", status),
      mapHolder);
    node._map = mapHolder;
    node._table = s.table;
    return node;
  }
  function cards() {
    const ids = deck.ids.filter((id) => students.some((s) => s.id === id));
    deck.ids = ids;
    deck.i = Math.min(deck.i, Math.max(0, ids.length - 1));
    const s = students.find((x) => x.id === ids[deck.i]);
    if (!s) return list();
    const done = isJudged(s);
    const track = h("div.trk");
    const nodes = ids.map((id, i) => card(students.find((x) => x.id === id), i === deck.i));
    track.append(...nodes);
    const holder = h("div.deck", track);
    const place = (dx = 0, animate = true) => {
      track.style.transition = animate ? "" : "none";
      track.style.transform = `translateX(calc(${-deck.i * 100}% - ${deck.i * 12}px + ${dx}px))`;
    };
    const step = (d) => {
      const next = deck.i + d;
      if (next < 0 || next >= ids.length) return place();
      deck.i = next;
      go({ name: "card" }, true);
    };
    UI.swipe(holder, step, (dx, end) => place(end ? 0 : dx, Boolean(end)));
    const screen = h("div.screen",
      h("div.top", h("button.rd", { type: "button", "aria-label": "Back to my list", onclick: () => go({ name: "list" }) }, icon("i-l")),
        h("b", `${deck.i + 1} of ${ids.length}`), h("button.jd", { type: "button", onclick: menu, "aria-label": "Judge menu" }, icon("i-j"))),
      holder,
      h("div.ft",
        h("button.rd.bg", { type: "button", "aria-label": "Previous student", disabled: deck.i === 0, onclick: () => step(-1) }, icon("i-l")),
        done
          ? h("button.btn", { type: "button", disabled: deck.i >= ids.length - 1, onclick: () => step(1) }, "Next student", icon("i-r"))
          : h("button.btn", { type: "button", onclick: () => post("judged", { id: s.id, done: true }) }, "Mark as judged"),
        done ? null : h("button.rd.bg", { type: "button", "aria-label": "Next student", disabled: deck.i >= ids.length - 1, onclick: () => step(1) }, icon("i-r"))));
    const cur = nodes[deck.i];
    const shown = nodes.filter((n) => n === cur || Math.abs(nodes.indexOf(n) - deck.i) === 1);
    // The map takes all the room left in its own card under the status line (a card with a
    // project name has a line less). On a short phone the map gets smaller rather than push
    // the main button off the screen. (Laptops and open foldables size their own maps.)
    const fitMaps = (still) => {
      const short = window.innerHeight < 700 && !document.documentElement.classList.contains("w2");
      const least = short ? 90 : 160;
      fittedH = window.innerHeight;
      for (const n of shown) {
        const space = n.getBoundingClientRect().bottom - n.querySelector(".stt").getBoundingClientRect().bottom - 18 - 9 - (short ? 2 : 0); // 2 px to spare for rounding
        RoomMap.find(n._map, layout, n._table, { height: Math.max(least, space), least: short ? least : undefined, instant: still || n !== cur || cardsSeen.has(n._table) });
      }
      cardsSeen.add(cur._table);
    };
    requestAnimationFrame(() => {
      place(0, false);
      fitMaps(false);
    });
    // A short phone's address bar coming back takes room from the card: size the maps again
    // (no glide), so the button stays on screen.
    refitCard = () => {
      for (const n of shown) n._map.innerHTML = "";
      requestAnimationFrame(() => fitMaps(true));
    };
    return screen;
  }
  const cardsSeen = new Set(); // the glide plays once per table, not on every refresh
  let refitCard = null; // the card on screen sizes its maps again
  let fittedH = 0; // the window height the card's maps were sized for

  // ---------- menu, search, found ----------
  function menu() {
    const sheet = UI.sheet(
      h("div.hr", h("span.jd.lg", icon("i-j")), h("div", h("h2", me.name || "Judge"), h("p", "Judge, bracket " + me.bracket))),
      h("button.mn", { type: "button", onclick: () => { sheet.close(); go({ name: "search" }); } }, icon("i-s"), h("b", "Find any student")),
      h("button.mn", { type: "button", onclick: () => { sheet.close(); me = null; saveMe(); go({ name: "pick" }); } }, icon("i-w"), h("b", "Switch judge")));
  }
  let query = "";
  function search() {
    const input = h("input", { type: "search", placeholder: "Name or project", value: query, autocomplete: "off", autocapitalize: "none", "aria-label": "Find any student" });
    const body = h("div");
    const fill = () => {
      query = input.value;
      body.innerHTML = "";
      const hits = UI.find(students, query).slice(0, 40);
      if (query.trim()) body.append(hits.length ? h("div.cd", hits.map(({ s, by }) =>
        h("button.rw", { type: "button", onclick: () => go({ name: "found", id: s.id }) }, tile(s.table),
          h("div.g", by === "title" ? h("b.ti", s.title) : num(s.number), h("i", by === "title" ? s.name : `${s.name}${s.bracket ? ", bracket " + s.bracket : ""}`)), icon("i-r")))) : h("p.empty", "Nobody matches that."));
    };
    input.addEventListener("input", fill);
    fill();
    setTimeout(() => input.focus(), 0);
    return h("div.screen",
      h("div.top", h("button.rd", { type: "button", "aria-label": "Back to my list", onclick: () => go({ name: "list" }) }, icon("i-l"))),
      h("div.hd", { style: "padding-top:0" }, h("h1", "Find any student"), h("label.sr", icon("i-s"), input)), body);
  }
  function found(s) {
    const mapHolder = h("div", { style: "width:100%" });
    requestAnimationFrame(() => {
      if (s.table) RoomMap.find(mapHolder, layout, s.table, { height: Math.max(260, window.innerHeight - mapHolder.getBoundingClientRect().top - 16) });
      else RoomMap.open(mapHolder, layout);
    });
    return h("div.screen",
      h("div.top", h("button.rd", { type: "button", "aria-label": "Back", onclick: () => go({ name: "search" }) }, icon("i-l"))),
      h("div.hero", tile(s.table, true), h("div", num(s.number), h("h2", s.name), h("p", s.title))),
      h("div.mid", mapHolder));
  }

  // ---------- drawing ----------
  let lastKey = "";
  function go(next, force) {
    view = next;
    lastKey = "";
    render(force);
    window.scrollTo(0, 0);
  }
  // While a finger is on the cards, a live refresh waits until it lifts.
  let touching = false;
  let waiting = false;
  document.addEventListener("pointerdown", (e) => { touching = Boolean(e.target.closest(".deck")); });
  const lift = () => {
    touching = false;
    if (waiting) {
      waiting = false;
      setTimeout(liveRender, 350); // after the card has settled
    }
  };
  document.addEventListener("pointerup", lift);
  document.addEventListener("pointercancel", lift);

  function liveRender() {
    if (touching && view.name === "card") {
      waiting = true;
      return;
    }
    render();
  }

  function render() {
    if (!me) view = { name: "pick" };
    // A live refresh only redraws when something this screen shows has changed,
    // so a judge mid-swipe or mid-scroll is never moved.
    const shown = view.name === "card" && deck ? deck.ids : view.name === "list" ? mine().map((s) => s.id) : view.id ? [view.id] : [];
    const key = view.name + "|" + (deck ? deck.i : "") + "|" + shown.map((id) => {
      const s = students.find((x) => x.id === id);
      return s ? [s.id, s.table, s.status, s.judged, s.mine, s.judgedBy, s.notAtTable].join(",") : "";
    }).join(";") + "|" + (me ? me.bracket : "") + "|" + judges.length;
    if (key === lastKey && view.name !== "pick") return;
    if (view.name === "search" && lastKey) return; // keep the search box steady
    lastKey = key;
    const y = window.scrollY;
    app.innerHTML = "";
    const s = view.id && students.find((x) => x.id === view.id);
    app.append(
      view.name === "pick" ? pickName()
        : view.name === "card" && deck ? cards()
          : view.name === "search" ? search()
            : view.name === "found" && s ? found(s)
              : list());
    if (view.name === "list") window.scrollTo(0, y);
  }

  // A foldable opened or closed, or a phone turned: redraw the card so its map fits the new
  // size. Same card, same marks; the search screen is left alone so typing is never lost.
  let lastSize = innerWidth + "x" + innerHeight;
  let sizeTimer = null;
  window.addEventListener("resize", () => {
    clearTimeout(sizeTimer);
    sizeTimer = setTimeout(() => {
      // Only a real change: the width, or the height by a lot (a phone's address bar
      // sliding away also fires "resize", and must not reset the map).
      const [w, h] = lastSize.split("x").map(Number);
      if (innerWidth === w && Math.abs(innerHeight - h) < 150) {
        if (view.name === "card" && refitCard && Math.min(fittedH, innerHeight) < 700 && innerHeight !== fittedH) {
          lastSize = innerWidth + "x" + innerHeight;
          refitCard();
        }
        return;
      }
      lastSize = innerWidth + "x" + innerHeight;
      if (view.name === "card" || view.name === "found") {
        lastKey = "";
        liveRender();
      }
    }, 250);
  });

  function start() {
    SFF.live(load, () => {});
    load();
  }
  const code = SFF.savedCode(); // read once: a #code= link is wiped from the address bar
  if (code) {
    try {
      await SFF.login(code);
      start();
    } catch (error) {
      if (error.status === undefined) start(); // offline: keep going with what we have
      else gate("");
    }
  } else gate("");
})();
