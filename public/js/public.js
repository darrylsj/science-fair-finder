// The public page: a kid looking for a friend, or a family looking for their kid.
// Visitors only ever get first name and last initial from the server.
(async () => {
  const { h, icon, tile, num } = UI;
  const app = document.getElementById("app");
  const eventId = await UI.defaultEvent();
  const layout = await SFF.loadLayout(eventId);
  UI.useLayout(layout);
  let students = [];
  let query = "";
  let picked = null; // student id on the found screen
  let whole = false; // on a phone: the whole room for the picked student

  async function load() {
    try {
      students = (await SFF.api(`/events/${eventId}/students`)).students;
      SFF.saveRoster("public-" + eventId, students);
    } catch {
      // No connection: show the last list this phone saw. The live connection retries.
      const saved = SFF.savedRoster("public-" + eventId);
      if (!students.length && saved) students = saved.students;
    }
    render();
  }

  const grade = (s) => (s.grade ? `Grade ${s.grade}` : "");
  const notHere = (s) => (s.status !== "here" ? h("em.am", "Not here yet") : null);

  function home() {
    const input = h("input", { type: "search", placeholder: "Name or project", value: query, autocomplete: "off", autocapitalize: "none", enterkeyhint: "search", "aria-label": "Search by first name or project" });
    input.addEventListener("input", () => {
      query = input.value;
      renderBody();
    });
    const body = h("div.screen");
    const screen = h("div.screen", h("div.hd", h("h1", "Find a student"), h("label.sr", icon("i-s"), input)), body);
    function renderBody() {
      body.innerHTML = "";
      // The title comes back for the results, unless the phone is short (the keyboard is
      // probably up, and the search box must not jump away from the typing).
      if (window.innerHeight > 700) screen.classList.remove("short");
      if (!query.trim()) {
        const holder = h("div");
        body.append(h("div.mid", holder));
        RoomMap.open(holder, layout, { onTable: showTable });
        requestAnimationFrame(() => fitShort(holder));
        return;
      }
      const hits = UI.find(students, query).slice(0, 40);
      if (!hits.length) {
        body.append(h("p.empty", "Nobody matches that. Try a first name or a word from the project."));
        return;
      }
      body.append(h("div.cd", hits.map(({ s, by }) =>
        h("button.rw", { type: "button", onclick: () => pick(s.id) },
          tile(s.table),
          by === "title"
            ? h("div.g", h("b.ti", s.title), h("i", `${s.name}${s.grade ? ", grade " + s.grade : ""}`), notHere(s))
            : h("div.g", h("b", s.name), h("i", grade(s)), notHere(s)),
          icon("i-r"))
      )));
    }
    // A very short phone: the title gives way so the whole map fits on the screen; if it still
    // doesn't, the map gets a little smaller. Laptops and foldables size their own maps.
    function fitShort(holder) {
      const svg = holder.querySelector("svg");
      if (!svg || document.documentElement.classList.contains("w2")) return;
      const room = () => window.innerHeight - svg.getBoundingClientRect().top - 16; // 14 px of page under the map, and 2 to spare
      screen.classList.remove("short");
      svg.style.height = svg.style.width = svg.style.margin = "";
      const natural = svg.getBoundingClientRect().height;
      if (natural <= room()) return;
      screen.classList.add("short");
      const left = room();
      if (natural > left && left >= natural * 0.8) {
        // A little smaller at most (80%): tables stay big enough to read and tap; past that
        // the page scrolls, as before.
        svg.style.height = left + "px";
        svg.style.width = "auto";
        svg.style.margin = "0 auto";
      }
    }
    renderBody();
    return { screen, refresh: renderBody, focus: () => query && input.focus() };
  }

  function found(s) {
    const mapHolder = h("div", { style: "width:100%" });
    const back = h("button.rd", { type: "button", "aria-label": "Back", onclick: () => history.back() }, icon("i-l"));
    const phone = !document.documentElement.classList.contains("w2");
    // The whole room, on a phone: the student on one line, the room fitted to the rest of the
    // screen with their table still marked. Back goes to the close-up again.
    if (s.table && whole && phone) {
      const one = h("div.screen.found",
        h("div.one", back, tile(s.table), s.number ? num(s.number) : null, h("b", s.name)),
        h("div.mid", mapHolder));
      requestAnimationFrame(() => {
        const geo = RoomMap.geometry(layout);
        const space = window.innerHeight - mapHolder.getBoundingClientRect().top - 14;
        const width = mapHolder.parentElement.clientWidth - 28;
        // 12 px of white round the room, so the ring on an edge table is never cut.
        mapHolder.style.width = Math.floor(Math.min(width, ((space - 24) * geo.W) / geo.H + 24)) + "px";
        RoomMap.open(mapHolder, layout, { onTable: showTable, pick: s.table });
        mapHolder.classList.add("whole");
      });
      return one;
    }
    const screen = h("div.screen.found",
      h("div.top", back),
      // The table number and the project ID get the room; the project name is small, in full.
      h("div.hero", tile(s.table, true), s.number ? num(s.number, true) : null),
      h("div.who", h("h2", s.name), h("p", grade(s), " ", notHere(s)), s.title ? h("p.pj", s.title) : null),
      h("div.mid", mapHolder));
    requestAnimationFrame(() => {
      const space = window.innerHeight - mapHolder.getBoundingClientRect().top - 16;
      // The map takes the room left on the screen, at least 220 px. On short phones it may get
      // smaller (down to 120 px) when that makes the page fit, so a long name or project title
      // doesn't push it off the screen; when even 120 px wouldn't fit, it stays at 220 as before.
      const short = window.innerHeight < 700 && !document.documentElement.classList.contains("w2");
      // On a phone, tapping the small map shows the whole room.
      const onMini = phone ? showWhole : undefined;
      if (s.table) RoomMap.find(mapHolder, layout, s.table, short && space >= 120
        ? { height: Math.max(120, space), least: 120, onTable: showTable, onMini }
        : { height: Math.max(200, space), onTable: showTable, onMini });
      else RoomMap.open(mapHolder, layout, { onTable: showTable });
    });
    return screen;
  }

  function showTable(tableId) {
    const t = layout.tables.find((x) => x.id === tableId);
    const here = students.filter((s) => s.table === tableId).sort((a, b) => a.name.localeCompare(b.name));
    UI.sheet(
      h("div.hr", tile(tableId), h("h2", t ? t.section : `Table ${tableId}`)),
      here.length
        ? here.map((s) => h("div.pr", h("b", s.name, s.status !== "here" ? " " : "", notHere(s)), h("span", s.title)))
        : h("p.note", "Nobody at this table.")
    );
  }

  function pick(id) {
    picked = id;
    whole = false;
    history.pushState({ picked: id }, "");
    render();
    window.scrollTo(0, 0);
  }
  function showWhole() {
    whole = true;
    history.pushState({ picked, whole: true }, "");
    render();
    window.scrollTo(0, 0);
  }
  window.addEventListener("popstate", (e) => {
    picked = (e.state && e.state.picked) || null;
    whole = Boolean(e.state && e.state.whole);
    render();
  });

  let lastKey = "";
  let homeView = null;
  function render() {
    const s = picked && students.find((x) => x.id === picked);
    // A roster refresh never rebuilds what someone is looking at: the found screen only
    // redraws if that scholar's table or status changed, and the search box keeps its place.
    const key = s ? `f${s.id}|${s.table}|${s.status}|${whole}` : "home";
    if (key === lastKey) {
      if (!s && homeView && query.trim()) homeView.refresh();
      return;
    }
    lastKey = key;
    app.innerHTML = "";
    homeView = null;
    if (s) app.append(found(s));
    else {
      homeView = home();
      app.append(homeView.screen);
      homeView.focus();
    }
  }

  // A foldable opened or closed, or a phone turned: redraw the found screen so its map fits.
  // (The home screen's map and search box resize by themselves.)
  let lastSize = innerWidth + "x" + innerHeight;
  let sizeTimer = null;
  window.addEventListener("resize", () => {
    clearTimeout(sizeTimer);
    sizeTimer = setTimeout(() => {
      // Only a real change: the width, or the height by a lot (a phone's address bar
      // sliding away also fires "resize", and must not reset the map).
      const [w, h] = lastSize.split("x").map(Number);
      if (innerWidth === w && Math.abs(innerHeight - h) < 150) return;
      lastSize = innerWidth + "x" + innerHeight;
      if (picked) {
        lastKey = "";
        render();
      } else if (homeView) homeView.refresh();
    }, 250);
  });

  SFF.live(load, () => {});
  load();
})();
