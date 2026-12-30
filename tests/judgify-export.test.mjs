// The Judgify "submission list" export, uploaded as downloaded, must load the SCHOLAR's name
// (not the parent's, whose columns come first), the entry number and the project title, and
// leave out Draft and Withdrawn entries. Every name below is made up.
//
// How to run (on a private copy):
//   1. npx wrangler dev --port 8787        (in one terminal; leave JUDGE_CODE / ADMIN_CODE unset)
//   2. npm test                           (in another)
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const BASE = process.env.SFF_URL || "http://localhost:8787";
const EVENT = "2026"; // keeps clear of the tests that use 2027

// Runs the page's own CSV reader (public/js/roster-csv.js) the way the browser does.
const sandbox = {};
vm.runInNewContext(readFileSync(new URL("../public/js/roster-csv.js", import.meta.url), "utf8"), { globalThis: sandbox });
const read = (text) => {
  const rows = sandbox.RosterCsv.csvToStudents(text);
  return { rows: JSON.parse(JSON.stringify(rows)), skipped: JSON.parse(JSON.stringify(rows.skipped)) };
};

async function api(path, code, body) {
  const response = await fetch(`${BASE}/api/events/${EVENT}/${path}`, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json", "x-device-id": "judgify-test", ...(code ? { "x-access-code": code } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return response.json();
}
const roster = async (code) => {
  const data = await api("students", code);
  return Array.isArray(data) ? data : data.students;
};

// The same header row as the real export (two "Created Date" / "Modified Date" pairs included),
// with a byte-order mark in front, as Judgify writes it.
const HEADER =
  '\uFEFF"First Name","Last Name",Email,Country,"Created Date","Modified Date","Entry No","Scholar First Name","Scholar Last Name",Grade,"Project Type","Project Title","Endorsement email","Biological Project Categories","Physical Sciences","Hypothesis Problem Definition","Order Reference No",Price,"Created Date","Modified Date",Status';
const line = (parentFirst, parentLast, no, first, last, grade, type, title, status, problem = "") =>
  `${parentFirst},${parentLast},parent@example.com,"United States","10/29/2026 3:59 am","10/29/2026 4:01 am",${no},${first},${last},${grade},"${type}","${title}",,"Plant Sciences",,"${problem}",,,"10/29/2026 4:01 am","10/29/2026 4:01 am",${status}`;
const EXPORT = [
  HEADER,
  line("Parentina", "Elderby", "Hyp-9101", "Kiddo", "Elderby", 5, "Hypothesis", "Does Music Help Beans Grow?", "Completed"),
  line("Guardiano", "Oldman", "Hyp-9102", "ZARA", "QUILL-STONE", 7, "Hypothesis", "  Which Paper Towel\nSoaks Up Most?", "Completed", "A question,\nwith a comma and a line break"),
  line("Momma", "Bigfamily", "AppEng-9103", "pip", "ruiz okafor", 9, "Applied Engineering", "Build a Solar Oven", "Completed"),
  line("Daddo", "Unfinished", "Hyp-9104", "Notyet", "Unfinished", 4, "Hypothesis", "Half An Idea", "Draft"),
  line("Testy", "Tester", "Hyp-9105", "Gone", "Away", 6, "Hypothesis", "Cancelled Project", "Withdrawn"),
].join("\r\n");

test("the reader takes the scholar's columns, never the parent's", () => {
  const { rows, skipped } = read(EXPORT);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => r.name), ["Kiddo Elderby", "Zara Quill-Stone", "Pip Ruiz Okafor"]);
  assert.deepEqual(rows.map((r) => [r.first, r.last]), [["Kiddo", "Elderby"], ["Zara", "Quill-Stone"], ["Pip", "Ruiz Okafor"]]);
  const everything = JSON.stringify(rows);
  for (const parent of ["Parentina", "Guardiano", "Oldman", "Momma", "Bigfamily", "parent@example.com"]) assert.equal(everything.includes(parent), false, `${parent} (a parent) was read as scholar data`);
  assert.deepEqual(skipped, ["Hyp-9104 draft", "Hyp-9105 withdrawn"]);
});

test("entry number, grade, project type and project title come from the right columns", () => {
  const { rows } = read(EXPORT);
  assert.deepEqual(rows.map((r) => r.number), ["Hyp-9101", "Hyp-9102", "AppEng-9103"]);
  assert.deepEqual(rows.map((r) => r.grade), ["5", "7", "9"]);
  assert.deepEqual(rows.map((r) => r.category), ["Hypothesis", "Hypothesis", "Applied Engineering"]);
  assert.deepEqual(rows.map((r) => r.title), ["Does Music Help Beans Grow?", "Which Paper Towel Soaks Up Most?", "Build a Solar Oven"]);
});

test("a simple list still reads as before", () => {
  const { rows, skipped } = read("name,number,grade,title,bracket,table\nSam Sample,Hyp-9201,5,Volcano Foam,Bracket 5-1,12\n");
  assert.deepEqual(rows, [{ name: "Sam Sample", number: "Hyp-9201", grade: "5", category: "", title: "Volcano Foam", table: "12", section: "", bracket: "5-1" }]);
  assert.deepEqual(skipped, []);
  const two = read("First Name,Last Name,Project #,Grade\nAna Sofia,Del Rio,#77,Grade 6\n").rows;
  assert.deepEqual(two, [{ name: "Ana Sofia Del Rio", first: "Ana Sofia", last: "Del Rio", number: "77", grade: "6", category: "", title: "", table: "", section: "", bracket: "" }]);
});

test("uploaded and planned: the desk has scholars' full names, judges and the public the short ones", async () => {
  const { rows } = read(EXPORT);
  const result = await api("import", "admin-demo", { mode: "replace", rows });
  assert.equal(result.added, 3);
  await api("plan", "admin-demo", {});
  const desk = await roster("admin-demo");
  assert.deepEqual(desk.map((s) => s.name).sort(), ["Kiddo Elderby", "Pip Ruiz Okafor", "Zara Quill-Stone"]);
  assert.ok(desk.every((s) => s.table), "each has a table from the plan");
  for (const code of ["judge-demo", ""]) {
    const seen = await roster(code);
    assert.deepEqual(seen.map((s) => s.name).sort(), ["Kiddo E.", "Pip R.", "Zara Q."]);
    const everything = JSON.stringify(seen);
    for (const word of ["Parentina", "Oldman", "Bigfamily", "Okafor", "Quill", "Elderby"]) assert.equal(everything.includes(word), false, `${word} reached ${code || "the public"}`);
  }
  await api("clear", "admin-demo", {});
});
