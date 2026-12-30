// Science Fair Finder - Cloudflare Worker
//
// Two jobs:
//   1. Serve the website files in /public (Cloudflare does this automatically).
//   2. Answer /api/... requests by passing them to the FairRoom database object below.

import { DurableObject } from "cloudflare:workers";

// Codes used ONLY while the real secrets are not set (test mode, fake data).
const DEMO_JUDGE_CODE = "judge-demo";
const DEMO_ADMIN_CODE = "admin-demo";

const MAX_STUDENTS_PER_EVENT = 1000;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      const room = env.FAIR.get(env.FAIR.idFromName("gsp"));
      return room.fetch(request);
    }
    return env.ASSETS.fetch(request);
  },
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

// "Olivia Marie Sladden" -> "Olivia Marie S."   "Nicholaus Williams, Jr." -> "Nicholaus W."
// The judge and public views only ever receive this short form. Full names stay on the
// server and are sent to the check-in desk only.
function shortName(fullName) {
  const words = String(fullName || "").replace(/,/g, " ").trim().split(/\s+/).filter(Boolean);
  // Drop endings like Jr., Sr., II, III (also typed with lower-case L's) so the initial is the family name's.
  while (words.length > 1 && /^(?:[Jj][Rr]|[Ss][Rr]|II|III|IV|ll|lll)\.?$/.test(words[words.length - 1])) words.pop();
  if (words.length < 2) return words.join(" ");
  const family = words.pop();
  return words.join(" ") + " " + family[0].toUpperCase() + ".";
}

// A roster row may say where the family name starts, as Judgify's export does with its two
// name columns: { first: "Testa", last: "Ruiz Okafor" } -> "Testa R.".
// Without both parts this returns "" and shortName() works it out from the full name.
function shortFromParts(row) {
  const first = clean(row && row.first, 60).replace(/\s+/g, " ");
  const last = clean(row && row.last, 60).replace(/\s+/g, " ");
  return first && last ? `${first} ${last[0].toUpperCase()}.` : "";
}

// Judgify's "Assigned Group" -> the bracket name used on the roster, or "" when it is not a bracket.
function bracketFromGroup(group) {
  const text = String(group || "").replace(/^\s*bracket\s*/i, "").trim();
  if (/^\d{1,2}\s*-\s*\d+$/.test(text)) return text.replace(/\s+/g, "");
  const expo = text.replace(/[\s-]+/g, "").match(/^(Expo[A-Za-z]+?)(\d+)$/i);
  return expo ? `${expo[1]}-${expo[2]}` : "";
}

function clean(value, maxLength) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, maxLength);
}

