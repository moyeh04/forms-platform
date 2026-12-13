/**
 * A page that is older than the published site: it reloads itself when nothing
 * would be lost, and offers a Reload button when something would.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld } = require("../../../harness/appsscript-mock.js");
const { openPage, helpers, settle } = require("../../../harness/dom.js");

function boot() {
  const w = createWorld();
  w.call("setup");
  w.call("setAdminPin", "4321");
  w.admin = (b) => w.api({ ...b, admin: { pin: "4321" } });
  const f = w.admin({
    action: "admin.forms.create",
    type: "team_registration",
    title: "Projects",
    term: "Fall 2027",
  }).form;
  w.admin({
    action: "admin.forms.update",
    id: f.id,
    patch: { status: "open" },
  });
  w.slug = f.slug;
  return w;
}

/**
 * Opens a page and puts the published version and the reload in the hands of
 * the test.
 */
async function open(t, file, w, options) {
  const dom = await openPage(file, w, options);
  t.after(() => dom.window.close());
  const site = { version: "v1", reloads: 0 };
  dom.window.App.fresh.read = async () => site.version;
  dom.window.App.fresh.reload = () => {
    site.reloads++;
  };
  return {
    dom,
    win: dom.window,
    site,
    fresh: dom.window.App.fresh,
    ...helpers(dom.window),
  };
}

test(
  "Fresh page: untouched auto-reloads once, while typed inputs and open " +
    "dialogs show a localized reload bar",
  async (t) => {
    const p = await open(t, "viewer.html", boot(), { query: "?t=none" });
    p.site.version = "v2";
    await p.fresh.start("v1");
    assert.equal(p.site.reloads, 1);
    assert.equal(p.$(".fresh-bar"), null);

    // Same version never loops; shows status bar and lets user click Reload.
    await p.fresh.check(true);
    assert.equal(p.site.reloads, 1);
    assert.equal(p.$(".fresh-bar").getAttribute("role"), "status");
    p.click('[name="fresh-reload"]');
    assert.equal(p.site.reloads, 2);
    assert.equal(p.win.sessionStorage.getItem("fp_fresh_tried"), "v2");

    p.site.version = "v3";
    await p.fresh.check(true);
    assert.equal(p.site.reloads, 3);
    p.site.version = "v1";
    await p.fresh.check(true);
    assert.equal(p.$(".fresh-bar"), null);

    // Touched Arabic form never reloads and updates bar language dynamically.
    const w = boot();
    const formP = await open(t, "index.html", w, { query: `?f=${w.slug}`, lang: "ar" });
    formP.win.App.form.init();
    await settle();
    await formP.fresh.start("v1");
    formP.type('[name="email"]', "a@b.com");
    formP.site.version = "v2";
    await formP.fresh.check(true);
    assert.equal(formP.site.reloads, 0);
    assert.equal(formP.$(".fresh-bar span").textContent, "فيه نسخة أحدث من الصفحة دي.");
    assert.equal(formP.$('[name="email"]').value, "a@b.com");
    await formP.fresh.check(true);
    assert.equal(formP.$$(".fresh-bar").length, 1);
    formP.win.App.i18n.set("en");
    await settle();
    assert.equal(formP.$(".fresh-bar span").textContent, "A newer version of this page is ready.");

    // Open modal dialog blocks auto-reload and shows bar instead.
    const adm = await open(t, "admin.html", w);
    adm.win.App.api.setPin("4321");
    await adm.win.App.admin.start();
    await settle(10);
    await adm.fresh.start("v1");
    adm.win.App.ui.confirm({ title: "Delete this form?", body: "It leaves the dashboard." });
    adm.site.version = "v2";
    await adm.fresh.check(true);
    assert.ok(adm.$("dialog[open]") && adm.$('[name="fresh-reload"]'));
    assert.equal(adm.site.reloads, 0);
  },
);

test(
  "Fresh page: skips unversioned previews, tolerates offline reads, fetches " +
    "low priority, and dedups across tabs",
  async (t) => {
    const p = await open(t, "viewer.html", boot(), { query: "?t=none" });
    assert.equal(p.win.APP_CONFIG.VERSION, undefined);
    let asked = 0;
    p.win.App.fresh.read = async () => {
      asked++;
      return "v9";
    };
    await p.fresh.check(true);
    await p.fresh.start("");
    assert.equal(asked, 0);

    p.win.App.fresh.read = async () => {
      asked++;
      return "";
    };
    await p.fresh.start("v1");
    await p.fresh.check();
    assert.deepEqual([asked, p.site.reloads, p.$(".fresh-bar")], [1, 0, null]);

    // Real read() uses low priority without query string and BroadcastChannel / timestamp dedup.
    const dom = await openPage("viewer.html", boot(), { query: "?t=none" });
    t.after(() => dom.window.close());
    const fetched = [];
    const posted = [];
    let onMsg = null;
    dom.window.BroadcastChannel = class FakeChannel {
      addEventListener(_type, fn) {
        onMsg = fn;
      }
      postMessage(msg) {
        posted.push({ version: msg.version });
      }
      close() {}
    };
    dom.window.fetch = async (url, opts) => {
      fetched.push({ url, cache: opts?.cache, priority: opts?.priority });
      return { ok: true, json: async () => ({ version: "v1" }) };
    };
    let reloads = 0;
    dom.window.App.fresh.reload = () => {
      reloads++;
    };
    await dom.window.App.fresh.start("v1");
    assert.deepEqual(fetched, [{ url: "version.json", cache: "no-store", priority: "low" }]);
    assert.deepEqual(posted, [{ version: "v1" }]);
    dom.window.localStorage.setItem("fp_fresh_checked_at", String(Date.now()));
    await dom.window.App.fresh.check();
    assert.equal(fetched.length, 1);
    onMsg({ data: { version: "v2" } });
    assert.equal(reloads, 1);
  },
);

