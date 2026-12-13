const test = require("node:test");
const assert = require("node:assert/strict");
const { checkSource } = require("../../../../scripts/checks/code/check-colours.js");

const PALETTE = "theme.css";
const problems = (file, source) =>
  checkSource(file, source, PALETTE).map((f) => `${f.line} ${f.message.split(" ")[0]}`);

test(
  "Colour check: allows palette custom props and tokens, " + "flags raw colours everywhere else",
  () => {
    assert.deepEqual(
      problems(
        PALETTE,
        `
:root {
  --ink: #2f2418;
  --shadow: rgba(47, 36, 24, 0.16);
  --paper: white;
}
`,
      ),
      [],
    );
    assert.deepEqual(problems(PALETTE, "body {\n  background: #fff;\n}\n"), ["2 #fff"]);
    assert.deepEqual(
      problems(
        "a.css",
        `
.a {
  color: #c62828;
  background: linear-gradient(rgba(0, 0, 0, 0.5), hsl(0 0% 50%));
  --frame: #2a1c12;
  border-color: white;
}
`,
      ),
      ["3 #c62828", "4 rgba()", "4 hsl()", "5 #2a1c12", "6 white"],
    );
    assert.deepEqual(
      problems(
        "a.css",
        `
/* #fff white */
#main:not([data-theme="red"]) .tan {
  color: var(--ink);
  border: 1px solid transparent;
  fill: currentColor;
  background: color-mix(in srgb, var(--line) 70%, transparent);
  white-space: nowrap;
  font-family: "Snow White", Georgia, serif;
  background-image: url(img/red.svg#fff);
}
`,
      ),
      [],
    );
  },
);