// Compare two strings without leaking how many characters matched.
function sameText(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export class FairRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS students (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event TEXT NOT NULL,
        name TEXT NOT NULL,
        grade TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL DEFAULT '',
        section TEXT NOT NULL DEFAULT '',
        table_id TEXT,
        checked_in_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS students_event ON students (event);
    `);
    // Added later: who did the check-in (several people can run the desk at once).
    try {
      this.sql.exec("ALTER TABLE students ADD COLUMN checked_in_by TEXT");
    } catch {
      // column already exists
    }
    // Added later: the project number printed on the judging sheet.
    try {
      this.sql.exec("ALTER TABLE students ADD COLUMN project_no TEXT NOT NULL DEFAULT ''");
    } catch {
      // column already exists
    }
    // Added for 2027: the judging bracket (like "7-2") and where the
    // scholar is today: "" = not arrived yet, "here" = arrived, "absent" = not coming.
    // A table can now be given BEFORE the fair (the seating plan); arriving is a separate step.
    // short_name: what judges and the public see, when the roster file says where the family name
    // starts ("Testa R." for the made-up "Testa Ruiz Okafor"). Empty = worked out from the full name.
    try {
      this.sql.exec("ALTER TABLE students ADD COLUMN short_name TEXT NOT NULL DEFAULT ''");
    } catch {
      // column already exists
    }
    for (const column of ["bracket", "status"]) {
      try {
        this.sql.exec(`ALTER TABLE students ADD COLUMN ${column} TEXT NOT NULL DEFAULT ''`);
        // Rosters saved by the older version: having a table meant "checked in".
        if (column === "status") this.sql.exec("UPDATE students SET status = 'here' WHERE table_id IS NOT NULL");
      } catch {
        // column already exists
      }
    }
    // The judge list from Judgify: each judge's name and the bracket they were assigned.
    // Email addresses in that export are never stored.
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS judges (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event TEXT NOT NULL,
        name TEXT NOT NULL,
        bracket TEXT NOT NULL
      );
    `);
    // Scholars are sent to a table, not to a lettered place at it: the old letter column is dropped.
    try {
      this.sql.exec("ALTER TABLE students DROP COLUMN seat");
    } catch {
      // already gone (or never there)
    }
    // Which judges have judged which entries. A "judge" here is one phone or tablet
    // (each device gets a random id), so nobody has to create an account.
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS judged (
        student_id INTEGER NOT NULL,
        device TEXT NOT NULL,
        at INTEGER NOT NULL,
        PRIMARY KEY (student_id, device)
      );
    `);
    // Added Dec 2026: the judge's name with each mark. Marks saved before this have no name
    // (judge_name is empty) and still count as judged.
    try {
      this.sql.exec("ALTER TABLE judged ADD COLUMN judge_name TEXT NOT NULL DEFAULT ''");
    } catch {
      // column already exists
    }
    // Added Dec 29 2026: the bracket each mark was made for. A mark counts only for a scholar
    // in that bracket, so a judge from another bracket (or a scholar who moved bracket) does not
    // make them "judged" in theirs. Within a bracket, any one judge's mark still counts.
    // Marks with no bracket yet (saved before this, or while an older version ran) take the
    // scholar's bracket as it is now. Nothing is removed; the old code just ignores the column.
    try {
      this.sql.exec("ALTER TABLE judged ADD COLUMN bracket TEXT NOT NULL DEFAULT ''");
    } catch {
      // column already exists
    }
    this.stampMarks();
    // Added Dec 2026: the "to find" list. A scholar lands here when someone walking the tables
    // unchecks them ("walk"), or a judge taps "Not at table?" ("judge"). Rows are never removed:
    // when the scholar turns up (moved to a table, marked absent, judged, or the flag is taken
    // back) the row gets found_at, found_by and how. Only rows without found_at are "to find".
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS tofind (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        student_id INTEGER NOT NULL,
        reason TEXT NOT NULL,
        by_name TEXT NOT NULL DEFAULT '',
        device TEXT NOT NULL DEFAULT '',
        table_id TEXT,
        at INTEGER NOT NULL,
        found_at INTEGER,
        found_by TEXT NOT NULL DEFAULT '',
        found_how TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS tofind_open ON tofind (student_id, found_at);
    `);
    // Added Dec 2026: tables already walked (someone checked who is really there).
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS walked (
        event TEXT NOT NULL,
        table_id TEXT NOT NULL,
        by_name TEXT NOT NULL DEFAULT '',
        at INTEGER NOT NULL,
        PRIMARY KEY (event, table_id)
      );
    `);
    this.failedLogins = new Map(); // visitor address -> times of recent wrong codes
    // Lets phones keep their live connection open without waking the database.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  // ---------- access codes ----------

  get demoMode() {
    return !(this.env.ADMIN_CODE && this.env.JUDGE_CODE);
  }

  roleFor(code) {
    if (!code) return null;
    const adminCode = this.demoMode ? DEMO_ADMIN_CODE : this.env.ADMIN_CODE;
    const judgeCode = this.demoMode ? DEMO_JUDGE_CODE : this.env.JUDGE_CODE;
    if (sameText(code, adminCode)) return "admin";
    if (sameText(code.toLowerCase(), judgeCode.toLowerCase())) return "judge";
    return null;
  }

  // Slow down anyone guessing codes: 20 wrong tries in a minute from one
  // address locks that address out briefly (everyone else is unaffected).
  recentFailures(address) {
    const cutoff = Date.now() - 60_000;
    const recent = (this.failedLogins.get(address) || []).filter((t) => t > cutoff);
    this.failedLogins.set(address, recent);
    if (this.failedLogins.size > 5000) this.failedLogins.clear();
    return recent;
  }

  // ---------- helpers ----------

  // The roster for one fair. Only the check-in desk gets full names: judges and visitors get
  // first name and last initial ("Olivia S."), shortened here on the server.
  // Visitors (the public view) get names, projects and tables only - no judging brackets,
  // which are for judges and the check-in desk.
  // They are never told a scholar is absent - to a visitor that scholar is simply "not here yet".
  // Judges and the desk also get the "judged" dots: how many judges have marked each entry,
  // and whether this device is one of them.
  listStudents(event, role, device) {
    const rows = this.fullRoster(event, role, device);
    for (const row of rows) {
      // The stored short name is only ever a replacement for the full one, never sent beside it.
      const short = row.short;
      delete row.short;
      if (role === "admin") continue;
      row.name = short || shortName(row.name);
      if (role === "judge") {
        // Judges see who marked an entry (judge names shortened like scholars'), and only
        // their OWN "not at table" flag. The walk's to-find list is for the desk.
        row.judgedBy = row.judgedBy ? shortName(row.judgedBy) : "";
        delete row.findReason;
        delete row.findBy;
        delete row.findTable;
      }
    }
    if (role === "admin") return rows;
    // Sorted again, because the short names can order differently from the full ones.
    return rows.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  }

  fullRoster(event, role, device) {
    if (role === "visitor") {
      return this.sql
        .exec(
          `SELECT id, project_no AS number, name, short_name AS short, grade, category, title, section,
                  table_id AS "table", CASE WHEN status = 'here' THEN 'here' ELSE '' END AS status
           FROM students WHERE event = ? ORDER BY name COLLATE NOCASE`,
          event
        )
        .toArray();
    }
    return this.sql
      .exec(
        `SELECT s.id, s.project_no AS number, s.name, s.short_name AS short, s.grade, s.category, s.title, s.section, s.bracket,
                s.status, s.table_id AS "table", s.checked_in_at AS checkedInAt, s.checked_in_by AS "by",
                (SELECT COUNT(*) FROM judged j WHERE j.student_id = s.id AND j.bracket = s.bracket) AS judged,
                EXISTS (SELECT 1 FROM judged j WHERE j.student_id = s.id AND j.bracket = s.bracket AND j.device = ?) AS mine,
                (SELECT j.judge_name FROM judged j WHERE j.student_id = s.id AND j.bracket = s.bracket ORDER BY (j.device = ?) DESC, j.at LIMIT 1) AS judgedBy,
                EXISTS (SELECT 1 FROM tofind t WHERE t.student_id = s.id AND t.reason = 'judge' AND t.device = ? AND t.found_at IS NULL) AS notAtTable,
                f.reason AS findReason, f.by_name AS findBy, f.table_id AS findTable
         FROM students s
         LEFT JOIN tofind f ON f.id = (SELECT id FROM tofind WHERE student_id = s.id AND found_at IS NULL ORDER BY (reason = 'judge') DESC, id DESC LIMIT 1)
         WHERE s.event = ? ORDER BY s.name COLLATE NOCASE`,
        device,
        device,
        device,
        event
      )
      .toArray();
  }

  // Close every open to-find entry for a scholar: they turned up. Kept as history.
  // Returns the time it set, or 0 if nothing was open, so an Undo can re-open exactly these.
  markFound(studentId, by, how) {
    const open = this.sql.exec("SELECT COUNT(*) AS n FROM tofind WHERE student_id = ? AND found_at IS NULL", studentId).one().n;
    if (!open) return 0;
    const at = Date.now();
    this.sql.exec(
      "UPDATE tofind SET found_at = ?, found_by = ?, found_how = ? WHERE student_id = ? AND found_at IS NULL",
      at, by || "", how, studentId
    );
    return at;
  }

  // Put a scholar on the to-find list, unless they are already on it for the same reason.
  addToFind(studentId, reason, by, device, table) {
    // One open "walk" entry per scholar; one open "judge" entry per judge phone.
    const open = reason === "judge"
      ? this.sql.exec("SELECT id FROM tofind WHERE student_id = ? AND reason = 'judge' AND device = ? AND found_at IS NULL", studentId, device || "").toArray()
      : this.sql.exec("SELECT id FROM tofind WHERE student_id = ? AND reason = ? AND found_at IS NULL", studentId, reason).toArray();
    if (open.length) return;
    this.sql.exec(
      "INSERT INTO tofind (student_id, reason, by_name, device, table_id, at) VALUES (?, ?, ?, ?, ?, ?)",
      studentId, reason, by || "", device || "", table, Date.now()
    );
  }

  // The name of the judge a phone says it is, checked against the judge list.
  judgeName(event, id) {
    const row = this.sql.exec("SELECT name FROM judges WHERE id = ? AND event = ?", Number(id) || 0, event).toArray()[0];
    return row ? row.name : "";
  }

  // The bracket a mark is for: the judge's own bracket from the judge list, else the bracket the
  // page says it is judging, else (an older page that sends neither) the scholar's bracket now.
  markBracket(event, body, studentBracket) {
    const row = this.sql.exec("SELECT bracket FROM judges WHERE id = ? AND event = ?", Number(body.judge) || 0, event).toArray()[0];
    return (row && row.bracket) || clean(body.bracket, 12) || studentBracket || "";
  }

  // Marks with no bracket take the scholar's bracket as it is now: marks saved before marks had
  // brackets, marks saved by an older version, and marks on a scholar who had no bracket yet
  // (so a roster merge that adds brackets keeps them counting). Run at start-up and after
  // every roster change.
  stampMarks() {
    this.sql.exec(
      `UPDATE judged SET bracket = (SELECT s.bracket FROM students s WHERE s.id = judged.student_id)
       WHERE bracket = '' AND EXISTS (SELECT 1 FROM students s WHERE s.id = judged.student_id AND s.bracket <> '')`
    );
  }

  // Forget "judged" marks that point at scholars who are no longer on any roster.
  tidyJudged() {
    this.sql.exec("DELETE FROM judged WHERE student_id NOT IN (SELECT id FROM students)");
    this.stampMarks();
  }

  // Tell every open phone "something changed" - they then re-download the list.
  // (No names travel over this channel.)
  broadcast(event) {
    const message = JSON.stringify({ type: "changed", event });
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.send(message);
      } catch {
        // phone went away; nothing to do
      }
    }
  }

  async readAsset(path) {
    const response = await this.env.ASSETS.fetch(new Request("https://assets.local" + path));
    if (!response.ok) return null;
    return response.json();
  }

  insertStudent(event, row) {
    const name = clean(row.name, 80);
    if (!name) return false;
    const table = clean(row.table, 12) || null;
    const status = row.status === "here" || row.status === "absent" ? row.status : "";
    this.sql.exec(
      `INSERT INTO students (event, project_no, name, short_name, grade, category, title, section, bracket, status, table_id, checked_in_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      event,
      clean(row.number, 16),
      name,
      shortFromParts(row),
      clean(row.grade, 12),
      clean(row.category, 40),
      clean(row.title, 160),
      clean(row.section, 40),
      clean(row.bracket, 12),
      status,
      table,
      status === "here" ? Date.now() : null
    );
    return true;
  }

  // Which area of the gym a scholar belongs in. The map file lists its areas and the grades
  // each one holds; older maps fall back to the "section" column of the roster.
  areaFor(layout, row) {
    if (row.section && layout.tables.some((t) => t.section === row.section)) return row.section;
    const grade = String(row.grade).trim();
    const area = (layout.areas || []).find((a) => (a.grades || []).includes(grade));
    return area ? area.name : null;
  }

  // The seating plan: gives a table to every scholar who does not have one yet.
  // Scholars are placed grade area by grade area, in bracket order, so the scholars
  // one judging team has to visit end up at the same or neighbouring tables.
  // redo: true first takes away the table of everyone who has not arrived.
  async planSeats(event, redo) {
    const layout = await this.readAsset(`/layouts/${event}.json`);
    if (!layout) return null;
    if (redo) this.sql.exec("UPDATE students SET table_id = NULL WHERE event = ? AND status != 'here'", event);
    const rows = this.sql
      .exec("SELECT id, name, grade, section, bracket, table_id FROM students WHERE event = ?", event)
      .toArray();
    const used = {}; // table id -> scholars already there
    for (const row of rows) if (row.table_id) used[row.table_id] = (used[row.table_id] || 0) + 1;
    const waiting = rows.filter((row) => !row.table_id);
    const inOrder = (a, b) =>
      a.bracket.localeCompare(b.bracket, undefined, { numeric: true }) || a.name.localeCompare(b.name);
    let placed = 0;
    let noRoom = 0;
    for (const row of waiting.sort(inOrder)) {
      const area = this.areaFor(layout, row);
      const table = layout.tables.find((t) => t.section === area && (used[t.id] || 0) < t.capacity);
      if (!table) {
        noRoom++;
        continue;
      }
      used[table.id] = (used[table.id] || 0) + 1;
      this.sql.exec("UPDATE students SET table_id = ? WHERE id = ?", table.id, row.id);
      placed++;
    }
    return { placed, noRoom };
  }

  // ---------- request router ----------

  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    // Live updates channel.
    if (path === "/api/ws") {
      if (request.headers.get("Upgrade") !== "websocket") return json({ error: "Expected a WebSocket" }, 426);
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1]);
      return new Response(null, { status: 101, webSocket: pair[0] });
    }

    // Public info: is this the test site? (No scholar data here.)
    if (path === "/api/config" && method === "GET") {
      return json(
        this.demoMode
          ? { demo: true, demoJudgeCode: DEMO_JUDGE_CODE, demoAdminCode: DEMO_ADMIN_CODE }
          : { demo: false }
      );
    }

    const address = request.headers.get("cf-connecting-ip") || "unknown";
    const failures = this.recentFailures(address);
    if (failures.length >= 20) return json({ error: "Too many wrong codes. Wait a minute and try again." }, 429);
    const code = request.headers.get("x-access-code") || "";
    const device = clean(request.headers.get("x-device-id"), 40);
    // No code at all = the public view (a visitor). A wrong code is still an error.
    const role = code ? this.roleFor(code) : "visitor";
    if (!role) {
      failures.push(Date.now());
      return json({ error: "That access code is not right." }, 401);
    }

    if (path === "/api/login" && method === "POST") {
      if (role === "visitor") return json({ error: "Enter your access code." }, 401);
      return json({ role, demo: this.demoMode });
    }

    const match = path.match(/^\/api\/events\/([a-z0-9-]{1,20})\/([a-z]+)(?:\/(\d+))?$/);
    if (!match) return json({ error: "Not found" }, 404);
    const [, event, firstAction, idText] = match;
    let action = firstAction;

    // Anyone can read the list (the public view needs no password).
    if (action === "students" && method === "GET") {
      return json({ students: this.listStudents(event, role, device), role });
    }

    // ----- judges and the desk -----
    if (role === "visitor") return json({ error: "This needs an access code." }, 401);
    let body = {};
    if (method === "POST") {
      try {
        body = await request.json();
      } catch {
        body = {};
      }
    }

    // The judge list, so a judge can pick their own name and land in their bracket.
    if (action === "judges" && method === "GET") {
      const judges = this.sql.exec("SELECT id, name, bracket FROM judges WHERE event = ? ORDER BY name COLLATE NOCASE", event).toArray();
      if (role !== "admin") for (const judge of judges) judge.name = shortName(judge.name);
      return json({ judges });
    }

    // Tables already walked (desk only).
    if (action === "walked" && method === "GET") {
      if (role !== "admin") return json({ error: "This needs the admin code." }, 403);
      const walked = this.sql.exec('SELECT table_id AS "table", by_name AS "by", at FROM walked WHERE event = ?', event).toArray();
      return json({ walked });
    }

    // A judge marks an entry as judged (done: true) or takes the mark back (done: false).
    if (action === "judged" && method === "POST") {
      if (!device) return json({ error: "Missing device id." }, 400);
      const id = Number(body.id);
      const existing = this.sql.exec("SELECT id, bracket FROM students WHERE id = ? AND event = ?", id, event).toArray();
      if (existing.length === 0) return json({ error: "Scholar not found." }, 404);
      if (body.done) {
        const judge = this.judgeName(event, body.judge);
        const bracket = this.markBracket(event, body, existing[0].bracket);
        // One mark per scholar per phone. Marking again for another bracket moves the mark there
        // (with the new time and name); marking again in the same bracket keeps the first one.
        this.sql.exec(
          `INSERT INTO judged (student_id, device, at, judge_name, bracket) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (student_id, device) DO UPDATE SET
             judge_name = CASE WHEN judged.bracket <> excluded.bracket OR judged.judge_name = '' THEN excluded.judge_name ELSE judged.judge_name END,
             at = CASE WHEN judged.bracket <> excluded.bracket THEN excluded.at ELSE judged.at END,
             bracket = excluded.bracket`,
          id, device, Date.now(), judge, bracket
        );
        this.markFound(id, judge, "judged");
      } else this.sql.exec("DELETE FROM judged WHERE student_id = ? AND device = ?", id, device);
      this.broadcast(event);
      return json({ ok: true });
    }

    // A judge could not find the scholar at their table (on: true), or takes that back (on: false).
    // It puts the scholar on the desk's to-find list with the judge's name.
    if (action === "notat" && method === "POST") {
      if (!device) return json({ error: "Missing device id." }, 400);
      const id = Number(body.id);
      const found = this.sql.exec("SELECT table_id FROM students WHERE id = ? AND event = ?", id, event).toArray();
      if (found.length === 0) return json({ error: "Scholar not found." }, 404);
      const judge = this.judgeName(event, body.judge);
      if (body.on) this.addToFind(id, "judge", judge, device, found[0].table_id);
      else {
        this.sql.exec(
          "UPDATE tofind SET found_at = ?, found_by = ?, found_how = 'taken back' WHERE student_id = ? AND reason = 'judge' AND device = ? AND found_at IS NULL",
          Date.now(), judge, id, device
        );
      }
      this.broadcast(event);
      return json({ ok: true });
    }

    // ----- admin only below this line -----
    if (role !== "admin") return json({ error: "This needs the admin code." }, 403);
    if (method !== "POST" && method !== "DELETE") return json({ error: "Not found" }, 404);

    // The older desk page sent "checkin" with a table (or null to undo). Still understood,
    // in case a tablet has the old page saved.
    if (action === "checkin" && method === "POST") {
      const table = clean(body.table, 12) || null;
      body = { id: body.id, table, status: table ? "here" : "", by: body.by };
      action = "update";
    }

    // Change one scholar. Send only what should change:
    //   status: "here" (arrived), "absent", or "" (not arrived yet)
    //   table:  a table number, or null for no table
    if (action === "update" && method === "POST") {
      const id = Number(body.id);
      const found = this.sql.exec("SELECT table_id, status, checked_in_at FROM students WHERE id = ? AND event = ?", id, event).toArray();
      if (found.length === 0) return json({ error: "Scholar not found." }, 404);
      const before = found[0];
      let table = before.table_id;
      let status = before.status;
      if ("table" in body) table = clean(body.table, 12) || null;
      if ("status" in body) {
        if (!["", "here", "absent"].includes(body.status)) return json({ error: "Unknown status." }, 400);
        status = body.status;
      }
      const justArrived = status === "here" && before.status !== "here";
      this.sql.exec(
        "UPDATE students SET table_id = ?, status = ?, checked_in_at = ?, checked_in_by = ? WHERE id = ?",
        table,
        status,
        status === "here" ? (justArrived ? Date.now() : before.checked_in_at) : null,
        status === "here" ? clean(body.by, 30) || null : null,
        id
      );
      let closed = 0;
      if (Number(body.reopen) > 0) {
        // Undo of a move: re-open exactly the to-find entries that move closed (it told us when).
        this.sql.exec(
          `UPDATE tofind SET found_at = NULL, found_by = '', found_how = ''
           WHERE student_id = ? AND found_at = ? AND found_how LIKE 'moved to table %'`,
          id, Number(body.reopen)
        );
      } else if ("table" in body && table) closed = this.markFound(id, clean(body.by, 30), "moved to table " + table);
      else if (status === "absent") closed = this.markFound(id, clean(body.by, 30), "marked absent");
      this.broadcast(event);
      return json({ ok: true, closed });
    }

    // Upload the judge list (the Judgify judge export). rows: [{ name, group }].
    // "Assigned Group" is turned into a bracket name: "Bracket 7-2" -> "7-2", "Expo-Enviro-2" -> "ExpoEnviro-2".
    // Judges whose group is not a bracket (Tech Leads, "All Shortlisted Submissions...") are left out.
    if (action === "judges" && method === "POST") {
      const rows = Array.isArray(body.rows) ? body.rows.slice(0, 600) : [];
      this.sql.exec("DELETE FROM judges WHERE event = ?", event);
      let added = 0;
      let skipped = 0;
      for (const row of rows) {
        let name = clean(row.name, 80).replace(/\s+/g, " ");
        const bracket = bracketFromGroup(row.group);
        if (!name || !bracket) {
          skipped++;
          continue;
        }
        if (this.demoMode) name = shortName(name); // test mode never stores full names
        this.sql.exec("INSERT INTO judges (event, name, bracket) VALUES (?, ?, ?)", event, name, bracket);
        added++;
      }
      this.broadcast(event);
      return json({ ok: true, added, skipped });
    }

    // Someone walking the tables saves one table: everyone listed there is here, except
    // the ids in "missing", who go on the to-find list.
    // With keep: true (the walker left the table without pressing Save), only the unchecks
    // are kept: "missing" go on the to-find list, the ids in "back" (checked back on) lose
    // their walk entry, and the table does not count as walked.
    if (action === "walk" && method === "POST") {
      const table = clean(body.table, 12);
      if (!table) return json({ error: "Missing table." }, 400);
      const missing = new Set((Array.isArray(body.missing) ? body.missing : []).map(Number));
      const by = clean(body.by, 30);
      const atTable = this.sql.exec("SELECT id FROM students WHERE event = ? AND table_id = ?", event, table).toArray();
      if (body.keep) {
        const back = new Set((Array.isArray(body.back) ? body.back : []).map(Number));
        for (const { id } of atTable) {
          if (missing.has(id)) this.addToFind(id, "walk", by, device, table);
          else if (back.has(id)) {
            this.sql.exec(
              "UPDATE tofind SET found_at = ?, found_by = ?, found_how = 'checked back on the walk' WHERE student_id = ? AND reason = 'walk' AND found_at IS NULL",
              Date.now(), by, id
            );
          }
        }
        this.broadcast(event);
        return json({ ok: true });
      }
      for (const { id } of atTable) {
        if (missing.has(id)) this.addToFind(id, "walk", by, device, table);
        else this.markFound(id, by, "seen on the walk");
      }
      this.sql.exec(
        `INSERT INTO walked (event, table_id, by_name, at) VALUES (?, ?, ?, ?)
         ON CONFLICT (event, table_id) DO UPDATE SET by_name = excluded.by_name, at = excluded.at`,
        event, table, by, Date.now()
      );
      this.broadcast(event);
      return json({ ok: true });
    }

    // Make (or remake) the seating plan.
    if (action === "plan" && method === "POST") {
      const result = await this.planSeats(event, Boolean(body.redo));
      if (!result) return json({ error: "There is no map for this fair." }, 404);
      this.broadcast(event);
      return json({ ok: true, ...result });
    }

    // Take every table away again (arrivals are kept).
    if (action === "unplan" && method === "POST") {
      this.sql.exec("UPDATE students SET table_id = NULL WHERE event = ?", event);
      this.broadcast(event);
      return json({ ok: true });
    }

    // Add one scholar by hand (walk-ins, late registrations).
    if (action === "students" && method === "POST") {
      const count = this.sql.exec("SELECT COUNT(*) AS n FROM students WHERE event = ?", event).one().n;
      if (count >= MAX_STUDENTS_PER_EVENT) return json({ error: "Roster is full." }, 400);
      if (!this.insertStudent(event, body)) return json({ error: "A name is required." }, 400);
      this.broadcast(event);
      return json({ ok: true });
    }

    if (action === "students" && method === "DELETE" && idText) {
      this.sql.exec("DELETE FROM students WHERE id = ? AND event = ?", Number(idText), event);
      this.tidyJudged();
      this.broadcast(event);
      return json({ ok: true });
    }

    // Upload a roster. In test mode real full names never sit behind the public demo codes (see below).
    if (action === "import" && method === "POST") {
      const rows = Array.isArray(body.rows) ? body.rows.slice(0, MAX_STUDENTS_PER_EVENT) : [];
      // Full names are stored. Only the check-in desk (admin) is ever sent them:
      // judges and the public get first name and last initial (see listStudents).
      if (rows.length === 0) return json({ error: "No rows found in that file." }, 400);
      // mode "replace": start over.  "add": keep everyone, add these rows.
      // mode "merge": match on project number (or name) and update that scholar, add the rest.
      //   Merge is how brackets and late sign-ups are added without losing arrivals or judged marks.
      const mode = body.mode || (body.replace ? "replace" : "add");
      if (mode === "replace") this.sql.exec("DELETE FROM students WHERE event = ?", event);
      let added = 0;
      let updated = 0;
      for (const row of rows) {
        let match = [];
        if (mode === "merge") {
          const number = clean(row.number, 16);
          const name = clean(row.name, 80);
          if (number) match = this.sql.exec("SELECT id FROM students WHERE event = ? AND project_no = ? COLLATE NOCASE", event, number).toArray();
          if (match.length === 0 && name) match = this.sql.exec("SELECT id FROM students WHERE event = ? AND name = ? COLLATE NOCASE", event, name).toArray();
        }
        if (match.length === 1) {
          // Only columns that have something in them are changed.
          const columns = { project_no: [row.number, 16], name: [row.name, 80], grade: [row.grade, 12], category: [row.category, 40],
            title: [row.title, 160], section: [row.section, 40], bracket: [row.bracket, 12], table_id: [row.table, 12] };
          for (const [column, [value, max]] of Object.entries(columns)) {
            const text = clean(value, max);
            if (!text || column === "project_no") continue; // the Entry ID is what we matched on
            this.sql.exec(`UPDATE students SET ${column} = ? WHERE id = ?`, text, match[0].id);
          }
          // A new name replaces the old short name too (empty = worked out from the full name).
          if (clean(row.name, 80)) this.sql.exec("UPDATE students SET short_name = ? WHERE id = ?", shortFromParts(row), match[0].id);
          updated++;
        } else if (this.insertStudent(event, { ...row, status: "" })) added++;
      }
      this.tidyJudged();
      this.broadcast(event);
      return json({ ok: true, added, updated });
    }

    // Load the fake roster that ships with the app, with a seating plan.
    // simulate: true also pretends the fair is under way: most scholars arrived, a few absent.
    if (action === "seed" && method === "POST") {
      const roster = await this.readAsset(`/testdata/roster-${event}.json`);
      if (!roster) return json({ error: "No test data for this event." }, 404);
      this.sql.exec("DELETE FROM students WHERE event = ?", event);
      roster.forEach((row, i) => {
        let status = "";
        if (body.simulate) status = i % 20 === 7 ? "absent" : i % 20 === 3 || i % 20 === 12 ? "" : "here";
        this.insertStudent(event, { ...row, table: null, status });
      });
      await this.planSeats(event, false);
      this.tidyJudged();
      this.broadcast(event);
      return json({ ok: true, added: roster.length });
    }

    // Mark everyone as "not arrived yet" again. The roster and the seating plan stay.
    if (action === "reset" && method === "POST") {
      this.sql.exec("UPDATE students SET status = '', checked_in_at = NULL, checked_in_by = NULL WHERE event = ?", event);
      this.broadcast(event);
      return json({ ok: true });
    }

    // Remove the whole roster for this event.
    if (action === "clear" && method === "POST") {
      this.sql.exec("DELETE FROM students WHERE event = ?", event);
      this.tidyJudged();
      this.broadcast(event);
      return json({ ok: true });
    }

    return json({ error: "Not found" }, 404);
  }

  // ---------- live connection housekeeping ----------

  webSocketMessage() {
    // Phones only listen; nothing to handle.
  }

  webSocketClose(socket) {
    try {
      socket.close(1000, "bye");
    } catch {
      // already closed
    }
  }
}
