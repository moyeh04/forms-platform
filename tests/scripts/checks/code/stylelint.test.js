const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const stylelint = require("../../../../scripts/checks/code/check-stylelint.js");

const CONFIG = { stylelint: { include: ["css/"], extensions: [".css"] } };

test(
  "Stylelint check: check, checkAsync, and buildArgs enforce rules and " + "content caching",
  async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "check-stylelint-"));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    fs.writeFileSync(
      path.join(root, "stylelint.config.mjs"),
      'export default { rules: { "property-disallowed-list": ["margin-left"] } };\n',
    );
    const files = {
      "node_modules/.keep": "",
      "css/ok.css": "a {\n  margin-inline-start: 0;\n}\n",
      "css/side.css": "a {\n  color: red;\n  margin-left: 0;\n}\n",
      "other/skip.css": "a {\n  margin-left: 0;\n}\n",
    };
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), text);
    }

    const args = stylelint.buildArgs(root, ["web/css/theme.css"]);
    assert.ok(args.includes("--cache"));
    assert.equal(args[args.indexOf("--cache-strategy") + 1], "content");
    assert.equal(
      args[args.indexOf("--cache-location") + 1],
      path.join("node_modules", ".cache", "stylelint.json"),
    );

    assert.deepEqual(stylelint.check(root, ["web/app.js"], CONFIG), []);
    assert.deepEqual(await stylelint.checkAsync(root, ["web/app.js"], CONFIG), []);

    const syncFound = stylelint
      .check(root, ["css/ok.css", "css/side.css", "other/skip.css"], CONFIG)
      .map((f) => `${f.file}:${f.line} ${f.rule}`);
    assert.deepEqual(syncFound, ["css/side.css:3 stylelint/property-disallowed-list"]);

    const asyncFound = (
      await stylelint.checkAsync(root, ["css/ok.css", "css/side.css", "other/skip.css"], CONFIG)
    ).map((f) => `${f.file}:${f.line} ${f.rule}`);
    assert.deepEqual(asyncFound, ["css/side.css:3 stylelint/property-disallowed-list"]);
  },
);

test("Stylelint config: font-size-adjust is refused in base and picture stylesheets", async () => {
  const { default: lint } = await import("stylelint");
  const { default: config } = await import("../../../../stylelint.config.mjs");
  const root = path.join(__dirname, "..", "..", "..", "..");

  for (const [file, prop] of [
    ["web/css/theme.css", "font-size-adjust: from-font;"],
    ["web/css/admin/shell/layout.css", "FONT-SIZE-ADJUST: 0.5;"],
    ["web/css/app/form/ticket.css", "font-size-adjust: from-font;"],
    ["web/css/app/form/route.css", "Font-Size-Adjust: 0.5;"],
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
    codeFilename: path.join(root, "web/css/app/form/ticket.css"),
    config,
    cwd: root,
  });
  const disallowed = pictureOk.results[0].warnings.filter(
    (w) => w.rule === "property-disallowed-list",
  );
  assert.deepEqual(disallowed, []);
});
