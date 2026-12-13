const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const stylelint = require("../../../../scripts/checks/code/check-stylelint.js");

const CONFIG = { stylelint: { include: ["css/"], extensions: [".css"] } };

/** Writes a small repository with its own Stylelint config and returns its root. */
function repo(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "check-stylelint-"));
  const settings = 'export default { rules: { "property-disallowed-list": ["margin-left"] } };\n';
  fs.writeFileSync(path.join(root, "stylelint.config.mjs"), settings);
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  return root;
}

test("Stylelint check: a clean stylesheet, or none in the run, has no findings", () => {
  const root = repo({ "css/ok.css": "a {\n  margin-inline-start: 0;\n}\n" });
  assert.deepEqual(stylelint.check(root, ["css/ok.css"], CONFIG), []);
  assert.deepEqual(stylelint.check(root, ["web/app.js"], CONFIG), []);
});

test("Stylelint check: a refused property becomes a finding with its line", () => {
  const root = repo({
    "css/side.css": "a {\n  color: red;\n  margin-left: 0;\n}\n",
    "other/skip.css": "a {\n  margin-left: 0;\n}\n",
  });
  const found = stylelint
    .check(root, ["css/side.css", "other/skip.css"], CONFIG)
    .map((f) => `${f.file}:${f.line} ${f.rule}`);
  assert.deepEqual(found, ["css/side.css:3 stylelint/property-disallowed-list"]);
});

test("Stylelint config: font-size-adjust is refused in base and picture stylesheets", async () => {
  const { default: lint } = await import("stylelint");
  const { default: config } = await import("../../../../stylelint.config.mjs");
  const root = path.join(__dirname, "..", "..", "..", "..");

  for (const [file, prop] of [
    ["web/css/theme.css", "font-size-adjust: from-font;"],
    ["web/css/admin/layout.css", "FONT-SIZE-ADJUST: 0.5;"],
    ["web/css/app/ticket.css", "font-size-adjust: from-font;"],
    ["web/css/app/route.css", "Font-Size-Adjust: 0.5;"],
  ]) {
    const result = await lint.lint({
      code: `body {\n  ${prop}\n}\n`,
      codeFilename: path.join(root, file),
      config,
      cwd: root,
    });
    const match = result.results[0].warnings.find((w) => w.rule === "property-disallowed-list");
    assert.ok(match, `${file} must refuse font-size-adjust`);
    assert.match(match.text, /mixed font stacks/i, `${file} must explain the mixed-stack bug`);
  }

  const pictureOk = await lint.lint({
    code:
      "/* font-size-adjust: from-font; */\n" +
      '.pin {\n  left: 0;\n  content: "font-size-adjust: 0.5";\n}\n',
    codeFilename: path.join(root, "web/css/app/ticket.css"),
    config,
    cwd: root,
  });
  const disallowed = pictureOk.results[0].warnings.filter(
    (w) => w.rule === "property-disallowed-list",
  );
  assert.deepEqual(disallowed, []);
});

test("Stylelint check: checkAsync reports clean and failing stylesheets", async () => {
  const root = repo({
    "css/ok.css": "a {\n  margin-inline-start: 0;\n}\n",
    "css/bad.css": "a {\n  margin-left: 0;\n}\n",
  });
  assert.deepEqual(await stylelint.checkAsync(root, ["css/ok.css"], CONFIG), []);
  assert.deepEqual(await stylelint.checkAsync(root, ["web/app.js"], CONFIG), []);
  const found = (await stylelint.checkAsync(root, ["css/bad.css"], CONFIG)).map(
    (f) => `${f.file}:${f.line} ${f.rule}`,
  );
  assert.deepEqual(found, ["css/bad.css:2 stylelint/property-disallowed-list"]);
});

test("Stylelint check: buildArgs uses content cache strategy and a .json cache file", () => {
  const root = repo({ "node_modules/.keep": "" });
  const args = stylelint.buildArgs(root, ["web/css/theme.css"]);
  assert.ok(args.includes("--cache"));
  const strategyIdx = args.indexOf("--cache-strategy");
  assert.equal(args[strategyIdx + 1], "content");
  const locationIdx = args.indexOf("--cache-location");
  assert.equal(args[locationIdx + 1], path.join("node_modules", ".cache", "stylelint.json"));
});
