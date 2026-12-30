// The admin page, three tabs: Check-in (the desk), Tables (walking the room), Judging (progress).
// The only page with last names. Roster upload, the seating plan and printing stay on /setup.html.
(async () => {
  const { h, icon, tile, num } = UI;
  const app = document.getElementById("app");
  const eventId = await UI.defaultEvent();
  const layout = await SFF.loadLayout(eventId);
  UI.useLayout(layout);
  const tables = layout.tables.slice().sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  const capacity = Object.fromEntries(layout.tables.map((t) => [t.id, t.capacity]));

  let students = [];
  let judges = [];
  let walked = [];
  let tab = "Check-in";
  let view = { name: "tab" };
  let grades = "";
  let query = "";
  let judgingBy = "Project";
  let walk = null; // { table, missing: Set, start: Set (missing when the table opened), moved: Set }

  // ---------- signing in ----------
  function gate(message) {
    const input = h("input", { type: "password", autocomplete: "off", placeholder: "Password", "aria-label": "Check-in desk password" });
    app.innerHTML = "";
    app.append(h("form.screen", { onsubmit: async (e) => {
      e.preventDefault();
      try {
        const who = await SFF.login(input.value);
        if (who.role !== "admin") throw new Error("That is the judge code. The desk needs its own password.");
        start();
      } catch (error) {
        gate(error.message);
      }
    } }, h("div.hd", h("h1", "Check-in desk"), h("label.sr", icon("i-s"), input)), message ? h("p.err", message) : null, h("div.ft", h("button.btn", { type: "submit" }, "Go"))));
    input.focus();
  }

  // ---------- data ----------
  async function load() {
    try {
      const [roster, who, done] = await Promise.all([
        SFF.api(`/events/${eventId}/students`),
        SFF.api(`/events/${eventId}/judges`),
        SFF.api(`/events/${eventId}/walked`),
      ]);
      if (roster.role !== "admin") return gate("");
      students = roster.students;
      judges = who.judges;
      walked = done.walked;
    } catch (error) {
      if (error.status === 401 || error.status === 403) return gate("");
    }
    render();
  }
  async function send(action, body) {
    try {
      return (await SFF.api(`/events/${eventId}/${action}`, { method: "POST", body })) || { ok: true };
    } catch (error) {
      UI.toast(h("div.g", h("b", "Not saved"), h("i", error.message)));
      return false;
    } finally {
      load();
    }
  }
  const byId = (id) => students.find((s) => s.id === id);
  const toFind = () => students.filter((s) => s.findReason);
  const atTable = (t) => students.filter((s) => s.table === t);
  const seated = (t) => atTable(t).filter((s) => s.status !== "absent").length;
  const projectNo = (s) => [s.number, s.grade ? "grade " + s.grade : ""].filter(Boolean).join(", ");

  // ---------- tab bar ----------
  function tabbar() {
    const n = toFind().length;
    return h("nav.tb", [["i-c", "Check-in"], ["i-t", "Tables"], ["i-b", "Judging"]].map(([ic, name]) =>
      h("button" + (tab === name ? ".on" : ""), { type: "button", onclick: async () => { if (!(await leaveWalk())) return; tab = name; go({ name: "tab" }); }, "aria-current": tab === name ? "page" : null },
        icon(ic, "lg"), name, name === "Tables" && n ? h("span.bdg", { "aria-label": `${n} to find` }, String(n)) : null)));
  }

  // ---------- check-in ----------
  function checkin() {
    const input = h("input", { type: "search", placeholder: "Name or project number", value: query, autocomplete: "off", "aria-label": "Search by name or project number" });
    const body = h("div");
    const fill = () => {
      query = input.value;
      const q = UI.normalize(query);
      const want = grades ? grades.split(",") : null;
      let rows = students.filter((s) => !want || want.includes(String(s.grade)));
      rows = q
        ? rows.filter((s) => UI.normalize(s.name).includes(q) || UI.normalize(s.number).replace(/[^a-z0-9]/g, "").includes(q.replace(/[^a-z0-9]/g, "")))
        : rows.filter((s) => s.status === "");
      rows.sort(UI.byTable);
      body.innerHTML = "";
      body.append(rows.length
        ? h("div.cd", rows.slice(0, 80).map((s) => h("div.rw",
            h("button", { type: "button", onclick: () => person(s), style: "display:contents" }, tile(s.table), h("div.g", num(s.number), h("b.nb", s.name))),
            s.status === "here" ? h("span.ok", icon("i-k"), "Arrived") : s.status === "absent" ? h("span.no", "Absent")
              : h("button.btn.sm", { type: "button", onclick: () => arrived(s) }, "Arrived"))))
        : h("p.empty", q ? "Nobody matches that." : "Everyone here has checked in."));
    };
    input.addEventListener("input", fill);
    fill();
    return h("div.screen",
      h("div.hd", h("h1", "Check-in"), h("label.sr", icon("i-s"), input),
        h("div.sg", [["", "All"], ["3,4", "3-4"], ["5,6", "5-6"], ["7,8", "7-8"], ["9,10", "9-10"]].map(([g, label]) =>
          h("button" + (grades === g ? ".on" : ""), { type: "button", onclick: () => { grades = g; go(view); } }, label)))),
      body,
      h("p.foot", h("a", { href: "/setup.html" }, "Roster, seating plan and printing")));
  }
  async function arrived(s) {
    const before = s.status;
    if (!(await send("update", { id: s.id, status: "here" }))) return;
    UI.toast([tile(s.table), h("div.g", h("b", s.name), h("i", s.table ? `Send to table ${s.table}` : "No table yet"))], () => send("update", { id: s.id, status: before }));
  }
  function person(s) {
    const sheet = UI.sheet(
      h("div.hr", tile(s.table), h("div", h("h2", s.name), h("p", projectNo(s)))),
      s.status !== "here" ? h("button.btn", { type: "button", onclick: () => { sheet.close(); arrived(s); } }, "Arrived") : null,
      h("button.btn.gy", { type: "button", onclick: () => { sheet.close(); go({ name: "move", id: s.id, back: view }); } }, "Move to another table"),
      s.status !== "absent"
        ? h("button.btn.gy.rdd", { type: "button", onclick: async () => { sheet.close(); const before = s.status; if (await send("update", { id: s.id, status: "absent" })) UI.toast(h("div.g", h("b", s.name), h("i", "Marked absent")), () => send("update", { id: s.id, status: before })); } }, "Mark absent")
        : h("button.btn.gy", { type: "button", onclick: async () => { sheet.close(); await send("update", { id: s.id, status: "" }); } }, "Not absent after all"));
  }

  // Moving someone: every green dot is one free place. A full table warns but still takes a 5th.
  function moveScreen(s) {
    const free = Object.fromEntries(tables.map((t) => [t.id, Math.max(0, capacity[t.id] - seated(t.id))]));
    const holder = h("div", { style: "width:100%" });
    requestAnimationFrame(() => RoomMap.open(holder, layout, { dots: free, pick: s.table, onTable: (t) => moveTo(s, t, view.back) }));
    return h("div.screen",
      h("div.top", h("button.rd", { type: "button", "aria-label": "Back", onclick: () => go(view.back || { name: "tab" }) }, icon("i-l")), h("b", "Move " + s.name.split(" ")[0]), h("span.rd", { style: "visibility:hidden" })),
      h("div.mid", holder));
  }
  function moveTo(s, table, back, thenHere) {
    if (table === s.table) return go(back || { name: "tab" });
    const doIt = async () => {
      const before = { table: s.table, status: s.status };
      const body = { id: s.id, table, ...(thenHere ? { status: "here" } : {}) };
      const done = await send("update", body);
      if (!done) return;
      if (walk && walk.table === table) walk.moved.add(s.id);
      go(back || { name: "tab" });
      UI.toast([tile(table), h("div.g", h("b", s.name), h("i", `Moved to table ${table}`))], () => send("update", { id: s.id, ...before, reopen: done.closed || 0 }));
    };
    const n = seated(table);
    if (n >= (capacity[table] || 4)) {
      const sheet = UI.sheet(
        h("div.wn", { style: "margin:0" }, h("b", `Table ${table} already has ${n} students`), h("i", "You can still add one more.")),
        h("button.btn", { type: "button", onclick: () => { sheet.close(); doIt(); } }, `Add as a ${ordinal(n + 1)}`),
        h("button.btn.gy", { type: "button", onclick: () => sheet.close() }, "Cancel"));
    } else doIt();
  }
  const ordinal = (n) => n + (n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th");

  // ---------- tables: walking the room ----------
  function tablesTab() {
    const n = toFind().length;
    const done = new Set(walked.map((w) => w.table));
    const missing = new Set(toFind().map((s) => s.findTable || s.table).filter(Boolean));
    const holder = h("div", { style: "width:100%" });
    requestAnimationFrame(() => RoomMap.open(holder, layout, { checks: done, missing, onTable: startWalk }));
    return h("div.screen",
      h("div.hd", { style: "padding-bottom:6px" },
        h("div.th", h("h1", "Tables"), n ? h("button.tf", { type: "button", onclick: () => go({ name: "find" }) }, `${n} to find`, icon("i-r")) : null),
        h("div.sm2", h("b", `${done.size} of ${tables.length} checked`))),
      h("div.mid", holder),
      h("p.note", "Tap a table to check who is there."));
  }
  // Leaving a table without Save (Previous, a swipe, the map button, a tab) still keeps its
  // unchecks: they go on the to-find list, but the table does not count as checked.
  // Returns false if they could not be saved: then we stay on this table, with "Not saved" showing.
  async function keepUnchecks() {
    if (!walk) return true;
    const same = walk.missing.size === walk.start.size && [...walk.missing].every((id) => walk.start.has(id));
    if (same) return true;
    const back = [...walk.start].filter((id) => !walk.missing.has(id)); // checked back on
    if (!(await send("walk", { table: walk.table, missing: [...walk.missing], back, keep: true }))) return false;
    walk.start = new Set(walk.missing);
    await load(); // so coming back to this table shows the unchecks again
    return true;
  }
  async function leaveWalk() {
    if (!(await keepUnchecks())) return false;
    walk = null;
    return true;
  }
  async function startWalk(table) {
    if (!(await keepUnchecks())) return;
    const missing = atTable(table).filter((s) => s.findReason === "walk").map((s) => s.id);
    walk = { table, missing: new Set(missing), start: new Set(missing), moved: new Set() };
    go({ name: "walk" });
  }
  function walkScreen() {
    const i = tables.findIndex((t) => t.id === walk.table);
    const people = atTable(walk.table).filter((s) => s.status !== "absent").sort((a, b) => a.name.localeCompare(b.name));
    const changed = walk.missing.size > 0;
    const next = async () => {
      if (!(await send("walk", { table: walk.table, missing: [...walk.missing] }))) return;
      walk.start = new Set(walk.missing); // saved: nothing left to keep
      const after = tables[i + 1];
      if (after) startWalk(after.id);
      else {
        walk = null;
        go({ name: "tab" });
      }
    };
    const screen = h("div.screen.walk",
      h("div.top", h("button.rd", { type: "button", "aria-label": "Previous table", disabled: i <= 0, onclick: () => startWalk(tables[i - 1].id) }, icon("i-l")),
        h("b", `${i + 1} of ${tables.length}`), h("button.rd", { type: "button", "aria-label": "Back to the map", onclick: async () => { if (await leaveWalk()) go({ name: "tab" }); } }, icon("i-m"))),
      h("div.hero", tile(walk.table, true), h("div", h("h2", "Who\u2019s here?"), h("p", "Tap anyone who isn\u2019t"))),
      h("div.cd",
        people.map((s) => {
          const away = walk.missing.has(s.id);
          return h("button.rw" + (away ? ".mis" : ""), { type: "button", "aria-pressed": away ? "false" : "true", onclick: () => {
            away ? walk.missing.delete(s.id) : walk.missing.add(s.id);
            // Where the Save bar is pinned (short phones), stay where the list was scrolled,
            // so the row just tapped stays in view; elsewhere, as before.
            if (matchMedia("(max-height: 699px)").matches && !document.documentElement.classList.contains("w2")) {
              UI.hideToast();
              render();
            } else go({ name: "walk" });
          } },
            h("span.cb" + (away ? "" : ".on"), away ? null : icon("i-k")), h("div.g", h("b", s.name), h("i", s.number)),
            away ? h("em.am", "Not here") : walk.moved.has(s.id) ? h("em.am", "Moved here") : null);
        }),
        h("button.rw.ad2", { type: "button", onclick: () => go({ name: "other" }) }, icon("i-p"), h("b", "Someone else is here"))),
      h("div.ft", { style: "margin-top:auto" },
        h("button.rd.bg", { type: "button", "aria-label": "Previous table", disabled: i <= 0, onclick: () => startWalk(tables[i - 1].id) }, icon("i-l")),
        h("button.btn", { type: "button", onclick: next }, changed || walk.moved.size ? "Save, next table" : "All here, next table")));
    UI.swipe(screen, (d) => {
      const t = tables[i + d];
      if (t) startWalk(t.id);
    }, () => {});
    return screen;
  }
  function otherScreen() {
    const input = h("input", { type: "search", inputmode: "search", placeholder: "Number off their board, or name", autocomplete: "off", "aria-label": "Project number or name" });
    const body = h("div");
    const fill = () => {
      const q = UI.normalize(input.value).replace(/[^a-z0-9 ]/g, "");
      body.innerHTML = "";
      if (!q) return;
      const hits = students.filter((s) => s.table !== walk.table && (UI.normalize(s.number).replace(/[^a-z0-9]/g, "").includes(q.replace(/ /g, "")) || UI.normalize(s.name).includes(q))).slice(0, 6);
      if (!hits.length) return body.append(h("p.empty", "Nobody matches that."));
      const n = seated(walk.table);
      const full = n >= (capacity[walk.table] || 4);
      body.append(h("div.cd", hits.map((s) => h("div.rw", tile(s.table), h("div.g", h("b", s.name), h("i", s.number), h("i", s.table ? `Listed at table ${s.table}` : "No table yet"))))));
      if (hits.length === 1) {
        if (full) body.append(h("div.wn", h("b", `Table ${walk.table} already has ${n} students`), h("i", "You can still add one more.")));
        body.append(h("div.ft", h("button.btn", { type: "button", onclick: () => move(hits[0]) }, full ? `Add as a ${ordinal(n + 1)}` : `Move to table ${walk.table}`)));
      }
    };
    const move = async (s) => {
      const before = { table: s.table, status: s.status };
      const done = await send("update", { id: s.id, table: walk.table, status: "here" });
      if (!done) return;
      walk.moved.add(s.id);
      go({ name: "walk" });
      UI.toast([tile(walk.table), h("div.g", h("b", s.name), h("i", `Moved to table ${walk.table}`))], () => send("update", { id: s.id, ...before, reopen: done.closed || 0 }));
    };
    input.addEventListener("input", fill);
    setTimeout(() => input.focus(), 0);
    return h("div.screen",
      h("div.top", h("button.rd", { type: "button", "aria-label": "Back", onclick: () => go({ name: "walk" }) }, icon("i-l"))),
      h("div.hd", { style: "padding-top:0" }, h("h1", `Who\u2019s at table ${walk.table}?`), h("label.sr", icon("i-s"), input)), body);
  }
  function findScreen() {
    const list = toFind().sort(UI.byTable);
    return h("div.screen",
      h("div.top", h("button.rd", { type: "button", "aria-label": "Back", onclick: () => go({ name: "tab" }) }, icon("i-l"))),
      h("div.hd", { style: "padding-top:0" }, h("h1", list.length ? `${list.length} to find` : "Nobody to find")),
      list.map((s) => h("div.cd.fd",
        h("div.rw", tile(s.findTable || s.table), h("div.g", h("b", s.name), h("i", s.number),
          h("i", s.findReason === "judge" ? `Flagged by Judge ${s.findBy || ""}`.trim() : "Unchecked on the walk"))),
        h("div.two",
          h("button.btn.sm", { type: "button", onclick: () => go({ name: "move", id: s.id, back: { name: "find" } }) }, "Pick table"),
          h("button.btn.sm.gy", { type: "button", onclick: () => send("update", { id: s.id, status: "absent" }) }, "Absent")))));
  }

  // ---------- judging progress ----------
  function judging() {
    const left = students.filter((s) => s.bracket && !Number(s.judged));
    const total = students.filter((s) => s.bracket).length;
    const pct = total ? Math.round((100 * (total - left.length)) / total) : 0;
    let body;
    if (judgingBy === "Project") {
      body = left.length
        ? h("div.cd", left.sort(UI.byTable).map((s) => h("div.rw", tile(s.table), h("div.g", num(s.number), h("i", s.name)))))
        : h("p.empty", total ? "Everything has been judged." : "No brackets loaded yet.");
    } else if (judgingBy === "Bracket") {
      const groups = {};
      for (const s of students) if (s.bracket) (groups[s.bracket] = groups[s.bracket] || []).push(s);
      const rows = Object.entries(groups).map(([b, list]) => ({ b, n: list.length, k: list.filter((s) => Number(s.judged)).length }))
        .sort((a, b) => a.k / a.n - b.k / b.n || a.b.localeCompare(b.b, undefined, { numeric: true }));
      body = h("div.cd", rows.map((r) => h("div.rw.br2", h("div.g", h("div.ln", h("b", "Bracket " + r.b), h("i", `${r.k} of ${r.n}`)), h("div.pg", h("i", { style: `width:${(100 * r.k) / r.n}%` }))))));
    } else {
      const rows = judges.map((j) => {
        const list = students.filter((s) => s.bracket === j.bracket);
        const n = list.length;
        const doneAll = list.filter((s) => Number(s.judged)).length;
        const mineN = list.filter((s) => Number(s.judged) && s.judgedBy === j.name).length;
        return { j, n, k: doneAll, a: n ? (100 * mineN) / n : 0, b: n ? (100 * (doneAll - mineN)) / n : 0 };
      }).sort((x, y) => (x.n ? x.k / x.n : 1) - (y.n ? y.k / y.n : 1) || x.j.name.localeCompare(y.j.name));
      body = rows.length
        ? h("div.cd", rows.map((r) => h("div.rw.br2", h("span.jd", icon("i-j")), h("div.g", h("div.ln", h("b", shortName(r.j.name)), h("i", `${r.k} of ${r.n}`)), h("div.pg", h("i", { style: `width:${r.a}%` }), h("i.t2", { style: `width:${r.b}%` }))))))
        : h("p.empty", "No judge list loaded yet.");
    }
    return h("div.screen",
      h("div.hd", h("h1", `${left.length} left to judge`), h("div.pg", h("i", { style: `width:${pct}%` })),
        h("div.sg", ["Project", "Bracket", "Judge"].map((b) => h("button" + (judgingBy === b ? ".on" : ""), { type: "button", onclick: () => { judgingBy = b; go(view); } }, b)))),
      body);
  }
  function shortName(full) {
    const w = String(full).trim().split(/\s+/);
    return w.length < 2 ? full : w.slice(0, -1).join(" ") + " " + w[w.length - 1][0] + ".";
  }

  // ---------- drawing ----------
  let lastKey = "";
  function go(next) {
    UI.hideToast(); // a confirmation belongs to the screen it was made on
    view = next;
    lastKey = "";
    render();
    window.scrollTo(0, 0);
  }
  function render() {
    // Keep the search box and the walk steady while live updates arrive.
    const key = JSON.stringify([view, tab, grades, judgingBy, walk && [walk.table, [...walk.missing], [...walk.moved]], students.map((s) => [s.id, s.table, s.status, s.judged, s.findReason, s.judgedBy]), walked.length, judges.length]);
    if (key === lastKey) return;
    const typing = document.activeElement && document.activeElement.tagName === "INPUT" && lastKey && (view.name === "other" || (view.name === "tab" && tab === "Check-in"));
    if (typing) {
      // Leave the box alone, but refresh the list under it; the rest redraws once they leave the box.
      document.activeElement.dispatchEvent(new Event("input"));
      return;
    }
    lastKey = key;
    const y = window.scrollY;
    app.innerHTML = "";
    app.classList.add("ad");
    const s = view.id && byId(view.id);
    let screen;
    if (view.name === "move" && s) screen = moveScreen(s);
    else if (view.name === "walk" && walk) screen = walkScreen();
    else if (view.name === "other" && walk) screen = otherScreen();
    else if (view.name === "find") screen = findScreen();
    else screen = tab === "Tables" ? tablesTab() : tab === "Judging" ? judging() : checkin();
    app.append(screen, tabbar());
    window.scrollTo(0, y);
  }

  function start() {
    SFF.live(load, () => {});
    load();
  }
  const code = SFF.savedCode(); // read once: a #code= link is wiped from the address bar
  if (code) {
    try {
      const who = await SFF.login(code);
      if (who.role === "admin") start();
      else gate("");
    } catch (error) {
      if (error.status === undefined) start();
      else gate("");
    }
  } else gate("");
})();
