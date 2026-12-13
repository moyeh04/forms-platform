const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const R = require("../../../domain/rules/index.js");
const { sourceOf } = require("../../../scripts/build/site-map.js");

const root = path.resolve(__dirname, "..", "..", "..");
// Every domain file in dependency order so full Rules parity stays verified.
const ALL_DOMAIN_FILES = [
  "domain/enums.js",
  "domain/rules/text.js",
  "domain/rules/phone.js",
  "domain/rules/codes.js",
  "domain/rules/drive-link.js",
  "domain/rules/slot-time.js",
  "domain/rules/slots.js",
  "domain/rules/form.js",
  "domain/rules/team-size.js",
  "domain/rules/progress.js",
  "domain/rules/progress-marks.js",
  "domain/rules/marks-config.js",
  "domain/rules/booking-marks.js",
  "domain/rules/submission.js",
  "domain/rules/index.js",
];

function pageDomainFiles(htmlFile) {
  const html = fs.readFileSync(path.join(root, htmlFile), "utf8");
  return [...html.matchAll(/<script src="([^"]+)"/g)]
    .map((m) => sourceOf(m[1]))
    .filter((file) => file?.startsWith("domain/") && !file.startsWith("domain/form-metadata/"));
}

test("Rules: the loader gathers every function of every part", () => {
  const disk = fs
    .readdirSync(path.join(root, "domain/rules"))
    .filter((f) => f.endsWith(".js") && f !== "index.js")
    .map((f) => `domain/rules/${f}`);
  const listed = ALL_DOMAIN_FILES.filter((f) => /^domain\/rules\/(?!index)/.test(f));
  assert.deepEqual([...listed].toSorted(), [...disk].toSorted(), "all rule parts covered");
  for (const file of listed) {
    const part = require(path.join(root, file));
    for (const name of Object.keys(part)) {
      assert.equal(R[name], part[name], file + ": " + name);
    }
  }
});

test("Rules: full load gives identical Rules and every page subset boots cleanly", () => {
  const full = vm.createContext({});
  for (const file of ALL_DOMAIN_FILES) {
    vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), full, { filename: file });
  }
  const names = vm.runInContext("Object.keys(Rules)", full);
  assert.deepEqual([...names].toSorted(), Object.keys(R).toSorted());
  assert.equal(vm.runInContext("Rules.normalizePhone('+20 101 234 5678')", full), "01012345678");
  assert.equal(vm.runInContext("Rules.formState({ status: 'draft' })", full), "draft");

  for (const page of ["web/index.html", "web/admin.html", "web/viewer.html"]) {
    const ctx = vm.createContext({});
    for (const file of pageDomainFiles(page)) {
      vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), ctx, { filename: file });
    }
    const keys = vm.runInContext("Object.keys(Rules)", ctx);
    assert.ok(keys.length > 0, `${page} populates Rules cleanly`);
  }
});