test(
  "Fresh page: tolerates blocked storage, ignores future shared timestamps, " +
    "and keeps update bar on transient offline checks",
  async (t) => {
    const p = await open(t, "viewer.html", boot(), { query: "?t=none" });
    await p.fresh.start("v1");
    p.win.document.dispatchEvent(new p.win.Event("input", { bubbles: true }));
    p.site.version = "v2";
    await p.fresh.check(true);
    assert.ok(p.$(".fresh-bar"), "bar shows when newer version is detected on a touched page");

    // Transient offline check (version === "") must not dismiss the existing bar.
    p.site.version = "";
    await p.fresh.check(true);
    assert.ok(p.$(".fresh-bar"), "offline empty check keeps existing update bar");

    // Future cross-tab timestamp must not suppress a non-forced check.
    const realNow = p.win.Date.now;
    let clock = realNow();
    p.win.Date.now = () => clock;
    t.after(() => {
      p.win.Date.now = realNow;
    });
    let reads = 0;
    p.fresh.read = async () => {
      reads++;
      return "v2";
    };
    clock += 60000;
    p.win.localStorage.setItem("fp_fresh_checked_at", String(clock + 60000));
    await p.fresh.check();
    assert.equal(reads, 1, "future fp_fresh_checked_at does not suppress version check");

    // Storage getItem/setItem failures never break checks or reload clicks.
    const origGet = p.win.Storage.prototype.getItem;
    const origSet = p.win.Storage.prototype.setItem;
    p.win.Storage.prototype.getItem = () => {
      throw new Error("SecurityError");
    };
    p.win.Storage.prototype.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    t.after(() => {
      p.win.Storage.prototype.getItem = origGet;
      p.win.Storage.prototype.setItem = origSet;
    });
    await p.fresh.check(true);
    p.click('[name="fresh-reload"]');
    assert.equal(p.site.reloads, 1, "reload button works even when sessionStorage throws");
  },
);

test(
  "Confirm dialog: uses native modal <dialog> with closedby, autofocus " +
    "and coordinate light-dismiss",
  async (t) => {
    const p = await open(t, "viewer.html", boot(), { query: "?t=none" });
    const pending = p.win.App.ui.confirm({
      title: "Delete item?",
      body: "This cannot be undone.",
      danger: true,
    });
    const dialog = p.$("dialog[open].dialog");
    assert.ok(dialog, "confirm renders a native open <dialog>");
    assert.equal(dialog.getAttribute("closedby"), "any");
    assert.equal(dialog.getAttribute("role"), null, "native dialog omits redundant role");
    assert.equal(dialog.getAttribute("aria-modal"), null, "showModal handles modal semantics");
    const labelId = dialog.getAttribute("aria-labelledby");
    assert.equal(p.$(`#${labelId}`).textContent, "Delete item?");
    assert.equal(dialog.querySelector(".btn-quiet").hasAttribute("autofocus"), true);

    // Coordinate-based fallback light-dismiss ignores drags starting inside,
    // non-primary buttons, child targets, and pointercancel.
    dialog.getBoundingClientRect = () => ({ left: 100, right: 400, top: 100, bottom: 300 });
    const firePtr = (type, x, y, button = 0, target = dialog) => {
      const ev = new p.win.Event(type, { bubbles: true });
      ev.clientX = x;
      ev.clientY = y;
      ev.button = button;
      target.dispatchEvent(ev);
    };
    firePtr("pointerdown", 150, 150);
    firePtr("pointerup", 10, 10);
    assert.equal(dialog.open, true, "drag from inside to outside does not dismiss");
    firePtr("pointerdown", 10, 10, 2);
    firePtr("pointerup", 10, 10, 2);
    assert.equal(dialog.open, true, "right-click outside does not dismiss");
    firePtr("pointerdown", 10, 10, 0, dialog.querySelector("h2"));
    firePtr("pointerup", 10, 10, 0, dialog);
    assert.equal(dialog.open, true, "pointerdown on child target does not dismiss");
    firePtr("pointerdown", 10, 10);
    firePtr("pointercancel", 10, 10);
    firePtr("pointerup", 10, 10);
    assert.equal(dialog.open, true, "pointercancel resets outside-press state");
    firePtr("pointerdown", 10, 10);
    firePtr("pointerup", 10, 10);
    assert.equal(await pending, false, "primary click outside resolves false");
    assert.equal(p.$("dialog[open]"), null);

    // Fallback when showModal is absent closes on Escape and removes keydown listener.
    const origShowModal = p.win.HTMLDialogElement.prototype.showModal;
    p.win.HTMLDialogElement.prototype.showModal = undefined;
    t.after(() => {
      p.win.HTMLDialogElement.prototype.showModal = origShowModal;
    });
    const fallback = p.win.App.ui.confirm({ title: "Fallback?", body: "Escape closes it." });
    assert.ok(p.$("dialog[open].dialog"));
    const esc = new p.win.KeyboardEvent("keydown", { key: "Escape", bubbles: true });
    p.win.document.dispatchEvent(esc);
    assert.equal(await fallback, false, "Escape closes fallback confirm dialog");
    assert.equal(p.$("dialog[open]"), null);
  },
);
