// A family name of two words must not leak its first word to judges or the public.
// All names here are made up.
// Run with: npm test   (start `npx wrangler dev --port 8787` first, access codes unset)
import test from "node:test";
import assert from "node:assert/strict";

const BASE = process.env.SFF_URL || "http://localhost:8787";
const EVENT = "2026"; // the other tests use 2027; this one keeps to itself
const api = async (path, code, body) => {
  const response = await fetch(`${BASE}/api/events/${EVENT}/${path}`, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json", "x-device-id": "family-name-test", ...(code ? { "x-access-code": code } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return response.json();
};
const roster = async (code) => {
  const data = await api("students", code);
  return Array.isArray(data) ? data : data.students;
};
const one = async (code, number) => (await roster(code)).find((s) => s.number === number);

test("first and last given separately: only the initial of a two-word family name is shown", async () => {
  const result = await api("import", "admin-demo", {
    mode: "replace",
    rows: [
      { number: "Hyp-9001", name: "Testa Ruiz Okafor", first: "Testa", last: "Ruiz Okafor", grade: "5" },
      { number: "Hyp-9002", name: "Mila Jade Samplesson", first: "Mila Jade", last: "Samplesson", grade: "4" },
      { number: "Hyp-9003", name: "Plain Exampleton", grade: "6" },
    ],
  });
  assert.equal(result.added, 3);
  assert.equal((await one("admin-demo", "Hyp-9001")).name, "Testa Ruiz Okafor");
  for (const code of ["judge-demo", ""]) {
    const who = code || "the public";
    assert.equal((await one(code, "Hyp-9001")).name, "Testa R.", `two-word family name, for ${who}`);
    assert.equal((await one(code, "Hyp-9002")).name, "Mila Jade S.", `two given names, for ${who}`);
    assert.equal((await one(code, "Hyp-9003")).name, "Plain E.", `no parts given, for ${who}`);
    const everything = JSON.stringify(await api("students", code));
    for (const word of ["Okafor", "Ruiz", "Samplesson", "Exampleton", '"short"']) assert.equal(everything.includes(word), false, `${word} was sent to ${who}`);
  }
  assert.equal("short" in (await one("admin-demo", "Hyp-9001")), false, "the desk gets the full name only");
});

test("a merge upload with a corrected name replaces the short name too", async () => {
  await api("import", "admin-demo", { mode: "merge", rows: [{ number: "Hyp-9001", name: "Testa Van Der Berg", first: "Testa", last: "Van Der Berg" }] });
  assert.equal((await one("judge-demo", "Hyp-9001")).name, "Testa V.");
  await api("import", "admin-demo", { mode: "merge", rows: [{ number: "Hyp-9001", name: "Testa Okafor" }] });
  assert.equal((await one("", "Hyp-9001")).name, "Testa O.");
  await api("clear", "admin-demo", {});
});
