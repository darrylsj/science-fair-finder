// Judged marks belong to a project in a bracket (Dec 29 2026).
// A mark counts only for a scholar in the bracket it was made for; within a bracket any one
// judge's mark counts for everyone judging it. Marks are never removed by a bracket change.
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
const one = async (id, code = ADMIN, device = "desk") => (await roster(code, device)).find((s) => s.id === id);
const mark = (id, device, extra = {}) => call("judged", { code: JUDGE, device, body: { id, done: true, ...extra } });

let X = "";
let Y = "";
let judgeX1;
let judgeX2;
let judgeY;
let s;

test("setup: fake roster and judges in two brackets", async () => {
  assert.equal((await call("seed", { code: ADMIN, body: { simulate: true } })).data.ok, true);
  const all = await roster(ADMIN);
  const brackets = [...new Set(all.map((x) => x.bracket).filter(Boolean))].sort();
  [X, Y] = brackets;
  assert.ok(X && Y && X !== Y, "two brackets in the fake roster");
  const rows = [
    { name: "Ada Notreal", group: "Bracket " + X },
    { name: "Ben Notreal", group: "Bracket " + X },
    { name: "Cy Notreal", group: "Bracket " + Y },
  ];
  assert.equal((await call("judges", { code: ADMIN, body: { rows } })).data.added, 3);
  const judges = (await call("judges", { code: ADMIN })).data.judges;
  judgeX1 = judges.find((j) => j.name.startsWith("Ada"));
  judgeX2 = judges.find((j) => j.name.startsWith("Ben"));
  judgeY = judges.find((j) => j.name.startsWith("Cy"));
  s = all.find((x) => x.bracket === X && x.status === "here");
  assert.ok(s, "a scholar in bracket X who is here");
  assert.equal(Number(s.judged), 0);
});

test("a judge from another bracket marking it does not make it judged in its own", async () => {
  assert.equal((await mark(s.id, "dev-y", { judge: judgeY.id })).data.ok, true);
  assert.equal(Number((await one(s.id)).judged), 0, "desk sees it not judged");
  assert.equal(Number((await one(s.id, JUDGE, "dev-x2")).judged), 0, "bracket X judges see it not judged");
  assert.equal(Number((await one(s.id, JUDGE, "dev-y")).mine), 0, "not shown as the other judge's either");
});

test("a page that says its bracket (no judge list) is held to it", async () => {
  assert.equal((await mark(s.id, "dev-y2", { bracket: Y })).data.ok, true);
  assert.equal(Number((await one(s.id)).judged), 0);
});

test("one judge in the bracket marks it: judged for the whole bracket", async () => {
  assert.equal((await mark(s.id, "dev-x1", { judge: judgeX1.id })).data.ok, true);
  const desk = await one(s.id);
  assert.equal(Number(desk.judged), 1);
  assert.equal(desk.judgedBy, "Ada N.");
  const other = await one(s.id, JUDGE, "dev-x2");
  assert.equal(Number(other.judged), 1, "the other bracket X judge sees it judged");
  assert.equal(Number(other.mine), 0);
  assert.equal(other.judgedBy, "Ada N.", "short name only for judges");
  assert.equal(Number((await one(s.id, JUDGE, "dev-x1")).mine), 1);
});

test("an older page that sends no judge and no bracket marks for the scholar's own bracket", async () => {
  const t = (await roster(ADMIN)).find((x) => x.bracket === X && x.status === "here" && x.id !== s.id);
  assert.equal((await mark(t.id, "dev-old")).data.ok, true);
  assert.equal(Number((await one(t.id)).judged), 1);
});

test("the project changes bracket after it was marked: not judged there; marks kept and back if it returns", async () => {
  let r = await call("import", { code: ADMIN, body: { mode: "merge", rows: [{ number: s.number, bracket: Y }] } });
  assert.equal(r.data.updated, 1);
  let moved = await one(s.id);
  assert.equal(moved.bracket, Y);
  assert.equal(Number(moved.judged), 2, "now the two bracket Y marks count");
  r = await call("import", { code: ADMIN, body: { mode: "merge", rows: [{ number: s.number, bracket: X }] } });
  assert.equal(r.data.updated, 1);
  moved = await one(s.id);
  assert.equal(moved.bracket, X);
  assert.equal(Number(moved.judged), 1, "the bracket X mark was kept");
  assert.equal(moved.judgedBy, "Ada N.");
});

test("the same phone marking again for another bracket moves its mark there", async () => {
  await call("import", { code: ADMIN, body: { mode: "merge", rows: [{ number: s.number, bracket: Y }] } });
  assert.equal((await mark(s.id, "dev-x1", { judge: judgeY.id })).data.ok, true);
  const there = await one(s.id);
  assert.equal(Number(there.judged), 3, "Y now has three marks");
  await call("import", { code: ADMIN, body: { mode: "merge", rows: [{ number: s.number, bracket: X }] } });
  assert.equal(Number((await one(s.id)).judged), 0, "that phone's mark left bracket X");
});

test("Undo still takes a mark back", async () => {
  assert.equal((await mark(s.id, "dev-x2", { judge: judgeX2.id })).data.ok, true);
  assert.equal(Number((await one(s.id)).judged), 1);
  assert.equal((await call("judged", { code: JUDGE, device: "dev-x2", body: { id: s.id, done: false, judge: judgeX2.id } })).data.ok, true);
  assert.equal(Number((await one(s.id)).judged), 0);
});

test("visitors still get no brackets and no marks", async () => {
  const pub = (await roster("", "visitor")).find((x) => x.id === s.id);
  assert.equal(pub.bracket, undefined);
  assert.equal(pub.judged, undefined);
  assert.equal(pub.mine, undefined);
  assert.equal(pub.judgedBy, undefined);
  assert.match(pub.name, /^\S+( \S+)* \S\.$/, "first name and last initial only");
});

test("marking again in the same bracket keeps the first time and name", async () => {
  assert.equal((await mark(s.id, "dev-x2", { judge: judgeX2.id })).data.ok, true);
  const first = await one(s.id);
  assert.equal(first.judgedBy, "Ben N.");
  assert.equal((await mark(s.id, "dev-x2", { judge: judgeX1.id })).data.ok, true);
  assert.equal((await one(s.id)).judgedBy, "Ben N.", "the first name stays");
  assert.equal(Number((await one(s.id)).judged), 1, "still one mark");
});

test("a scholar with no bracket, marked, then given a bracket by a roster merge: the mark keeps counting", async () => {
  const add = await call("import", { code: ADMIN, body: { mode: "add", rows: [{ name: "Zed Notreal", number: "ZZ-0999", grade: "5" }] } });
  assert.equal(add.data.added, 1);
  const z = (await roster(ADMIN)).find((x) => x.number === "ZZ-0999");
  assert.equal(z.bracket, "");
  assert.equal((await mark(z.id, "dev-old2")).data.ok, true);
  assert.equal(Number((await one(z.id)).judged), 1);
  const merged = await call("import", { code: ADMIN, body: { mode: "merge", rows: [{ number: "ZZ-0999", bracket: X }] } });
  assert.equal(merged.data.updated, 1);
  const after = await one(z.id);
  assert.equal(after.bracket, X);
  assert.equal(Number(after.judged), 1, "the mark took the new bracket");
});
