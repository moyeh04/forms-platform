const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const docs = require("../../../../scripts/checks/tree/check-docs.js");
const { parse } = require("../../../../scripts/checks/lib/parse.js");

const CONFIG = {
  docs: {
    api: "docs/API.md",
    accessSections: { Anyone: "PUBLIC", Admin: "ADMIN" },
    testing: "docs/TESTING.md",
    tests: "tests",
    backend: { include: ["backend/"], extensions: [".js"] },
  },
};

function repo(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "check-docs-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  return { root, files: Object.keys(files) };
}

const TWO_TESTS = [
  "const test = require('node:test');",
  "test('a', () => {});",
  "test('b', () => {});",
  "",
].join("\n");

const good = () => ({
  "backend/routes.js":
    "[\n  { action: 'admin.forms.list', access: Access.ADMIN },\n" +
    "  { action: 'submit', access: Access.PUBLIC }\n];\n",
  "docs/API.md":
    "## Anyone\n\n| `submit` | no |\n\n" +
    "## Admin\n\n| `admin.forms.list` | yes |\n[Testing](TESTING.md)\n",
  "docs/TESTING.md": "2 automated tests\n\n| Forms | `forms.test.js` | 2 | Lists |\n",
  "tests/forms.test.js": TWO_TESTS,
});

test(
  "Docs check: passes matching docs and flags access mismatches, missing " +
    "actions, bad counts, and dead links",
  (t) => {
    const clean = repo(t, good());
    assert.deepEqual(docs.check(clean.root, clean.files, CONFIG), []);

    const wrongAccess = good();
    wrongAccess["backend/routes.js"] = wrongAccess["backend/routes.js"].replace(
      "Access.PUBLIC",
      "Access.ADMIN",
    );
    const badA = repo(t, wrongAccess);
    assert.deepEqual(
      docs.check(badA.root, badA.files, CONFIG).map((f) => `${f.file}: ${f.message}`),
      ["docs/API.md: submit is in the section of another access than Access.ADMIN"],
    );

    const files = good();
    files["backend/routes.js"] += "  { action: 'admin.forms.delete', access: Access.ADMIN }\n";
    files["tests/sub/more.test.js"] = TWO_TESTS;
    files["docs/API.md"] += "[Gone](OLD.md)\n";
    const badB = repo(t, files);
    assert.deepEqual(
      docs.check(badB.root, badB.files, CONFIG).map((f) => `${f.file}: ${f.message}`),
      [
        "docs/API.md: no row for admin.forms.delete",
        "docs/TESTING.md: gives 2 tests in total; there are 4",
        "docs/TESTING.md: no row for sub/more.test.js (2 tests)",
        "docs/API.md: links to OLD.md, which does not exist",
      ],
    );
  },
);

test(
  "Docs check: countAstTests resolves const arrays, forEach loops, test " +
    "variants, and ignores plain helpers",
  () => {
    const source = [
      "const test = require('node:test');",
      "const CASES = ['a', 'b', 'c'];",
      "function makeFixture() { return { ok: true }; }",
      "const helper = () => [1, 2, 3];",
      "for (const c of CASES) { test(c, () => { makeFixture(); }); }",
      "CASES.forEach((c) => { test(c + '2', () => { helper(); }); });",
      "['x', 'y'].forEach((x) => { test.skip(x, () => {}); });",
      "test.only('single', () => {});",
    ].join("\n");
    assert.equal(docs.countAstTests(parse(source).ast), 9);
  },
);

test(
  "Docs check: countAstTests returns null for SpreadElement and helper-wrapped tests, " +
    "falling back cleanly",
  (t) => {
    const spreadSource = [
      "const test = require('node:test');",
      "const BASE = [1, 2];",
      "const ALL = [...BASE, 3];",
      "for (const n of ALL) { test('n' + n, () => {}); }",
    ].join("\n");
    const helperSource = [
      "const test = require('node:test');",
      "function addCase(name) { test(name, () => {}); }",
      "addCase('one');",
      "addCase('two');",
    ].join("\n");
    assert.equal(docs.countAstTests(parse(spreadSource).ast), null);
    assert.equal(docs.countAstTests(parse(helperSource).ast), null);
    const { root } = repo(t, {
      "tests/spread.test.js": spreadSource,
      "tests/helper.test.js": helperSource,
    });
    assert.deepEqual(docs.testCounts(path.join(root, "tests")), {
      "helper.test.js": 2,
      "spread.test.js": 3,
    });
  },
);
