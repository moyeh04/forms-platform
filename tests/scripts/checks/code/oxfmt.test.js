const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const oxfmt = require("../../../../scripts/checks/code/check-oxfmt.js");

const CONFIG = { oxfmt: { include: ["src/"], extensions: [".js"] } };

test("Oxfmt check: skips clean and out-of-scope files and flags unformatted files", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "check-oxfmt-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, ".oxfmtrc.json"), "{}\n");
  const files = {
    "src/ok.js": 'module.exports = { a: "b" };\n',
    "src/messy.js": "module.exports={a:'b'}\n",
    "other/skip.js": "x=1\n",
  };
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  assert.deepEqual(oxfmt.check(root, ["web/app.css"], CONFIG), []);
  const found = oxfmt.check(root, Object.keys(files), CONFIG).map((f) => `${f.file} ${f.rule}`);
  assert.deepEqual(found, ["src/messy.js oxfmt"]);
});
