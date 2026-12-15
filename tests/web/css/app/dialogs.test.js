/**
 * Overlay hosts: an author `display` beats the browser rule that hides a closed
 * popover or dialog, so each host must hide its closed state itself and must
 * not show the browser's own popover box (white border on Canvas in dark).
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const css = fs.readFileSync(
  path.join(__dirname, "..", "..", "..", "..", "web", "css", "app", "dialogs.css"),
  "utf8",
);

/** Returns the declarations of the rule whose selector is exactly `selector`. */
function rule(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = css.match(new RegExp("(?:^|\\n|\\})\\s*" + escaped + "\\s*\\{([^}]*)\\}"));
  assert.ok(m, "dialogs.css has a rule for " + selector);
  return m[1];
}

test("Closed overlays: a closed toast holder or dialog is not drawn", () => {
  assert.match(rule(".toasts[popover]:not(:popover-open)"), /display:\s*none/);
  assert.match(rule("dialog.dialog:not([open])"), /display:\s*none/);
});

test("Toast holder: its own box replaces the browser's popover box in every state", () => {
  const body = rule(".toasts");
  for (const decl of [/border:\s*0/, /padding:\s*0/, /margin:\s*0/, /background:\s*transparent/]) {
    assert.match(body, decl);
  }
  assert.doesNotMatch(css, /\.toasts:popover-open\s*\{/, "no open-only reset to fall back from");
});
