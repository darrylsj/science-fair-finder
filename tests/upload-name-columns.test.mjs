// The upload page reads a roster CSV with separate first and last name columns (as the Judgify
// export has) and sends both columns to the server, so judges and the public see only the first
// letter of the family name, even when the family name is two words. Made-up names only.
//
// How to run (on a private copy):
//   1. npx wrangler dev --port 8787        (in one terminal; leave JUDGE_CODE / ADMIN_CODE unset)
//   2. npm test                           (in another)
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const BASE = process.env.SFF_URL || "http://localhost:8787";
const EVENT = "2027";

// Runs the page's own CSV reader (public/js/roster-csv.js) the way the browser does.
const sandbox = {};
vm.runInNewContext(readFileSync(new URL("../public/js/roster-csv.js", import.meta.url), "utf8"), { globalThis: sandbox });
const { csvToStudents } = sandbox.RosterCsv;

async function api(path, code, body) {
  const response = await fetch(`${BASE}/api/events/${EVENT}/${path}`, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json", "x-device-id": "test-upload", ...(code ? { "x-access-code": code } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return response.json();
}

const CSV = [
  "Entry ID,First Name,Last Name,Grade,Project Title",
  "Hyp-9101,Nadia,Del Rio Fakename,6,TEST - Paper towel strength",
  'Hyp-9102,"Ana Sofia",Notreal,5,"TEST - Shadows, sundials and time"',
].join("\n");

test("the upload page sends the first and last name columns, not only the joined name", () => {
  const rows = csvToStudents(CSV);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].name, "Nadia Del Rio Fakename");
  assert.equal(rows[0].first, "Nadia");
  assert.equal(rows[0].last, "Del Rio Fakename");
  assert.equal(rows[1].first, "Ana Sofia");
  assert.equal(rows[1].last, "Notreal");
});

test("a CSV with one name column is read as before", () => {
  const rows = csvToStudents("Scholar Name,Project Number\nNadia Del Rio Fakename,Hyp-9103");
  assert.equal(rows[0].name, "Nadia Del Rio Fakename");
  assert.equal(rows[0].number, "Hyp-9103");
  assert.equal("first" in rows[0] || "last" in rows[0], false);
});

test("uploaded through the page: judges and the public see only the family name's first letter", async () => {
  const rows = csvToStudents(CSV);
  const result = await api("import", "admin-demo", { mode: "merge", rows });
  assert.ok(result.ok, JSON.stringify(result));
  for (const code of ["", "judge-demo"]) {
    const list = (await api("students", code)).students;
    const nadia = list.find((s) => s.number === "Hyp-9101");
    const ana = list.find((s) => s.number === "Hyp-9102");
    assert.equal(nadia.name, "Nadia D.");
    assert.equal(ana.name, "Ana Sofia N.");
    assert.ok(!JSON.stringify(list).includes("Rio"), "no word of the family name reaches judges or the public");
  }
});
