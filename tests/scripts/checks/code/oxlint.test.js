const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const oxlint = require("../../../../scripts/checks/code/check-oxlint.js");

const CONFIG = { oxlint: { include: ["src/"], extensions: [".js"] }, run: { staged: true } };

test(
  "Oxlint check: passes clean files, ignores out-of-scope files, and reports " + "lint errors",
  (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "check-oxlint-"));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const settings = { categories: { correctness: "error" }, rules: { "no-debugger": "error" } };
    fs.writeFileSync(path.join(root, ".oxlintrc.json"), JSON.stringify(settings));
    const files = {
      "src/ok.js": "module.exports = { a: 1 };\n",
      "src/lint.js": "const a = 1;\ndebugger;\nmodule.exports = a;\n",
      "other/skip.js": "debugger;\n",
    };
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), text);
    }
    const found = oxlint
      .check(root, Object.keys(files), CONFIG)
      .map((f) => `${f.file}:${f.line} ${f.rule}`);
    assert.deepEqual(found, ["src/lint.js:2 oxlint/eslint/no-debugger"]);
  },
);
