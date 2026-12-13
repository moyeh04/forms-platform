const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld } = require("../../../../harness/appsscript-mock.js");

const MINUTE = 1 / 1440;

function boot() {
  const w = createWorld();
  w.call("setup");
  w.call("setAdminPin", "4321");
  w.admin = (body) => w.api({ ...body, admin: { pin: "4321" } });
  w.login = (pin, device) => w.api({ action: "admin.login", admin: { pin, device } });
  return w;
}

function wrongTries(w, n, device) {
  const codes = [];
  for (let i = 0; i < n; i++) codes.push(w.login("0000", device).error.code);
  return codes;
}

test(
  "Admin: 8th wrong PIN locks for 30 minutes with countdown, window expiry, " +
    "and escaped lock message",
  () => {
    const w = boot();
    assert.equal(w.login("4321").ok, true);
    assert.equal(w.api({ action: "admin.forms.list" }).error.code, "bad_pin");
    assert.throws(() => w.call("setAdminPin", "12"), /at least 4/);

    wrongTries(w, 7);
    w.advanceDays(31 * MINUTE);
    assert.equal(wrongTries(w, 1)[0], "bad_pin", "tries >30m apart do not add up");
    w.advanceDays(31 * MINUTE);

    const codes = wrongTries(w, 8);
    assert.deepEqual(codes.slice(0, 7), Array(7).fill("bad_pin"));
    assert.equal(codes[7], "locked");
    const locked = w.login("4321").error;
    assert.equal(locked.code, "locked");
    assert.equal(locked.details.seconds, 30 * 60);
    assert.match(locked.message, /00:30:00/);

    assert.equal(w.call("saveLockMessage", "One\r\n\r\nTwo  "), true);
    const custom = w.login("4321").error;
    assert.equal(custom.message, "One\n\nTwo");
    assert.equal(custom.details.seconds > 0, true);
    assert.equal(w.call("AuthService.lockMessage"), "One\n\nTwo");
    w.call("saveLockMessage", "</textarea><b>hi</b>");
    const html = w.call("LockMessageDialog.dialogHtml");
    assert.ok(html.includes("&lt;/textarea&gt;&lt;b&gt;hi&lt;/b&gt;"));
    assert.equal(html.includes("<b>hi</b>"), false);
    assert.equal(w.call("saveLockMessage", "   "), false);
    assert.match(w.login("4321").error.message, /^Too many wrong PINs/);

    w.advanceDays(29 * MINUTE);
    const later = w.login("4321").error;
    assert.equal(later.code, "locked");
    assert.equal(later.details.seconds, 60);
    assert.match(later.message, /00:01:00/);
    w.advanceDays(2 * MINUTE);
    assert.equal(w.login("4321").ok, true);
  },
);

test("Admin: unlockAdmin lifts every lock and resets wrong-try counters", () => {
  const w = boot();
  const pass = w.login("4321").device;
  assert.equal(w.call("unlockAdmin"), false, "nothing to unlock");
  wrongTries(w, 8);
  wrongTries(w, 8, pass);
  assert.equal(w.call("unlockAdmin"), true);
  assert.equal(w.login("4321").ok, true);
  assert.equal(w.login("4321", pass).ok, true);
  assert.equal(wrongTries(w, 1)[0], "bad_pin");
});

test(
  "Admin: concurrent PIN tries, PIN rotation, and forgotten devices serialize " + "inside lock",
  () => {
    const w = boot();
    wrongTries(w, 7);
    w.beforeLock = () => wrongTries(w, 1);
    assert.equal(w.login("4321").error?.code, "locked");

    const w2 = boot();
    const pass = w2.login("4321").device;
    wrongTries(w2, 8);
    w2.beforeLock = () => w2.call("AuthDevices.forgetAll");
    assert.equal(w2.login("4321", pass).error?.code, "locked");
    w2.call("unlockAdmin");
    w2.beforeLock = () => w2.call("setAdminPin", "9876");
    assert.equal(w2.login("4321").error?.code, "bad_pin");
  },
);

test("Admin: a trusted device is counted apart from strangers and forged passes fail", () => {
  const w = boot();
  const pass = w.login("4321").device;
  assert.match(pass, /^[0-9a-f]{64}$/);
  assert.equal(w.login("4321", pass).device, pass);
  wrongTries(w, 8);
  assert.equal(w.login("4321").error.code, "locked");
  assert.equal(w.login("4321", pass).ok, true);
  assert.equal(
    w.api({ action: "admin.forms.list", admin: { pin: "4321", device: pass } }).ok,
    true,
  );
  assert.equal(w.login("4321", "f".repeat(64)).error.code, "locked");
  const own = wrongTries(w, 8, pass);
  assert.equal(own[7], "device_locked");
  const own8 = w.login("4321", pass).error;
  assert.match(own8.message, /on this device/);
  assert.equal(own8.details.seconds, 30 * 60);
});

test("Admin: device pass lifetime, forgetAll, and PIN rotation revoking all devices", () => {
  const w = boot();
  const pass = w.login("4321").device;
  w.advanceDays(29);
  assert.equal(w.login("4321", pass).device, pass);
  w.advanceDays(2);
  const next = w.login("4321", pass).device;
  assert.notEqual(next, pass);
  assert.equal(w.call("AuthDevices.setDays", "1"), 1);
  w.advanceDays(2);
  assert.notEqual(w.login("4321", next).device, next);
  assert.throws(() => w.call("AuthDevices.setDays", "0"), /whole number/);
  assert.throws(() => w.call("AuthDevices.setDays", "ten"), /whole number/);
  const last = w.login("4321").device;
  assert.equal(w.call("AuthDevices.forgetAll") >= 1, true);
  wrongTries(w, 8);
  assert.equal(w.login("4321", last).error.code, "locked");

  const w2 = boot();
  const p2 = w2.login("4321").device;
  w2.call("setAdminPin", "9876");
  wrongTries(w2, 8);
  assert.equal(w2.login("9876", p2).error.code, "locked");
});
