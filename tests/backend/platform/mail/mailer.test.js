const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld } = require("../../../harness/appsscript-mock.js");

test("Mailer: strips CR and LF characters from subject without mutating caller options", () => {
  const w = createWorld();
  const opts = {
    to: "student@example.com",
    subject: "Receipt\r\nBcc: attacker@example.com\nExtra",
    body: "Hello",
  };
  w.call("Mailer.send", opts);
  assert.equal(w.mail.length, 1);
  assert.equal(w.mail[0].subject, "Receipt Bcc: attacker@example.com Extra");
  assert.equal(opts.subject.includes("\r\n"), true, "caller options object is not mutated");
});
