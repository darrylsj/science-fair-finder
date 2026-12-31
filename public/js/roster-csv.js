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

  // "ALEX SMITH-JONES" or "alex smith-jones" -> "Alex Smith-Jones". Mixed case is left as typed.
  function tidyName(text) {
    return text
      .replace(/\s+/g, " ")
      .trim()
      .split(" ")
      .map((word) => (word.length > 2 && (word === word.toUpperCase() || word === word.toLowerCase()) ? word.toLowerCase().replace(/(^|[-'])([a-z])/g, (m, lead, letter) => lead + letter.toUpperCase()) : word))
      .join(" ");
  }

  // Reads a roster file into the rows the server takes. Two kinds of file work:
  //  - a simple list with columns such as name, number, grade, title, bracket, table
  //  - the Judgify "submission list" export, as downloaded. That file has the PARENT's
  //    "First Name" / "Last Name" first and the scholar's own "Scholar First Name" /
  //    "Scholar Last Name" further along, so the scholar columns are always preferred.
  //    Its Draft and Withdrawn rows are left out (listed in .skipped on the result).
  function csvToStudents(text) {
    const rows = parseCsv(String(text || "").replace(/^\uFEFF/, ""));
    const out = [];
    out.skipped = [];
    if (rows.length < 2) return out;
    const header = rows[0].map((h) => h.toLowerCase().replace(/\s+/g, " ").trim());
    // The first name in the list that any column matches wins, so "scholar first" beats "first".
    // A column that IS the name beats one that only contains it.
    const col = (...names) => {
      for (const n of names) {
        const exact = header.indexOf(n);
        if (exact >= 0) return exact;
        const partly = header.findIndex((h) => h.includes(n));
        if (partly >= 0) return partly;
      }
      return -1;
    };
    const iFirst = col("scholar first", "student first", "first name", "first");
    const iLast = col("scholar last", "student last", "last name", "last");
    const iName = col("scholar name", "student name", "full name", "name");
    const iNumber = col("entry no", "entry id", "entry #", "project number", "project #", "project id", "number", "no.", "id");
    const iBracket = col("bracket");
    const iGrade = col("grade");
    const iCategory = col("project type", "category", "type");
    // A column called just "project" is the title; "project #" and "project type" are not.
    const iTitle = Math.max(col("project title", "title", "project name"), header.indexOf("project"));
    const iTable = col("table");
    const iSection = col("section", "area");
    const iStatus = header.indexOf("status");
    const get = (r, i) => (i >= 0 && r[i] ? r[i].replace(/\s+/g, " ").trim() : "");
    const parts = iFirst >= 0 && iLast >= 0;
    for (const r of rows.slice(1)) {
      const first = parts ? tidyName(get(r, iFirst)) : "";
      const last = parts ? tidyName(get(r, iLast)) : "";
      const student = {
        name: parts ? `${first} ${last}`.trim() : tidyName(get(r, iName)),
        // Both name columns go to the server too, so it knows where the family name starts
        // (judges and the public see only its first letter, even when it is two words).
        ...(parts ? { first, last } : {}),
        number: get(r, iNumber).replace(/^#/, ""),
        grade: get(r, iGrade).replace(/^grade\s*/i, ""),
        category: get(r, iCategory),
        title: get(r, iTitle),
        table: get(r, iTable),
        section: get(r, iSection),
        bracket: get(r, iBracket).replace(/^bracket\s*/i, ""),
      };
      if (!student.name && !student.number) continue;
      // Judgify marks unfinished and cancelled entries; they are not at the fair.
      const status = get(r, iStatus).toLowerCase();
      if (status === "draft" || status === "withdrawn") {
        out.skipped.push(`${student.number || "(no ID)"} ${status}`);
        continue;
      }
      out.push(student);
    }
    return out;
  }

  globalThis.RosterCsv = { parseCsv, csvToStudents };
})();
