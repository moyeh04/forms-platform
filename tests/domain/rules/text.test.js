const test = require("node:test");
const assert = require("node:assert/strict");
const R = require("../../../domain/rules/index.js");

test("Text rules: Arabic names, live cleaning, and English-only text", () => {
  assert.equal(R.validateArabicName("أحمد محمد محمود أحمد").ok, true);
  assert.equal(R.validateArabicName("أَحْمَد  مُحَمَّد مَحمود أحمد").value, "أحمد محمد محمود أحمد");
  assert.equal(R.validateArabicName("Ahmed Mohamed Mahmoud Ahmed").error, "arabic_only");
  assert.equal(R.validateArabicName("أحمد محمد 123 أحمد").error, "arabic_only");
  assert.equal(R.validateArabicName("أحمد محمد محمود").error, "arabic_parts");
  assert.equal(R.validateArabicName("أحمد محمد محمود", { minParts: 3 }).ok, true);
  assert.equal(R.validateArabicName("   ").error, "required");

  const live = R.cleanArabicName("أحمد ABC محمد ", false);
  assert.deepEqual([live.blocked, live.value], [true, "أحمد محمد "]);
  assert.equal(R.cleanArabicName("أحمد ", true).value, "أحمد");

  assert.equal(R.validateEnglishText("Library System").ok, true);
  assert.equal(R.validateEnglishText("نظام المكتبة").error, "english_only");
  assert.equal(R.validateEnglishText("A").error, "too_short");
});

test("Search & grouping: normalizes Arabic text and sorts rows by group then section", () => {
  assert.equal(R.normalizeSearch("أَحْمَد ى ة ١٢٣"), "احمد ي ه 123");
  const sorted = R.byGroup([
    { data: { group: "B", section: "2" } },
    { data: { group: "A", section: "10" } },
    { data: { group: "A", section: "2" } },
  ]);
  assert.deepEqual(
    sorted.map((r) => `${r.data.group}-${r.data.section}`),
    ["A-2", "A-10", "B-2"],
  );
  const flat = R.byGroup([
    { group: "B", section: "1" },
    { group: "A", section: "3" },
  ]);
  assert.deepEqual(
    flat.map((r) => r.group),
    ["A", "B"],
  );
});
