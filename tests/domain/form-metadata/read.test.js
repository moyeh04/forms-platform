const test = require("node:test");
const assert = require("node:assert/strict");
const read = require("../../../domain/form-metadata/read.js");
const batch = require("../../../domain/form-metadata/batch.js");

test("Term: season academic years, custom terms, and legacy WhatsApp batchYear", () => {
  assert.deepEqual(read.termParts("Spring 2026"), {
    season: "Spring",
    year: "2026/2027",
    custom: "",
  });
  assert.equal(read.termParts("fall 2025").season, "Fall");
  assert.equal(read.termParts("Summer 2027/2028").year, "2027/2028");
  assert.deepEqual(read.termParts(" Term 3 "), { season: "", year: "", custom: "Term 3" });
  assert.equal(read.academicYear("Spring 2026"), "2026/2027");
  assert.equal(
    batch.read({ type: "whatsapp_registration", term: "Spring 2026" }).batchYear,
    "2026/2027",
  );
});
