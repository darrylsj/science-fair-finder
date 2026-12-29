// The finder page. It runs in two views, chosen by <body data-view="...">:
//   public - no password; anyone can look up a scholar's table
//   judge  - needs the judge code; adds the "judged" dots and the Mark as judged button

(async () => {
  const { $ } = SFF;
  let eventId = await SFF.loadEvents($("#event"));
  let layout = null;
  let map = null;
  let students = [];
  let selectedId = null;
  let chosenBracket = ""; // the bracket picked from the drop-down, remembered on this phone
  let collapsed = false; // on a phone, hide the other matches once one is picked so the answer is at the top
  let openTable = null; // the table whose "who is here" card is showing (tap a table on the map)
  const isJudgeView = document.body.dataset.view === "judge";
  let mine = []; // ids of scholars this judge has looked up, remembered on this phone
  const mineKey = () => "sff-mine-" + eventId;
  function loadMine() {
    try {
      mine = JSON.parse(localStorage.getItem(mineKey()) || "[]");
    } catch {
      mine = [];
    }
  }
  function saveMine() {
    try {
      localStorage.setItem(mineKey(), JSON.stringify(mine));
    } catch {
      // private browsing: the list just lasts until the page closes
    }
  }
  const wide = () => window.matchMedia("(min-width: 1000px)").matches; // iPad-style two-column layout

  SFF.showDemoBanner();

  // ---------- signing in ----------

  async function trySignIn(code) {
    try {
      await SFF.login(code);
      $("#gate").hidden = true;
      $("#app").hidden = false;
      await openEvent();
      return true;
    } catch (error) {
      // No answer from the server at all (not a "wrong code" reply) means we are offline.
      // Keep the judge signed in and show the last list saved on this phone.
      if (code && error.status === undefined) {
        $("#gate").hidden = true;
        $("#app").hidden = false;
        await openEvent();
        return true;
      }
      SFF.logout();
      $("#gate").hidden = false;
      $("#app").hidden = true;
      $("#gateError").textContent = code ? error.message : "";
      return false;
    }
  }

  if (isJudgeView) {
    $("#gateForm").addEventListener("submit", (e) => {
      e.preventDefault();
      trySignIn($("#code").value);
    });
    $("#signout").addEventListener("click", (e) => {
      e.preventDefault();
      SFF.logout();
      location.reload();
    });
  }

  // ---------- data ----------

  const rosterKey = () => (isJudgeView ? "judge-" : "public-") + eventId;

  async function refresh() {
    let offlineSince = null;
    try {
      const data = await SFF.api(`/events/${eventId}/students`);
      students = data.students;
      SFF.saveRoster(rosterKey(), students); // keep a copy on this phone in case the connection drops
    } catch (error) {
      if (error.status === 401 && isJudgeView) return trySignIn("");
      // No connection: fall back to the last list this phone downloaded.
      const saved = SFF.savedRoster(rosterKey());
      if (saved) {
        if (students.length === 0) students = saved.students;
        offlineSince = saved.at;
      } else {
        $("#status").textContent = "No connection yet - this will fill in when you are back online";
        return;
      }
    }
    // The public view does not show judging brackets. The server does not send them to visitors;
    // this also clears any left in a list this phone saved before that change.
    if (!isJudgeView) for (const s of students) s.bracket = "";
    const here = students.filter((s) => s.status === "here").length;
    const absent = students.filter((s) => s.status === "absent").length;
    const summary = students.length
      ? `${here} of ${students.length} scholars have arrived` + (absent ? ` · ${absent} absent` : "")
      : "No roster loaded for this fair yet";
    // Always say how fresh the list is: venue Wi-Fi comes and goes.
    $("#status").textContent = offlineSince
      ? `Offline - showing the list saved at ${SFF.clock(offlineSince)}. ${summary}.`
      : `${summary} · updated ${SFF.clock(Date.now())}`;
    $("#dot").classList.toggle("off", Boolean(offlineSince));
    fillBrackets();
    renderResults();
    renderBracket();
    renderFound();
    renderMine();
    renderTable(); // someone at the open table may have just arrived
  }

  // ---------- judging brackets ----------

  // The bracket being shown: one typed into the search box wins over the one in the drop-down.
  function activeBracket() {
    return SFF.bracketIn(students, $("#q").value) || (students.some((s) => s.bracket === chosenBracket) ? chosenBracket : "");
  }

  // Fills the drop-down with this fair's brackets (it stays hidden until the roster has brackets).
  function fillBrackets() {
    const list = SFF.bracketList(students);
    $("#bracketBar").hidden = list.length === 0;
    const select = $("#bracket");
    if (select.options.length === list.length + 1) return (select.value = list.includes(chosenBracket) ? chosenBracket : "");
    select.innerHTML = '<option value="">Choose...</option>';
    for (const bracket of list) {
      const option = document.createElement("option");
      option.value = bracket;
      option.textContent = bracket + "  (" + students.filter((s) => s.bracket === bracket).length + " scholars)";
      select.appendChild(option);
    }
    select.value = list.includes(chosenBracket) ? chosenBracket : "";
  }

  // One row for a scholar: name, Entry ID, bracket, project, and the chip saying where they are.
  function scholarRow(s, onPress) {
    const row = document.createElement("div");
    if (s.id === selectedId) row.className = "sel";
    const who = document.createElement("div");
    who.className = "who";
    const name = document.createElement("b");
    name.textContent = s.name;
    if (s.number) {
      const number = document.createElement("i");
      number.textContent = "#" + s.number;
      name.appendChild(number);
    }
    const sub = document.createElement("span");
    sub.textContent = [s.grade && "Grade " + s.grade, s.category, s.bracket && "Bracket " + s.bracket].filter(Boolean).join(" · ");
    const project = document.createElement("em");
    project.textContent = s.title || "";
    who.append(name, sub, project);
    if (isJudgeView) who.appendChild(SFF.judgedDots(s)); // one dot per judge who has judged this entry
    row.append(who, SFF.chip(SFF.chipFor(s)));
    SFF.asButton(row, onPress);
    return row;
  }

  // The card listing everyone in the chosen bracket, with how many this judge has finished.
  function renderBracket() {
    const bracket = activeBracket();
    const group = students.filter((s) => s.bracket === bracket).sort((a, b) => String(a.number).localeCompare(String(b.number)));
    $("#bracketCard").hidden = !bracket;
    if (!bracket) return;
    const coming = group.filter((s) => s.status !== "absent");
    $("#bracketTitle").textContent = `Bracket ${bracket} · ${group.length} scholars`;
    $("#bracketProgress").hidden = !isJudgeView;
    if (isJudgeView) {
      const done = coming.filter((s) => s.mine).length;
      $("#bracketFill").style.width = (coming.length ? (100 * done) / coming.length : 0) + "%";
      $("#bracketCount").textContent =
        `You have judged ${done} of ${coming.length}` + (group.length > coming.length ? ` (${group.length - coming.length} absent)` : "");
    }
    const list = $("#bracketList");
    list.innerHTML = "";
    for (const s of group) list.appendChild(scholarRow(s, () => select(s.id, true)));
    if (!selectedId) showBracketOnMap(false);
  }

  function showBracketOnMap(zoom) {
    const bracket = activeBracket();
    if (!bracket || !map) return;
    map.highlightMany(students.filter((s) => s.bracket === bracket && s.table && s.status !== "absent"), zoom);
  }

  // Draws (or redraws) the map, turned a quarter turn on an upright phone.
  let mapTurned = null;
  function drawMapNow() {
    mapTurned = SFF.portraitPhone();
    map = SFF.drawMap($("#map"), layout, { turn: mapTurned, onTable: showTable, onZoom: (zoomed) => ($("#zoomAll").disabled = !zoomed) });
    $("#turnNote").hidden = !mapTurned;
  }

  async function openEvent() {
    layout = await SFF.loadLayout(eventId);
    students = [];
    drawMapNow();
    SFF.drawLegend($("#legend"), layout);
    $("#mapTitle").textContent = layout.venue;
    selectedId = null;
    closeTable();
    $("#q").value = "";
    $("#bracket").innerHTML = "";
    try {
      chosenBracket = localStorage.getItem("sff-bracket-" + eventId) || "";
    } catch {
      chosenBracket = "";
    }
    loadMine();
    await refresh();
    loadJudges();
  }

  // The bracket this judge judges: their name picked from the judge list, else the bracket
  // picked in the drop-down. A mark counts only for scholars in that bracket.
  function myBracket() {
    const option = $("#judgeName") && $("#judgeName").selectedOptions[0];
    return (option && option.dataset.bracket) || chosenBracket || "";
  }

  // ---------- the judge list ----------
  // If the desk has uploaded the judge list, a judge picks their own name and the page
  // jumps to the bracket they were assigned. The choice is remembered on this phone.
  async function loadJudges() {
    const bar = document.getElementById("whoBar");
    if (!bar || !isJudgeView) return;
    let judges = [];
    try {
      judges = (await SFF.api(`/events/${eventId}/judges`)).judges;
    } catch {
      judges = []; // offline or an older server: the bracket drop-down still works
    }
    bar.hidden = judges.length === 0;
    const select = $("#judgeName");
    select.innerHTML = '<option value="">Pick your name...</option>';
    let saved = "";
    try {
      saved = localStorage.getItem("sff-judge-" + eventId) || "";
    } catch {
      saved = "";
    }
    judges.forEach((judge, i) => {
      const option = document.createElement("option");
      option.value = String(i);
      option.dataset.bracket = judge.bracket;
      option.textContent = `${judge.name}  (${judge.bracket})`;
      if (judge.name + "|" + judge.bracket === saved) option.selected = true;
      select.appendChild(option);
    });
    select.onchange = () => {
      const option = select.selectedOptions[0];
      if (!option || !option.dataset.bracket) return;
      try {
        localStorage.setItem("sff-judge-" + eventId, option.textContent.replace(/\s+\((.*)\)$/, "|$1"));
      } catch {
        // private browsing: it just lasts until the page closes
      }
      $("#bracket").value = option.dataset.bracket;
      $("#bracket").dispatchEvent(new Event("change"));
    };
  }

  // ---------- drawing ----------

  function renderResults() {
    const list = $("#results");
    const query = $("#q").value;
    // A bracket typed into the box is shown in the bracket card instead of here.
    const typedBracket = SFF.bracketIn(students, query);
    const matches = typedBracket ? [] : SFF.search(students, query).slice(0, 8);
    list.innerHTML = "";
    if (collapsed && selectedId && !wide()) {
      if (matches.length > 1) {
        const more = document.createElement("div");
        more.className = "more";
        more.textContent = `Show all ${matches.length} matches`;
        SFF.asButton(more, () => {
          collapsed = false;
          renderResults();
        });
        list.appendChild(more);
      }
      return;
    }
    $("#noMatch").hidden = !(query.trim() && matches.length === 0) || Boolean(typedBracket);
    $("#howTo").hidden = Boolean(query.trim());
    for (const s of matches) list.appendChild(scholarRow(s, () => select(s.id, true)));
    // Only one match? Show it straight away.
    if (matches.length === 1 && selectedId !== matches[0].id) select(matches[0].id, false);
  }

  // tapped = the judge tapped a row (as opposed to us auto-picking the only match while they type)
  function select(id, tapped) {
    selectedId = id;
    if (tapped) closeTable(); // the answer card takes over from the table card
    if (tapped) collapsed = true;
    if (tapped && !mine.includes(id)) {
      mine.unshift(id);
      mine = mine.slice(0, 20);
      saveMine();
    }
    renderResults();
    renderBracket();
    renderFound(tapped);
    renderMine();
    if (tapped && document.activeElement) document.activeElement.blur(); // hide the phone keyboard
  }

  function renderFound(scroll) {
    const s = students.find((x) => x.id === selectedId);
    $("#found").hidden = !s;
    // On a phone, a picked scholar brings the map up right under the answer (see .picked in app.css),
    // so the judge does not have to scroll past the whole bracket list to see the table.
    document.body.classList.toggle("picked", Boolean(s));
    if (!s) {
      map && map.highlight(null);
      showBracketOnMap(false); // nobody picked: light the whole bracket again, if one is chosen
      return;
    }
    const table = layout.tables.find((t) => t.id === s.table);
    // Tables are shared: say who else is at this one.
    const mates = s.table ? students.filter((x) => x.table === s.table && x.id !== s.id && x.status !== "absent").map((x) => x.name) : [];
    $("#foundMates").textContent = mates.length ? "Also at this table: " + mates.join(", ") : "";
    const whereBits = [table && table.section + " area", s.bracket && "bracket " + s.bracket];
    $("#foundName").textContent = s.name + (s.number ? "  #" + s.number : "");
    $("#foundTitle").textContent = s.title || "";
    $("#foundDots").innerHTML = "";
    if (isJudgeView) $("#foundDots").appendChild(SFF.judgedDots(s));
    $("#judgeBar").hidden = !isJudgeView;
    if (isJudgeView) {
      const others = (s.judged || 0) - (s.mine ? 1 : 0);
      $("#judgedBtn").textContent = s.mine ? "✓ You judged this (undo)" : "Mark as judged";
      $("#judgedBtn").classList.toggle("done", Boolean(s.mine));
      // A judge's mark counts only in their own bracket, so there is no button for other brackets.
      $("#judgedBtn").style.display = myBracket() && myBracket() !== s.bracket && !s.mine ? "none" : "";
      $("#judgedInfo").textContent = others > 0 ? `${others} other judge${others === 1 ? " has" : "s have"} judged this entry` : "";
    }
    $("#foundBig").classList.toggle("wait", s.status !== "here" && s.status !== "absent");
    $("#foundBig").classList.toggle("absent", s.status === "absent");
    if (s.status === "absent") {
      // Marked as a no-show by the check-in desk: nothing to find.
      $("#foundBig").firstElementChild.textContent = "";
      $("#foundTable").textContent = "Absent";
      $("#foundWhere").textContent = "Marked absent by the check-in desk - no need to look for this scholar.";
      $("#foundMates").textContent = "";
      map.highlight(null);
    } else if (s.table) {
      $("#foundBig").firstElementChild.textContent = "Table";
      $("#foundTable").textContent = s.table;
      $("#foundWhere").textContent =
        (s.status === "here" ? "" : "Not here yet - this will be their table. ") + whereBits.filter(Boolean).join(" · ");
      map.highlight(s.table, scroll);
      // On a phone the map sits below the answer, so bring both into view.
      if (scroll && !wide()) $("#found").scrollIntoView({ behavior: "smooth", block: "start" });
    } else {
      $("#foundBig").firstElementChild.textContent = "";
      $("#foundTable").textContent = s.status === "here" ? "Here" : "Not here yet";
      $("#foundWhere").textContent =
        s.status === "here" ? "Arrived, but no table recorded yet. Ask at Scholar/Judge Support." : "This page updates by itself when they arrive.";
      map.highlight(null);
    }
  }

  // The judge's own short list, with live table numbers.
  function renderMine() {
    const box = $("#mine");
    box.innerHTML = "";
    const list = mine.map((id) => students.find((s) => s.id === id)).filter(Boolean);
    $("#mineCard").hidden = list.length === 0;
    for (const s of list) {
      const button = document.createElement("button");
      button.type = "button";
      if (s.id === selectedId) button.className = "on";
      if (isJudgeView && s.mine) {
        const dot = document.createElement("span");
        dot.className = "dots";
        dot.innerHTML = '<i class="mine"></i>';
        dot.style.margin = "0";
        button.appendChild(dot);
      }
      const table = document.createElement("b");
      table.textContent = s.status === "absent" ? "absent" : s.table || "…";
      if (s.status !== "here") table.className = "wait";
      const remove = document.createElement("span");
      remove.className = "x";
      remove.textContent = "×";
      remove.setAttribute("aria-label", "Remove " + s.name);
      remove.addEventListener("click", (e) => {
        e.stopPropagation();
        mine = mine.filter((id) => id !== s.id);
        saveMine();
        renderMine();
      });
      button.append(document.createTextNode(s.name), table, remove);
      button.addEventListener("click", () => select(s.id, true));
      box.appendChild(button);
    }
  }

  // ---------- who is at this table? ----------

  // The card that opens when a table on the map is tapped. Tapping a scholar in it picks them.
  const tableCard = SFF.tableCard({
    onPick: (id) => select(id, true),
    onClose: closeTable,
  });

  // A table on the map was tapped. Tapping the same table again closes its card
  // (or brings the card back up, if it was tucked away).
  function showTable(tableId) {
    if (openTable === tableId) return tableCard.isDown() ? tableCard.bringBack() : closeTable();
    openTable = tableId;
    renderTable();
    tableCard.keepClear(() => map.box(openTable));
  }

  function closeTable() {
    openTable = null;
    tableCard.hide();
    if (map) map.mark(null);
  }

  // Fills the card for the open table. Called again whenever the list changes, so it stays current.
  function renderTable() {
    const table = openTable && layout.tables.find((t) => t.id === openTable);
    if (!table) return;
    // Absent scholars are left out here, the same as on the rest of this page.
    const here = students
      .filter((s) => s.table === openTable && s.status !== "absent")
      .sort((a, b) => a.name.localeCompare(b.name));
    tableCard.show(table, here, { layout, empty: "Nobody at this table yet." });
    map.mark(openTable);
  }

  // ---------- wiring ----------

  $("#q").addEventListener("focus", closeTable); // the card would sit on top of the phone keyboard
  $("#q").addEventListener("input", () => {
    collapsed = false;
    selectedId = null;
    renderResults();
    renderBracket();
    renderFound();
  });
  // Picking a bracket from the drop-down: remembered on this phone for the day.
  $("#bracket").addEventListener("change", () => {
    chosenBracket = $("#bracket").value;
    try {
      localStorage.setItem("sff-bracket-" + eventId, chosenBracket);
    } catch {
      // private browsing: it just lasts until the page closes
    }
    $("#q").value = "";
    selectedId = null;
    collapsed = false;
    renderResults();
    renderBracket();
    renderFound();
    showBracketOnMap(true);
    if (chosenBracket && !wide()) $("#bracketCard").scrollIntoView({ behavior: "smooth", block: "start" });
  });
  $("#bracketAll").addEventListener("click", (e) => {
    e.preventDefault();
    selectedId = null;
    renderResults();
    renderBracket();
    renderFound();
    showBracketOnMap(true);
    if (!wide()) $("#mapCard").scrollIntoView({ behavior: "smooth", block: "start" });
  });
  // Mark (or un-mark) the selected entry as judged by this judge.
  $("#judgedBtn").addEventListener("click", async () => {
    const s = students.find((x) => x.id === selectedId);
    if (!s) return;
    const done = !s.mine;
    s.judged = (s.judged || 0) + (done ? 1 : -1); // show it right away
    s.mine = done ? 1 : 0;
    renderResults();
    renderBracket();
    renderFound();
    renderMine();
    try {
      await SFF.api(`/events/${eventId}/judged`, { method: "POST", body: { id: s.id, done, bracket: myBracket() } });
    } catch (error) {
      // The save did not go through: put the screen back the way it was, so "You judged this"
      // never stays up for something the server does not have. The message stays until tapped away.
      s.judged = Math.max(0, (s.judged || 0) + (done ? -1 : 1));
      s.mine = done ? 0 : 1;
      renderResults();
      renderBracket();
      renderFound();
      renderMine();
      const why = error.status === undefined ? "no connection" : error.message;
      SFF.toast(`NOT saved (${why}). ${s.name} is ${done ? "not marked as judged" : "still marked as judged"} - try again when you are back online.`, 60000, {
        label: "OK",
        onPress: () => {},
      });
      return;
    }
    refresh();
  });

  // Turning the phone switches between the upright map and the poster view.
  window.addEventListener("resize", () => {
    if (!layout || SFF.portraitPhone() === mapTurned) return;
    drawMapNow();
    renderFound();
    renderTable();
  });

  $("#zoomIn").addEventListener("click", () => map.zoomIn());
  $("#zoomOut").addEventListener("click", () => map.zoomOut());
  $("#zoomAll").addEventListener("click", () => map.wholeRoom());
  $("#event").addEventListener("change", () => {
    eventId = $("#event").value;
    openEvent();
  });

  SFF.live(
    (changedEvent) => {
      if (!$("#app").hidden && (changedEvent === null || changedEvent === eventId)) refresh();
    },
    (isLive) => $("#dot").classList.toggle("live", isLive)
  );

  if (isJudgeView) {
    const saved = SFF.savedCode();
    if (saved) trySignIn(saved);
    else $("#gate").hidden = false;
  } else {
    // Public view: no password. Just show the finder.
    $("#app").hidden = false;
    openEvent();
  }
})();
