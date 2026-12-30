// Reading a roster CSV (the upload on the setup page). Kept in its own file so the tests
// can run it too. Loaded before setup.js; works in a browser and in Node.

(() => {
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
    const iGrade = col("grade");
    const iCategory = col("category", "type");
    const iTitle = col("title", "project");
    const iTable = col("table");
    const iSection = col("section", "area");
    const get = (r, i) => (i >= 0 && r[i] ? r[i].trim() : "");
    const parts = iFirst >= 0 && iLast >= 0;
    return rows.slice(1).map((r) => ({
      name: parts ? `${get(r, iFirst)} ${get(r, iLast)}`.trim() : get(r, iName),
      // Both name columns go to the server too, so it knows where the family name starts
      // (judges and the public see only its first letter, even when it is two words).
      ...(parts ? { first: get(r, iFirst), last: get(r, iLast) } : {}),
      number: get(r, iNumber).replace(/^#/, ""),
      grade: get(r, iGrade).replace(/^grade\s*/i, ""),
      category: get(r, iCategory),
      title: get(r, iTitle),
      table: get(r, iTable),
      section: get(r, iSection),
      bracket: get(r, iBracket).replace(/^bracket\s*/i, ""),
    })).filter((s) => s.name || s.number);
  }

  globalThis.RosterCsv = { parseCsv, csvToStudents };
})();
