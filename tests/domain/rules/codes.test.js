const test = require("node:test");
const assert = require("node:assert/strict");
const R = require("../../../domain/rules/index.js");

test("Codes and keys: student code lengths, Arabic digits, edit keys, and access keys", () => {
  assert.equal(R.validateCode("4230999").ok, true);
  assert.equal(R.validateCode("٤٢٣٠٩٩٩").value, "4230999");
  assert.equal(R.validateCode("42309").error, "invalid_code");
  assert.equal(R.validateCode("42A0999").error, "invalid_code");
  assert.deepEqual([R.codeLength({ length: 9 }), R.codeLength({}), R.codeLength(null)], [9, 7, 7]);
  assert.equal(R.editKeyDigits(), 5);
  assert.equal(R.isEditKey("01234"), true);
  for (const bad of ["1234", "123456", "12a45"]) assert.equal(R.isEditKey(bad), false, bad);
  assert.equal(R.accessKeyDigits(), 6);
});

test("Bylaw 2018 helpers: matches curriculum 2018, -T# sections, and 418-420 codes", () => {
  assert.equal(R.isBylaw2018("2018"), true);
  assert.equal(R.isBylaw2018(" 2018 "), true);
  for (const other of ["2020", "2012", "", null]) assert.equal(R.isBylaw2018(other), false);

  for (const ok of ["4C-T1", "4C-T12", "3E-t2"]) assert.equal(R.isBylaw2018Section(ok), true, ok);
  for (const bad of ["4C-TH1", "4C-O1", "4C-T", "21", ""]) {
    assert.equal(R.isBylaw2018Section(bad), false, bad);
  }

  for (const ok of ["4180001", "4195555", "4209999", "٤١٨٠٠٠١"]) {
    assert.equal(R.isBylaw2018Code(ok), true, ok);
  }
  for (const bad of ["4179999", "4210000", "4230999", "418001", "41800001", ""]) {
    assert.equal(R.isBylaw2018Code(bad), false, bad);
  }

  const opts = [{ value: "4C-TH1" }, { value: "4C-T1" }, { value: "4C-O2" }, { value: "4C-T2" }];
  assert.deepEqual(
    R.bylaw2018Sections(opts).map((o) => o.value),
    ["4C-T1", "4C-T2"],
  );
});
