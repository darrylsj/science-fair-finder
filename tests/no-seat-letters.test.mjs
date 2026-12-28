// Scholars are sent to a table, not to a lettered place (A-D) at it.
// These checks make sure the letters are gone from the server, the map data and the pages.
//
// How to run:
//   1. npx wrangler dev --port 8787        (in one terminal; leave JUDGE_CODE / ADMIN_CODE unset)
//   2. npm test                           (in another)
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const BASE = process.env.SFF_URL || "http://localhost:8787";
const EVENT = "2027";
const api = async (path, code, body) => {
  const response = await fetch(`${BASE}/api/events/${EVENT}/${path}`, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json", "x-device-id": "test-device", ...(code ? { "x-access-code": code } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return response.json();
};
const roster = async (code) => {
  const data = await api("students", code);
  return Array.isArray(data) ? data : data.students;
};

test("the map layouts have no board-spot switch", () => {
  for (const file of ["2026.json", "2027.json"]) {
    const layout = JSON.parse(readFileSync(new URL(`../public/layouts/${file}`, import.meta.url)));
    assert.equal("slots" in layout, false, `${file} still has "slots"`);
    assert.ok(layout.tables.every((t) => t.capacity >= 1), "every table still says how many scholars fit");
  }
});

test("no page, script or style mentions seat letters or board spots", () => {
  const files = ["../src/index.js", "../README.md"];
  for (const dir of ["../public/", "../public/js/", "../public/css/"]) {
    for (const name of readdirSync(new URL(dir, import.meta.url))) if (/\.(js|html|css)$/.test(name)) files.push(dir + name);
  }
  for (const file of files) {
    const text = readFileSync(new URL(file, import.meta.url), "utf8")
      .split("\n")
      .filter((line) => !line.includes("DROP COLUMN seat")) // the one-time clean-up of the old column
      .join("\n");
    for (const word of [/\.seat\b/, /\bseat:/, /freeSeat/, /hasSpots/, /foundSpot/, /board spot/i, /"Spot /, /layout\.slots/, /class: "spot"/, /\.map-table \.spot/]) {
      assert.equal(word.test(text), false, `${file} still matches ${word}`);
    }
  }
});

test("fake roster + seating plan: everyone gets a table, nobody gets a letter", async () => {
  const seeded = await api("seed", "admin-demo", { simulate: false });
  assert.equal(seeded.ok, true);
  for (const code of ["admin-demo", "judge-demo", ""]) {
    const students = await roster(code);
    assert.ok(students.length > 100, "roster loaded");
    assert.ok(students.every((s) => !("seat" in s)), `"seat" is still sent to ${code || "the public"}`);
    assert.ok(students.every((s) => s.table), "everyone has a table");
  }
});

test("no table holds more scholars than fit", async () => {
  const layout = JSON.parse(readFileSync(new URL(`../public/layouts/${EVENT}.json`, import.meta.url)));
  const count = {};
  for (const s of await roster("admin-demo")) count[s.table] = (count[s.table] || 0) + 1;
  for (const t of layout.tables) assert.ok((count[t.id] || 0) <= t.capacity, `table ${t.id} is over full`);
});

test("moving a scholar changes the table only; a seat letter sent by an old page is ignored", async () => {
  const [first] = await roster("admin-demo");
  const other = first.table === "1" ? "2" : "1";
  const moved = await api("update", "admin-demo", { id: first.id, table: other, seat: "B" });
  assert.equal(moved.ok, true);
  const after = (await roster("admin-demo")).find((s) => s.id === first.id);
  assert.equal(after.table, other);
  assert.equal("seat" in after, false);
});

test("one-tap arrival still works and keeps the planned table", async () => {
  const waiting = (await roster("admin-demo")).find((s) => !s.status);
  await api("update", "admin-demo", { id: waiting.id, status: "here", by: "test" });
  const after = (await roster("judge-demo")).find((s) => s.id === waiting.id);
  assert.equal(after.status, "here");
  assert.equal(after.table, waiting.table);
});

test("a roster file with a Seat column still uploads; the column is skipped", async () => {
  const result = await api("import", "admin-demo", { mode: "add", rows: [{ name: "Test Uploadperson", number: "Hyp-9999", grade: "5", table: "12", seat: "C" }] });
  assert.equal(result.added, 1);
  const added = (await roster("admin-demo")).find((s) => s.number === "Hyp-9999");
  assert.equal(added.table, "12");
  assert.equal("seat" in added, false);
  const merged = await api("import", "admin-demo", { mode: "merge", rows: [{ number: "Hyp-9999", table: "13", seat: "D" }] });
  assert.equal(merged.updated, 1);
  assert.equal((await roster("admin-demo")).find((s) => s.number === "Hyp-9999").table, "13");
});

test("redo and clear the seating plan", async () => {
  const redo = await api("plan", "admin-demo", { redo: true });
  assert.ok(redo.placed > 0);
  await api("unplan", "admin-demo", {});
  assert.ok((await roster("admin-demo")).every((s) => !s.table));
  const again = await api("plan", "admin-demo", {});
  assert.ok(again.placed > 100);
});
