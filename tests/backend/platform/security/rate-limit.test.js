const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld } = require("../../../harness/appsscript-mock.js");

function boot() {
  const w = createWorld({ now: Date.parse("2027-10-15T10:00:00Z") });
  w.call("setup");
  w.call("setAdminPin", "4321");
  w.admin = (body) => w.api({ ...body, admin: { pin: "4321" } });
  return w;
}

test("RateLimit: records count and deadline, computes secondsLeft/details, and clears", () => {
  const w = boot();
  assert.deepEqual(JSON.parse(JSON.stringify(w.call("RateLimit.read", "rl:test"))), {
    count: 0,
    untilMs: 0,
  });
  const rec = JSON.parse(JSON.stringify(w.call("RateLimit.record", "rl:test", 3, 60)));
  const untilMs = Date.parse("2027-10-15T10:01:00Z");
  assert.deepEqual(rec, { count: 3, untilMs });
  assert.deepEqual(JSON.parse(JSON.stringify(w.call("RateLimit.read", "rl:test"))), {
    count: 3,
    untilMs,
  });
  w.setNow("2027-10-15T10:00:15Z");
  assert.equal(w.call("RateLimit.secondsLeft", untilMs), 45);
  assert.deepEqual(JSON.parse(JSON.stringify(w.call("RateLimit.details", untilMs))), {
    seconds: 45,
    until: "2027-10-15T10:01:00.000Z",
  });
  w.call("RateLimit.clear", "rl:test");
  assert.deepEqual(JSON.parse(JSON.stringify(w.call("RateLimit.read", "rl:test"))), {
    count: 0,
    untilMs: 0,
  });
});

test("RateLimit: edit-key throttling returns structured seconds and until details", () => {
  const w = boot();
  const form = w.admin({
    action: "admin.forms.create",
    type: "team_registration",
    title: "Teams",
    term: "Fall 2027",
  }).form;
  w.admin({ action: "admin.forms.update", id: form.id, patch: { status: "open" } });
  for (let i = 0; i < 10; i++) {
    assert.equal(w.api({ action: "lookup", slug: form.slug, key: "00000" }).error.code, "bad_key");
  }
  const locked = w.api({ action: "lookup", slug: form.slug, key: "00000" });
  assert.equal(locked.error.code, "too_many_attempts");
  assert.equal(locked.error.details.seconds, 60);
  assert.equal(locked.error.details.until, "2027-10-15T10:01:00.000Z");
  assert.ok(locked.error.message.includes("00:01:00"));
});

test("RateLimit: viewer bad-token and access-key lockouts return countdown details", () => {
  const w = boot();
  const form = w.admin({
    action: "admin.forms.create",
    type: "team_registration",
    title: "Teams",
    term: "Fall 2027",
  }).form;
  w.admin({ action: "admin.forms.update", id: form.id, patch: { status: "open" } });
  const link = w.admin({
    action: "admin.clients.create",
    name: "Reviewer",
    forms: [form.id],
    withKey: true,
  });
  for (let i = 0; i < 5; i++) {
    assert.equal(
      w.api({ action: "viewer.me", token: link.token, accessKey: "000000" }).error.code,
      "bad_access_key",
    );
  }
  const keyLocked = w.api({ action: "viewer.me", token: link.token, accessKey: "000000" });
  assert.equal(keyLocked.error.code, "key_locked");
  assert.equal(keyLocked.error.details.seconds, 600);
  assert.equal(keyLocked.error.details.until, "2027-10-15T10:10:00.000Z");
  assert.ok(keyLocked.error.message.includes("00:10:00"));

  for (let i = 0; i < 30; i++) {
    assert.equal(w.api({ action: "viewer.me", token: "nope" }).error.code, "bad_token");
  }
  const tokenLocked = w.api({ action: "viewer.me", token: "nope" });
  assert.equal(tokenLocked.error.code, "too_many_attempts");
  assert.equal(tokenLocked.error.details.seconds, 60);
  assert.equal(tokenLocked.error.details.until, "2027-10-15T10:01:00.000Z");
  assert.ok(tokenLocked.error.message.includes("00:01:00"));
});
