const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const structure = require("../../../../scripts/checks/tree/check-structure.js");

const CONFIG = {
  structure: {
    root: ["README.md", "web", "docs", "tests"],
    catchAllNames: ["utils", "helpers"],
    pages: ["web/index.html"],
    loaded: { include: ["web/js/"], extensions: [".js"] },
    fileStructure: "docs/FILES.md",
    documented: { include: ["web/js/"], extensions: [".js"] },
    tests: { root: "tests/", own: ["harness/"] },
  },
};

function repo(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "check-structure-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  return { root, files: Object.keys(files) };
}

const found = ({ root, files }) =>
  structure.check(root, files, CONFIG).map((f) => `${f.file}:${f.line} ${f.rule}`);

test("Structure check: passes a valid tree and reports each broken rule at its path", (t) => {
  assert.deepEqual(
    found(
      repo(t, {
        "README.md": "",
        "web/index.html": '<script src="js/app.js"></script>\n',
        "web/js/app.js": "",
        "docs/FILES.md": "| `web/js/app.js` | The app. |",
        "tests/web/js/app.test.js": "",
        "tests/system.test.js": "",
        "tests/harness/world.js": "",
      }),
    ),
    [],
  );

  const bad = repo(t, {
    "notes.txt": "",
    "web/index.html": '<link href="https://x.org/a.css">\n<script src="js/gone.js">',
    "web/js/a.js": "",
    "web/js/b.js": "",
    "web/js/utils.js": "",
    "web/helpers/c.js": "",
    "docs/FILES.md": "Names `a.js`, `b.js` and `utils.js`.",
    "tests/pages/app.test.js": "",
  });
  assert.deepEqual(found(bad).toSorted(), [
    "notes.txt:0 structure/root",
    "tests/pages/:0 structure/tests",
    "web/helpers/:0 structure/name",
    "web/index.html:2 structure/pages",
    "web/js/a.js:0 structure/pages",
    "web/js/b.js:0 structure/pages",
    "web/js/utils.js:0 structure/name",
    "web/js/utils.js:0 structure/pages",
  ]);
});

test("Structure check: enforces folder-size and prefix-group limits", (t) => {
  const cfg = {
    structure: {
      ...CONFIG.structure,
      folderSize: { max: 3, include: ["web/js/"] },
      prefixGroups: { min: 3, include: ["web/js/"] },
    },
  };
  const pile = repo(t, {
    "web/index.html": [
      '<script src="js/sub/card.js"></script>',
      '<script src="js/sub/card-head.js"></script>',
      '<script src="js/sub/card-foot.js"></script>',
      '<script src="js/sub/extra.js"></script>',
    ].join("\n"),
    "web/js/sub/card.js": "",
    "web/js/sub/card-head.js": "",
    "web/js/sub/card-foot.js": "",
    "web/js/sub/extra.js": "",
    "docs/FILES.md": "`card.js` `card-head.js` `card-foot.js` `extra.js`",
  });
  const hits = structure
    .check(pile.root, pile.files, cfg)
    .map((f) => `${f.file}:${f.line} ${f.rule}`)
    .toSorted();
  assert.deepEqual(hits, [
    "web/js/sub/:0 structure/folder-size",
    "web/js/sub/:0 structure/prefix-group",
  ]);
});
