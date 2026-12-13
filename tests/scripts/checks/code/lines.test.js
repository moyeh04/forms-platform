const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const lines = require("../../../../scripts/checks/code/check-lines.js");

const CONFIG = {
  lines: {
    limit: 10,
    byExtension: { ".css": 12 },
    include: ["src/"],
    extensions: [".js", ".css", ""],
    exclude: ["src/skip/"],
  },
};

test(
  "Line check: enforces limits, per-extension widths, Arabic characters, " + "URLs, and exclusions",
  (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "check-lines-"));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const files = {
      "src/a.js": "1234567890\n12345678901\n",
      "src/hook": "12345678901\n",
      "src/e.css": "123456789012\n1234567890123\n",
      "src/b.js": "أحمّد محمّد\n// https://example.com/a/very/long/path\n",
      "src/skip/c.js": "12345678901\n",
      "other/d.js": "12345678901\n",
    };
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), text);
    }
    const found = lines
      .check(root, Object.keys(files), CONFIG)
      .map((f) => `${f.file}:${f.line} ${f.message}`);
    assert.deepEqual(found, [
      "src/a.js:2 11 columns; the limit is 10",
      "src/hook:1 11 columns; the limit is 10",
      "src/e.css:2 13 columns; the limit is 12",
    ]);
  },
);
