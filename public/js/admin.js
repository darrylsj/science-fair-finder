// The check-in desk: tap "Arrived" as each scholar checks in. Tables come from the seating plan.

(async () => {
  const { $ } = SFF;
  let eventId = await SFF.loadEvents($("#event"));
  let layout = null;
  let map = null;
  let students = [];
  let selectedId = null;
  let filter = "waiting";
  let openTable = null; // the table whose "who is here" card is showing (tap a table with nobody picked)
  // Which grades this desk is checking in ("" = all). Each of the four desks picks its own.
  let station = (() => {
    try {
      return localStorage.getItem("sff-station") || "";
    } catch {
      return "";
    }
  })();
  const atStation = (s) => !station || station.split(",").includes(String(s.grade).trim());
  const wide = () => window.matchMedia("(min-width: 1000px)").matches;
  const deskName = ""; // room to record who did each check-in later; today there is one shared password

  SFF.showDemoBanner().then((config) => {
    if (config.demo) $("#qrCode").value = config.demoJudgeCode;
  });
  // Printable posters: one QR code for judges (carries the judge code), one for visitors (no code).
  $("#qrGo").addEventListener("click", () => {
    const code = $("#qrCode").value.trim();
    if (!code) return SFF.toast("Type the judge code first.");
    window.open("/poster.html#code=" + encodeURIComponent(code), "_blank");
  });
  $("#qrPublic").addEventListener("click", () => window.open("/poster.html#public", "_blank"));
  $("#qrPublicSheet").addEventListener("click", () => window.open("/poster.html#public&sheet", "_blank"));
  $("#qrSheet").addEventListener("click", () => {
    const code = $("#qrCode").value.trim();
    if (!code) return SFF.toast("Type the judge code first.");
    window.open("/poster.html#code=" + encodeURIComponent(code) + "&sheet", "_blank");
  });
  $("#lists").addEventListener("click", () => window.open("/lists.html#" + eventId, "_blank"));

  // ---------- signing in ----------

  async function trySignIn(code) {
    try {
      const result = await SFF.login(code);
      if (result.role !== "admin") {
        // A judge (or a phone still signed in as a judge) opened this page. This is a "wrong code"
        // answer, not a lost connection, so it must NOT fall into the offline path below.
        const wrongRole = new Error("That is the judge code. The check-in desk has its own password.");
        wrongRole.wrongRole = true;
        throw wrongRole;
      }
      $("#gate").hidden = true;
      $("#app").hidden = false;
      await openEvent();
    } catch (error) {
      // Offline (no reply at all): stay signed in and show the last saved list, read-only.
      if (code && error.status === undefined && !error.wrongRole) {
        $("#gate").hidden = true;
        $("#app").hidden = false;
        return openEvent();
      }
      // A judge keeps their judge sign-in for the judge page; anything else is forgotten.
      if (!error.wrongRole) SFF.logout();
      $("#gate").hidden = false;
      $("#app").hidden = true;
      $("#gateError").textContent = code ? error.message : "";
    }
  }
  $("#gateForm").addEventListener("submit", (e) => {
    e.preventDefault();
    trySignIn($("#code").value);
  });
  $("#signout").addEventListener("click", (e) => {
    e.preventDefault();
    SFF.logout();
    location.reload();
  });

  // ---------- data ----------

  async function refresh() {
    let offline = false;
    try {
      students = (await SFF.api(`/events/${eventId}/students`)).students;
      SFF.saveRoster("desk-" + eventId, students);
    } catch (error) {
      if (error.status === 401) return trySignIn("");
      offline = true;
      const saved = SFF.savedRoster("desk-" + eventId);
      if (saved && students.length === 0) students = saved.students;
    }
    $("#dot").classList.toggle("off", offline);
    const here = students.filter((s) => s.status === "here").length;
    const absent = students.filter((s) => s.status === "absent").length;
    const noTable = students.filter((s) => !s.table && s.status !== "absent").length;
    $("#status").textContent = students.length
      ? `${here} of ${students.length} arrived · ${students.length - here - absent} waiting · ${absent} absent` +
        (noTable ? ` · ${noTable} with no table` : "") + ` · ${students.filter((x) => x.judged).length} judged`
      : "No roster yet - open Roster tools below";
    if (offline) $("#status").textContent = "OFFLINE - check-ins will not save until the connection is back. " + $("#status").textContent;
    drawOnMap();
    renderList();
    renderAssign();
    renderRecent();
    renderTable(); // keeps the open table card current as other desks check scholars in
  }

  // Shades the board spots on the map (or, on maps without spots, shows a count per table).
  function drawOnMap() {
    map.fill(students);
    if (map.hasSpots) return;
    const counts = {};
    for (const s of students) if (s.table) counts[s.table] = (counts[s.table] || 0) + 1;
    map.counts(counts);
  }

  // The last few check-ins from every desk, newest first.
  function renderRecent() {
    const list = $("#recent");
    list.innerHTML = "";
    const latest = students.filter((s) => s.status === "here" && s.checkedInAt).sort((a, b) => b.checkedInAt - a.checkedInAt).slice(0, 6);
    for (const s of latest) {
      const li = document.createElement("li");
      const minutes = Math.max(0, Math.round((Date.now() - s.checkedInAt) / 60000));
      const when = minutes < 1 ? "just now" : minutes < 60 ? minutes + " min ago" : Math.round(minutes / 60) + " h ago";
      const what = document.createElement("div");
      what.textContent = s.table ? `${s.name} → table ${s.table}` : `${s.name} (no table yet)`;
      const who = document.createElement("span");
      who.textContent = (s.by ? s.by + " · " : "") + when;
      li.append(what, who);
      li.addEventListener("click", () => select(s.id));
      list.appendChild(li);
    }
    if (latest.length === 0) list.innerHTML = '<li><span>Nobody yet.</span></li>';
  }

  // Draws (or redraws) the map, turned a quarter turn on an upright phone.
  let mapTurned = null;
  function drawMapNow() {
    mapTurned = SFF.portraitPhone();
    map = SFF.drawMap($("#map"), layout, { turn: mapTurned, onTable: tableTapped, onZoom: (zoomed) => ($("#zoomAll").disabled = !zoomed) });
    $("#turnNote").hidden = !mapTurned;
  }
  window.addEventListener("resize", () => {
    if (!layout || SFF.portraitPhone() === mapTurned) return;
    drawMapNow();
    refresh();
  });

  async function openEvent() {
    layout = await SFF.loadLayout(eventId);
    students = [];
    drawMapNow();
    SFF.drawLegend($("#legend"), layout);
    $("#mapTitle").textContent = layout.venue;
    selectedId = null;
    closeTable();
    await refresh();
  }

  // Sends a change to the server, then reloads the list.
  async function send(path, body, method = "POST") {
    try {
      const result = await SFF.api(`/events/${eventId}/${path}`, { method, body });
      await refresh();
      return result;
    } catch (error) {
      SFF.toast("Not saved: " + error.message, 5000);
      refresh(); // put the screen back to what the server really has
      return null;
    }
  }

  // ---------- drawing ----------

  function renderList() {
    const query = $("#q").value.trim();
    let rows = query ? SFF.search(students, query) : students;
    // The grade buttons and tabs only narrow the list when nothing is typed. A typed search always
    // looks at everyone, so any scholar can be found from any desk.
    if (!query) rows = rows.filter(atStation);
    if (!query && filter === "waiting") rows = rows.filter((s) => !s.status);
    if (!query && filter === "here") rows = rows.filter((s) => s.status === "here");
    if (!query && filter === "absent") rows = rows.filter((s) => s.status === "absent");
    const MAX_ROWS = query ? 20 : 8; // keep the list short so the map stays close on a phone
    const list = $("#results");
    list.innerHTML = "";
    for (const s of rows.slice(0, MAX_ROWS)) {
      const li = document.createElement("div");
      li.className = s.id === selectedId ? "deskrow sel" : "deskrow";
      const who = document.createElement("div");
      who.className = "who";
      const name = document.createElement("b");
      name.textContent = s.name;
      // Line 2 is the project, then grade and bracket; the table and the button go underneath.
      const project = document.createElement("em");
      project.textContent = s.title || "";
      if (s.number) {
        const number = document.createElement("i");
        number.textContent = "#" + s.number;
        name.appendChild(number);
      }
      const sub = document.createElement("span");
      sub.textContent = [s.grade && "Grade " + s.grade, s.bracket && "Bracket " + s.bracket, s.category].filter(Boolean).join(" · ");
      who.append(name, project, sub, SFF.judgedDots(s)); // one dot per judge who has judged this entry
      // Waiting scholars show the table they will be sent to; the Arrived button sits beside it.
      const where = s.status ? SFF.chipFor(s) : { text: s.table ? "Table " + s.table : "No table", kind: "wait" };
      const acts = document.createElement("div");
      acts.className = "acts";
      acts.appendChild(SFF.chip(where));
      li.append(who, acts);
      SFF.asButton(li, () => select(s.id));
      if (!s.status) {
        // The one-tap check-in. (A real button, so it does not also open the scholar's panel.)
        const go = document.createElement("button");
        go.type = "button";
        go.className = "go";
        go.textContent = "\u2713 Arrived";
        go.setAttribute("aria-label", "Mark " + s.name + " as arrived");
        go.addEventListener("click", (e) => {
          e.stopPropagation();
          arrive(s);
        });
        go.addEventListener("keydown", (e) => e.stopPropagation());
        acts.appendChild(go);
      }
      list.appendChild(li);
    }
    $("#more").textContent =
      rows.length > MAX_ROWS ? `Showing ${MAX_ROWS} of ${rows.length}. Type a name to narrow it down.` : rows.length === 0 ? "Nobody in this list." : "";
  }

  function select(id) {
    selectedId = id;
    if (id) closeTable(); // the dark "assign" bar takes over from the table card
    renderList();
    renderAssign();
    // Bring the map up under the dark "assign" bar so the next tap is a table.
    // (Not needed on an iPad, where the map is always showing on the right.)
    if (id && !wide()) $("#mapCard").scrollIntoView({ behavior: "smooth", block: "center" });
    // With an iPad or laptop keyboard: Enter on the name, then Enter again on "Arrived" (and back to search when done).
    const picked = students.find((x) => x.id === id);
    if (wide()) (!id ? $("#q") : picked && picked.table && !picked.status ? $("#assignHere") : $("#assignTable")).focus();
  }

  function renderAssign() {
    const s = students.find((x) => x.id === selectedId);
    $("#assign").hidden = !s;
    document.body.classList.toggle("assigning", Boolean(s)); // leaves room for the bottom bar on phones
    if (!s) {
      map.highlight(null);
      map.suggest(null);
      return;
    }
    $("#assignName").textContent = s.name;
    const state = s.status === "here" ? "Arrived" : s.status === "absent" ? "Marked absent" : "Not here yet";
    $("#assignInfo").textContent =
      [s.grade && "Grade " + s.grade, s.bracket && "bracket " + s.bracket, s.number].filter(Boolean).join(" · ") +
      ` — ${state}. ` +
      (s.table ? `Table ${s.table}${s.seat && map.hasSpots ? ", board spot " + s.seat : ""}. Tap another table on the map to move them.`
        : "No table yet: tap one in the dashed area of the map, or type the number.");
    $("#assignTable").value = s.table || "";
    $("#assignHere").hidden = s.status === "here";
    $("#assignHere").textContent = s.table ? `\u2713 Arrived (table ${s.table})` : "\u2713 Arrived";
    $("#assignAbsent").hidden = s.status === "absent";
    $("#assignUndo").hidden = !s.status;
    map.highlight(s.table || null, false, s.seat);
    map.suggest(s.table ? null : SFF.areaFor(layout, s));
  }

  // ---------- actions ----------

  const words = { here: "arrived", absent: "marked absent", "": "waiting again" };

  // Changes a scholar's status ("here", "absent" or "" for not here yet), with an Undo button.
  async function setStatus(student, status) {
    const before = student.status || "";
    student.status = status; // show it right away so the desk can move on; the save happens behind the scenes
    $("#q").value = "";
    select(null);
    if (!(await send("update", { id: student.id, status, by: deskName }))) return;
    const where = status === "here" && student.table ? ` → table ${student.table}` : "";
    SFF.toast(`${student.name}: ${words[status]}${where}`, 7000, {
      label: "Undo",
      onPress: async () => {
        if (await send("update", { id: student.id, status: before, by: deskName })) SFF.toast(`${student.name}: ${words[before]}`);
      },
    });
  }

  // The one-tap check-in. A scholar with no table in the plan needs one picked first.
  function arrive(student) {
    if (student.table) return setStatus(student, "here");
    select(student.id);
    SFF.toast(`${student.name} has no table yet - tap one on the map.`, 5000);
  }

  // Puts a scholar at a table. arrived: true also checks them in; false only changes the seating plan.
  async function seatAt(student, tableId, arrived) {
    const table = layout.tables.find((t) => t.id === String(tableId).trim());
    if (!table) return SFF.toast(`There is no table "${tableId}" on this map.`);
    const before = { table: student.table || null, status: student.status || "" }; // so Undo can put them back
    const already = students.filter((x) => x.table === table.id && x.id !== student.id && x.status !== "absent").length;
    const status = arrived ? "here" : before.status;
    student.table = table.id;
    student.status = status;
    $("#q").value = "";
    select(null);
    if (!(await send("update", { id: student.id, table: table.id, status, by: deskName }))) return;
    SFF.toast(
      `${student.name} → table ${table.id}` + (arrived ? "" : " (plan only)") + (already >= table.capacity ? ` - now ${already + 1} at a table for ${table.capacity}` : ""),
      7000,
      {
        label: "Undo",
        onPress: async () => {
          if (await send("update", { id: student.id, ...before, by: deskName })) {
            SFF.toast(before.table ? `${student.name} is back at table ${before.table}` : `${student.name} has no table again`);
          }
        },
      }
    );
  }

  function tableTapped(tableId) {
    const s = students.find((x) => x.id === selectedId);
    // Tapping a table with a scholar picked: move them if they are already here, otherwise check them in there.
    if (s) return seatAt(s, tableId, true);
    // Nobody picked: open the card showing who is at this table. Tapping the same table again closes it
    // (or brings the card back up, if it was tucked away).
    if (openTable === tableId) return tableCard.isDown() ? tableCard.bringBack() : closeTable();
    openTable = tableId;
    renderTable();
    tableCard.keepClear(() => map.box(openTable));
  }

  // ---------- who is at this table? ----------

  // The card that opens when a table is tapped. Tapping a scholar in it picks them, ready to move or check in.
  const tableCard = SFF.tableCard({
    onPick: (id) => select(id),
    onClose: closeTable,
  });

  function closeTable() {
    openTable = null;
    tableCard.hide();
    if (map) map.mark(null);
  }

  // Fills the card for the open table. The desk sees everyone seated there, absent scholars included.
  function renderTable() {
    const table = openTable && layout.tables.find((t) => t.id === openTable);
    if (!table) return;
    const here = students
      .filter((x) => x.table === openTable)
      .sort((a, b) => (a.seat || "").localeCompare(b.seat || "") || a.name.localeCompare(b.name));
    tableCard.show(table, here, { layout, spots: map.hasSpots, empty: "Empty - no scholars are seated at this table." });
    map.mark(openTable);
  }

  const picked = () => students.find((x) => x.id === selectedId);
  $("#assignForm").addEventListener("submit", (e) => {
    e.preventDefault();
    if (picked() && $("#assignTable").value.trim()) seatAt(picked(), $("#assignTable").value, true);
  });
  $("#assignPlan").addEventListener("click", () => {
    if (picked() && $("#assignTable").value.trim()) seatAt(picked(), $("#assignTable").value, false);
  });
  $("#assignHere").addEventListener("click", () => picked() && arrive(picked()));
  $("#assignAbsent").addEventListener("click", () => picked() && setStatus(picked(), "absent"));
  $("#assignUndo").addEventListener("click", () => picked() && setStatus(picked(), ""));
  $("#assignCancel").addEventListener("click", () => select(null));

  $("#q").addEventListener("focus", closeTable); // the card would sit on top of the phone keyboard
  $("#q").addEventListener("input", renderList);
  // Enter in the search box picks the first scholar in the list.
  $("#q").addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault(); // otherwise the same key press also "submits" the table box we are about to jump to
    const first = $("#results > div");
    if (first) first.click();
  });
  $("#tabs").addEventListener("click", (e) => {
    if (!e.target.dataset.f) return;
    filter = e.target.dataset.f;
    for (const b of $("#tabs").children) b.classList.toggle("on", b === e.target);
    renderList();
  });
  // The grade buttons: each check-in desk shows only its own grades. Remembered on this device.
  function showStation() {
    for (const b of $("#stations").children) b.classList.toggle("on", b.dataset.g === station);
  }
  $("#stations").addEventListener("click", (e) => {
    if (e.target.dataset.g === undefined) return;
    station = e.target.dataset.g;
    try {
      localStorage.setItem("sff-station", station);
    } catch {
      // private browsing: it just lasts until the page closes
    }
    showStation();
    renderList();
  });
  showStation();
  $("#zoomIn").addEventListener("click", () => map.zoomIn());
  $("#zoomOut").addEventListener("click", () => map.zoomOut());
  $("#zoomAll").addEventListener("click", () => map.wholeRoom());
  $("#event").addEventListener("change", () => {
    eventId = $("#event").value;
    openEvent();
  });

  $("#addForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const body = { name: $("#addName").value, number: $("#addNumber").value, grade: $("#addGrade").value, bracket: $("#addBracket").value, category: $("#addCategory").value };
    if (await send("students", body)) {
      SFF.toast("Added " + body.name);
      e.target.reset();
    }
  });

  // ---------- roster tools ----------

  $("#seed").addEventListener("click", async () => {
    if (!confirm("Replace this fair's roster with the fake test roster?")) return;
    if (await send("seed", { simulate: false })) SFF.toast("Fake roster loaded with a seating plan - nobody has arrived yet");
  });
  $("#simulate").addEventListener("click", async () => {
    if (!confirm("Replace this fair's roster with fake scholars, as if the fair were under way?")) return;
    if (await send("seed", { simulate: true })) SFF.toast("Fake roster loaded: most arrived, a few absent, a few still to come");
  });
  $("#reset").addEventListener("click", async () => {
    if (!confirm("Mark EVERY scholar as not arrived yet? The roster and the seating plan stay.")) return;
    if (await send("reset", {})) SFF.toast("All arrivals cleared");
  });
  const planned = (result) => `${result.placed} scholars seated` + (result.noRoom ? ` - ${result.noRoom} did not fit in their grade's area` : "");
  $("#plan").addEventListener("click", async () => {
    const result = await send("plan", {});
    if (result) SFF.toast(planned(result), 6000);
  });
  $("#replan").addEventListener("click", async () => {
    if (!confirm("Redo the seating plan? Everyone who has not arrived yet may get a different table.")) return;
    const result = await send("plan", { redo: true });
    if (result) SFF.toast(planned(result), 6000);
  });
  $("#unplan").addEventListener("click", async () => {
    if (!confirm("Take every scholar's table away? Arrivals are kept.")) return;
    if (await send("unplan", {})) SFF.toast("Seating plan cleared");
  });
  $("#clear").addEventListener("click", async () => {
    if (!confirm("Delete the whole roster for this fair? This cannot be undone.")) return;
    if (await send("clear", {})) SFF.toast("Roster deleted");
  });

  // Reads CSV text into a list of rows. Handles "quoted, values" too.
  function parseCsv(text) {
    const rows = [];
    let row = [];
    let cell = "";
    let quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c === '"' && text[i + 1] === '"') (cell += '"'), i++;
        else if (c === '"') quoted = false;
        else cell += c;
      } else if (c === '"') quoted = true;
      else if (c === ",") (row.push(cell), (cell = ""));
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(cell);
        rows.push(row);
        row = [];
        cell = "";
      } else cell += c;
    }
    if (cell || row.length) (row.push(cell), rows.push(row));
    return rows.filter((r) => r.some((v) => v.trim()));
  }

  function csvToStudents(text) {
    const rows = parseCsv(text);
    if (rows.length < 2) return [];
    const header = rows[0].map((h) => h.toLowerCase().trim());
    const col = (...names) => header.findIndex((h) => names.some((n) => h === n || h.includes(n)));
    const iName = col("scholar name", "student name", "full name", "name");
    const iFirst = col("first");
    const iLast = col("last");
    const iNumber = col("entry id", "project number", "project #", "project id", "number", "no.", "id");
    const iBracket = col("bracket");
    const iSeat = col("seat", "spot");
    const iGrade = col("grade");
    const iCategory = col("category", "type");
    const iTitle = col("title", "project");
    const iTable = col("table");
    const iSection = col("section", "area");
    const get = (r, i) => (i >= 0 && r[i] ? r[i].trim() : "");
    return rows.slice(1).map((r) => ({
      name: iFirst >= 0 && iLast >= 0 ? `${get(r, iFirst)} ${get(r, iLast)}`.trim() : get(r, iName),
      number: get(r, iNumber).replace(/^#/, ""),
      grade: get(r, iGrade).replace(/^grade\s*/i, ""),
      category: get(r, iCategory),
      title: get(r, iTitle),
      table: get(r, iTable),
      section: get(r, iSection),
      bracket: get(r, iBracket).replace(/^bracket\s*/i, ""),
      seat: get(r, iSeat),
    })).filter((s) => s.name || s.number);
  }

  $("#csvFile").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (file) $("#csvText").value = await file.text();
  });
  $("#csvGo").addEventListener("click", async () => {
    const rows = csvToStudents($("#csvText").value);
    if (rows.length === 0) return SFF.toast("Could not find any scholars. Is there a header row with a 'name' or 'number' column?", 4500);
    const mode = $("#csvMode").value;
    const ask = mode === "replace" ? `REPLACE the whole ${layout.name} roster with these ${rows.length} scholars? Arrivals and judged marks are lost.` : `Upload ${rows.length} rows to ${layout.name}?`;
    if (!confirm(ask)) return;
    const result = await send("import", { rows, mode });
    if (result) {
      SFF.toast(`${result.added} added, ${result.updated} updated`, 6000);
      $("#csvText").value = "";
    }
  });

  SFF.live(
    (changedEvent) => {
      if (!$("#app").hidden && (changedEvent === null || changedEvent === eventId)) refresh();
    },
    (isLive) => $("#dot").classList.toggle("live", isLive)
  );

  const saved = SFF.savedCode();
  if (saved) trySignIn(saved);
  else $("#gate").hidden = false;
})();
