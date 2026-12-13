const test = require("node:test");
const assert = require("node:assert/strict");
const R = require("../../../domain/rules/index.js");

test(
  "Phones: normalizes Egyptian formats, builds WhatsApp links, and extracts " + "pasted lines",
  () => {
    for (const p of [
      "01012345678",
      "+201012345678",
      "00201012345678",
      "201012345678",
      "1012345678",
      "+20 10 1234 5678",
      "٠١٠١٢٣٤٥٦٧٨",
    ]) {
      assert.equal(R.normalizePhone(p), "01012345678", p);
    }
    assert.equal(R.normalizePhone("01312345678"), "");
    assert.equal(R.normalizePhone("12345"), "");
    assert.equal(R.whatsappLink("+20 101 234 5678"), "https://wa.me/201012345678");
    assert.equal(R.whatsappLink("12345"), "");

    const found = R.extractPhones("Sara Ali +20 10 1234 5678");
    assert.equal(found.length, 1);
    assert.equal(found[0].phone, "01012345678");
    assert.equal(R.extractPhones("no number here").length, 0);
  },
);
