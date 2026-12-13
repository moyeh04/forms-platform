const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { PAGES, sourceOf } = require("../../../scripts/build/site-map.js");

const root = path.resolve(__dirname, "..", "..", "..");

test("Site map: resolves published paths and rejects outside or traversal paths", () => {
  for (const [pub, src] of [
    ["index.html", "web/index.html"],
    ["/admin.html?x=1#y", "web/admin.html"],
    ["assets/js/app/api.js?v=abc", "web/js/app/api.js"],
    ["/assets/css/theme.css", "web/css/theme.css"],
    ["assets/img/ship.svg", "web/img/ship.svg"],
    ["shared/rules/index.js", "domain/rules/index.js"],
    ["README.md", null],
    ["backend/main.js", null],
    ["/assets/js/../../../package.json", null],
    ["/.git/config", null],
  ]) {
    assert.equal(sourceOf(pub), src, pub);
  }
  for (const page of PAGES) assert.ok(fs.existsSync(path.join(root, sourceOf(page))), page);
});
