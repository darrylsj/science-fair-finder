// The phone screens (Dec 2026): judge names with marks, "not at table", walking the tables,
// and the rule that last names never leave the server for judges or visitors.
//
// How to run (on a private copy - it loads the fake roster):
//   1. npx wrangler dev --port 8787        (in one terminal; leave JUDGE_CODE / ADMIN_CODE unset)
//   2. npm test                           (in another)
import test from "node:test";
import assert from "node:assert/strict";

const BASE = process.env.SFF_URL || "http://localhost:8787";
const EVENT = "2027";
const ADMIN = "admin-demo";
const JUDGE = "judge-demo";

async function call(path, { code = "", device = "test-device", body } = {}) {
  const response = await fetch(`${BASE}/api/events/${EVENT}/${path}`, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json", "x-device-id": device, ...(code ? { "x-access-code": code } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  return { status: response.status, text, data: JSON.parse(text) };
}
const roster = async (code, device) => (await call("students", { code, device })).data.students;
const byNumber = (list, number) => list.find((s) => s.number === number);

let judges = [];
let bracket = [];

test("setup: fake roster, everyone seated, and a judge list", async () => {
  assert.equal((await call("seed", { code: ADMIN, body: { simulate: true } })).data.ok, true);
  const rows = [
    { name: "Priya Notreal", group: "Bracket 8-4" },
    { name: "Marcus Lastly", group: "Bracket 8-4" },
  ];
  assert.equal((await call("judges", { code: ADMIN, body: { rows } })).data.added, 2);
  judges = (await call("judges", { code: ADMIN })).data.judges;
  bracket = (await roster(ADMIN)).filter((s) => s.bracket === "8-4" && s.table);
  assert.ok(bracket.length >= 3, "bracket 8-4 has scholars at tables");
});

test("last names never leave the server for judges or visitors", async () => {
  const full = await roster(ADMIN);
  const lastNames = new Set(full.map((s) => s.name.trim().split(/\s+/).pop()).filter((w) => w.length > 2));
  for (const code of [JUDGE, ""]) {
    const { text, data } = await call("students", { code });
    for (const s of data.students) assert.match(s.name, /^\S+( \S+)* [A-Z]\.$/, `${code || "public"} got "${s.name}"`);
    // Nothing in the raw answer - names, titles, who flagged or marked - carries a last name.
    // The whole answer except the project titles (written by the scholars, fake words in test data).
    const names = JSON.stringify(data.students.map(({ title, ...rest }) => rest));
    for (const last of lastNames) assert.equal(names.includes(last), false, `${code || "public"} answer includes "${last}"`);
    assert.ok(!/findBy|findReason|findDevice/.test(text), `${code || "public"} gets the desk's to-find details`);
  }
  const visitor = (await roster(""))[0];
  for (const field of ["judged", "judgedBy", "bracket", "notAtTable"]) assert.equal(field in visitor, false, `visitors get "${field}"`);
  const forJudges = (await call("judges", { code: JUDGE })).data.judges;
  assert.ok(forJudges.every((j) => /^\S+ [A-Z]\.$/.test(j.name)), "judge names reach judges as first name + initial");
});

test("a mark saves the judge's name, and one judge's mark counts for the whole team", async () => {
  const [priya, marcus] = [judges.find((j) => j.name.startsWith("Priya")), judges.find((j) => j.name.startsWith("Marcus"))];
  const s = bracket[0];
  assert.equal((await call("judged", { code: JUDGE, device: "phone-marcus", body: { id: s.id, done: true, judge: marcus.id } })).data.ok, true);
  const forPriya = byNumber(await roster(JUDGE, "phone-priya"), s.number);
  assert.equal(forPriya.judged, 1);
  assert.equal(forPriya.mine, 0);
  assert.equal(forPriya.judgedBy, "Marcus L.");
  const forMarcus = byNumber(await roster(JUDGE, "phone-marcus"), s.number);
  assert.equal(forMarcus.mine, 1);
  assert.equal(byNumber(await roster(ADMIN), s.number).judgedBy, "Marcus L.", "test mode stores judge names short; with real codes the desk gets the full name");
  // Undo takes back only Marcus's own mark.
  await call("judged", { code: JUDGE, device: "phone-priya", body: { id: s.id, done: false, judge: priya.id } });
  assert.equal(byNumber(await roster(ADMIN), s.number).judged, 1, "Priya's undo does not remove Marcus's mark");
  await call("judged", { code: JUDGE, device: "phone-marcus", body: { id: s.id, done: false, judge: marcus.id } });
  assert.equal(byNumber(await roster(ADMIN), s.number).judged, 0);
});

test("not at table: the judge's flag reaches the desk's to-find list, and a mark clears it", async () => {
  const priya = judges.find((j) => j.name.startsWith("Priya"));
  const s = bracket[1];
  await call("notat", { code: JUDGE, device: "phone-priya", body: { id: s.id, on: true, judge: priya.id } });
  const desk = byNumber(await roster(ADMIN), s.number);
  assert.equal(desk.findReason, "judge");
  assert.equal(desk.findBy, "Priya N."); // test mode stores judge names short
  assert.equal(desk.findTable, s.table);
  assert.equal(byNumber(await roster(JUDGE, "phone-priya"), s.number).notAtTable, 1, "Priya sees her own flag");
  assert.equal(byNumber(await roster(JUDGE, "phone-marcus"), s.number).notAtTable, 0, "other judges are not flagged");
  // Taking it back closes it; flagging again and then judging closes it too.
  await call("notat", { code: JUDGE, device: "phone-priya", body: { id: s.id, on: false, judge: priya.id } });
  assert.equal(byNumber(await roster(ADMIN), s.number).findReason, null);
  await call("notat", { code: JUDGE, device: "phone-priya", body: { id: s.id, on: true, judge: priya.id } });
  await call("judged", { code: JUDGE, device: "phone-marcus", body: { id: s.id, done: true } });
  assert.equal(byNumber(await roster(ADMIN), s.number).findReason, null, "a mark by any judge takes them off");
  await call("judged", { code: JUDGE, device: "phone-marcus", body: { id: s.id, done: false } });
});

test("two judges flag the same scholar: each sees their own flag, and one taking it back leaves the other", async () => {
  const [priya, marcus] = [judges.find((j) => j.name.startsWith("Priya")), judges.find((j) => j.name.startsWith("Marcus"))];
  const s = bracket[1];
  await call("notat", { code: JUDGE, device: "phone-priya", body: { id: s.id, on: true, judge: priya.id } });
  await call("notat", { code: JUDGE, device: "phone-marcus", body: { id: s.id, on: true, judge: marcus.id } });
  assert.equal(byNumber(await roster(JUDGE, "phone-marcus"), s.number).notAtTable, 1, "Marcus's flag is kept");
  await call("notat", { code: JUDGE, device: "phone-priya", body: { id: s.id, on: false, judge: priya.id } });
  assert.equal(byNumber(await roster(JUDGE, "phone-priya"), s.number).notAtTable, 0);
  assert.equal(byNumber(await roster(JUDGE, "phone-marcus"), s.number).notAtTable, 1);
  assert.equal(byNumber(await roster(ADMIN), s.number).findReason, "judge", "still on the desk's list");
  // A walk that also misses them does not hide the judge's flag.
  await call("walk", { code: ADMIN, body: { table: s.table, missing: [s.id] } });
  assert.equal(byNumber(await roster(JUDGE, "phone-marcus"), s.number).notAtTable, 1);
  assert.equal(byNumber(await roster(ADMIN), s.number).findReason, "judge", "the desk sees the judge's flag first");
  await call("walk", { code: ADMIN, body: { table: s.table, missing: [] } });
  assert.equal(byNumber(await roster(ADMIN), s.number).findReason, null, "seen on the walk closes everything");
});

test("undo of a move puts the scholar back on the to-find list", async () => {
  const s = bracket[2];
  await call("walk", { code: ADMIN, body: { table: s.table, missing: [s.id] } });
  const other = layoutFullTable(await roster(ADMIN), s.table);
  const moved = (await call("update", { code: ADMIN, body: { id: s.id, table: other, status: "here" } })).data;
  assert.ok(moved.closed > 0, "the move says when it closed the entry");
  assert.equal(byNumber(await roster(ADMIN), s.number).findReason, null);
  await call("update", { code: ADMIN, body: { id: s.id, table: s.table, status: s.status, reopen: moved.closed } });
  const back = byNumber(await roster(ADMIN), s.number);
  assert.equal(back.table, s.table);
  assert.equal(back.findReason, "walk");
  await call("walk", { code: ADMIN, body: { table: s.table, missing: [] } });
  // A later move that closed nothing: its Undo must not bring back the old entry.
  const later = (await call("update", { code: ADMIN, body: { id: s.id, table: other, status: "here" } })).data;
  assert.equal(later.closed, 0);
  await call("update", { code: ADMIN, body: { id: s.id, table: s.table, status: s.status, reopen: later.closed } });
  assert.equal(byNumber(await roster(ADMIN), s.number).findReason, null, "no stale entry re-opened");
});

test("walking an empty table saves and moves on", async () => {
  const used = new Set((await roster(ADMIN)).map((x) => x.table));
  const empty = ["1", "2", "3", "40", "41", "45", "46", "34", "37"].find((t) => !used.has(t)) || "999";
  const result = await call("walk", { code: ADMIN, body: { table: empty, missing: [] } });
  assert.equal(result.status, 200);
  assert.ok((await call("walked", { code: ADMIN })).data.walked.some((w) => w.table === empty));
});

test("walking the tables: missing goes on the list, a move takes them off, walked tables are kept", async () => {
  const s = bracket[2];
  const table = s.table;
  const atTable = (await roster(ADMIN)).filter((x) => x.table === table);
  assert.equal((await call("walk", { code: JUDGE, body: { table, missing: [s.id] } })).status, 403, "judges cannot walk");
  assert.equal((await call("walk", { code: ADMIN, body: { table, missing: [s.id], by: "Desk" } })).data.ok, true);
  let desk = await roster(ADMIN);
  assert.equal(byNumber(desk, s.number).findReason, "walk");
  for (const other of atTable.filter((x) => x.id !== s.id)) assert.equal(byNumber(desk, other.number).findReason, null);
  const walked = (await call("walked", { code: ADMIN })).data.walked;
  assert.ok(walked.some((w) => w.table === table));
  assert.equal((await call("walked", { code: JUDGE })).status, 403);
  // Found at another table: moving them there takes them off the list. A full table still takes a 5th.
  const full = layoutFullTable(desk, table);
  assert.equal((await call("update", { code: ADMIN, body: { id: s.id, table: full, status: "here" } })).data.ok, true);
  desk = await roster(ADMIN);
  assert.equal(byNumber(desk, s.number).findReason, null);
  assert.equal(byNumber(desk, s.number).table, full);
  // Put them back.
  await call("update", { code: ADMIN, body: { id: s.id, table, status: s.status } });
});

function layoutFullTable(students, not) {
  const count = {};
  for (const s of students) if (s.table && s.status !== "absent") count[s.table] = (count[s.table] || 0) + 1;
  return Object.keys(count).find((t) => t !== not && count[t] >= 4) || Object.keys(count).find((t) => t !== not);
}

test("leaving a table without Save keeps its unchecks, but the table is not counted as checked", async () => {
  const desk = await roster(ADMIN);
  const counts = {};
  for (const x of desk) if (x.table && x.status !== "absent") counts[x.table] = (counts[x.table] || 0) + 1;
  const table = Object.keys(counts).find((t) => counts[t] >= 2);
  const [a, b] = desk.filter((x) => x.table === table && x.status !== "absent");
  const walkedBefore = (await call("walked", { code: ADMIN })).data.walked.some((w) => w.table === table);
  assert.equal((await call("walk", { code: ADMIN, body: { table, missing: [a.id], keep: true } })).data.ok, true);
  let now = await roster(ADMIN);
  assert.equal(byNumber(now, a.number).findReason, "walk", "the uncheck reached the to-find list");
  assert.equal(byNumber(now, b.number).findReason, null);
  assert.equal((await call("walked", { code: ADMIN })).data.walked.some((w) => w.table === table), walkedBefore, "not counted as checked");
  // b unchecked too, then a later leave that doesn't list b as checked back on leaves b to find.
  await call("walk", { code: ADMIN, body: { table, missing: [a.id, b.id], keep: true } });
  await call("walk", { code: ADMIN, body: { table, missing: [a.id], back: [], keep: true } });
  assert.equal(byNumber(await roster(ADMIN), b.number).findReason, "walk", "only boxes ticked back on come off");
  // A judge's flag is never closed by keep, even when the walker ticks the student back on.
  const priya = judges.find((j) => j.name.startsWith("Priya"));
  await call("notat", { code: JUDGE, device: "phone-priya", body: { id: b.id, on: true, judge: priya.id } });
  await call("walk", { code: ADMIN, body: { table, missing: [], back: [a.id, b.id], keep: true } });
  now = await roster(ADMIN);
  assert.equal(byNumber(now, a.number).findReason, null);
  assert.equal(byNumber(now, b.number).findReason, "judge", "keep never closes a judge's flag");
  await call("notat", { code: JUDGE, device: "phone-priya", body: { id: b.id, on: false, judge: priya.id } });
  assert.equal(byNumber(await roster(ADMIN), b.number).findReason, null);
});

test("the old desk page lives on at /setup.html, and the new pages load", async () => {
  for (const page of ["/", "/judge.html", "/admin.html", "/setup.html", "/js/roommap.js", "/js/ui.js", "/css/v8.css", "/img/icons.svg"]) {
    const response = await fetch(BASE + page);
    assert.equal(response.status, 200, page);
  }
});
