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
