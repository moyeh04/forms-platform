/**
 * Colour contrast: every text and control colour pair the pages use must meet
 * WCAG 2.1 AA in both themes, read straight from web/css/theme.css.
 * Text needs 4.5:1; field outlines and the focus ring need 3:1.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const css = fs.readFileSync(
  path.join(__dirname, "..", "..", "..", "web", "css", "theme.css"),
  "utf8",
);

function tokens(block) {
  const out = {};
  for (const m of block.matchAll(/--([\w-]+):\s*(#[0-9A-Fa-f]{6})/g)) out[m[1]] = m[2];
  return out;
}

function blockAfter(marker) {
  const start = css.indexOf(marker);
  assert.ok(start !== -1, "theme.css has " + marker);
  return css.slice(start, css.indexOf("}", start));
}

const light = tokens(blockAfter(":root {"));
const darkToggle = {
  ...light,
  ...tokens(blockAfter(':root[data-theme="dark"]')),
};
const darkDevice = {
  ...light,
  ...tokens(blockAfter(':root:not([data-theme="light"])')),
};

function luminance(hex) {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].toSorted((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// [foreground, background, minimum, where it is used]
const PAIRS = [
  ["ink", "sheet", 4.5, "body text"],
  ["ink", "desk", 4.5, "text on the page background"],
  ["ink", "sheet-2", 4.5, "text on raised panels"],
  ["mute", "sheet", 4.5, "help text"],
  ["mute", "desk", 4.5, "help text on the page background"],
  ["mute", "sheet-2", 4.5, "help text on raised panels"],
  ["accent", "sheet", 4.5, "term tag, hints, trail"],
  ["sea", "sheet", 4.5, "links"],
  ["err", "sheet", 4.5, "error messages"],
  ["err", "sheet-2", 4.5, "Full on a slot that is full"],
  ["on-accent", "accent", 4.5, "primary buttons"],
  ["on-sea", "sea", 4.5, "Open badge, chosen chips"],
  ["sheet", "sea", 4.5, "teal team pill"],
  ["sheet", "gold", 4.5, "gold team pill"],
  ["gold", "sheet", 4.5, "leader tag"],
  ["ink", "tint-a", 4.5, "audience line, size note"],
  ["ink", "tint-b", 4.5, "tinted rows"],
  ["field-line", "sheet", 3, "input and chip outlines"],
  ["field-line", "desk", 3, "outlines on the page background"],
  ["field-line", "sheet-2", 3, "outlines on raised panels"],
  ["focus", "sheet", 3, "focus ring"],
  ["gold", "tint-b", 4.5, "gold badge on tint-b"],
  ["err", "tint-b", 4.5, "conflict banner title"],
  ["sea", "sheet-2", 4.5, "copy pill state text on raised panels"],
];

test("Contrast: light and dark themes meet WCAG AA for every token pair", () => {
  const failures = [];
  for (const { name, theme } of [
    { name: "light", theme: light },
    { name: "dark (toggle)", theme: darkToggle },
    { name: "dark (device)", theme: darkDevice },
  ]) {
    for (const [fg, bg, min, use] of PAIRS) {
      const r = ratio(theme[fg], theme[bg]);
      if (r < min) failures.push(`${name} ${fg} on ${bg} (${use}): ${r.toFixed(2)} < ${min}`);
    }
  }
  assert.deepEqual(failures, []);
});

test("Contrast: the device dark theme and the dark toggle use the same colours", () => {
  assert.deepEqual(darkDevice, darkToggle);
});

test("Select chevron: uses pure CSS var(--mute) gradient without select-arrow.svg", () => {
  const root = path.join(__dirname, "..", "..", "..");
  assert.equal(
    fs.existsSync(path.join(root, "web", "img", "select-arrow.svg")),
    false,
    "select-arrow.svg is removed",
  );
  const fieldsCss = fs.readFileSync(path.join(root, "web", "css", "app", "fields.css"), "utf8");
  assert.match(fieldsCss, /linear-gradient\([^)]*var\(--mute\)/);
  assert.match(fieldsCss, /\[dir="rtl"\]\s+\.select/);
  const cssDir = path.join(root, "web", "css");
  for (const entry of fs.readdirSync(cssDir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".css")) continue;
    const text = fs.readFileSync(path.join(entry.parentPath || entry.path, entry.name), "utf8");
    assert.equal(text.includes("select-arrow.svg"), false, entry.name);
  }
});
