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

test("RateLimit: handles legacy counters, expired entries, and malformed timestamps safely", () => {
  const w = boot();
  const now = w.nowMs;
  const cache = w.ctx.CacheService.getScriptCache();

  // Expired timestamp resets count and untilMs to 0.
  cache.put("rl:expired", "10|" + (now - 1000), 60);
  assert.deepEqual(JSON.parse(JSON.stringify(w.call("RateLimit.read", "rl:expired"))), {
    count: 0,
    untilMs: 0,
  });

  // Non-finite and out-of-range timestamps sanitize to 0 and never throw RangeError.
  cache.put("rl:inf", "10|Infinity", 60);
  assert.deepEqual(JSON.parse(JSON.stringify(w.call("RateLimit.read", "rl:inf"))), {
    count: 10,
    untilMs: 0,
  });
  cache.put("rl:huge", "10|1e20", 60);
  assert.deepEqual(JSON.parse(JSON.stringify(w.call("RateLimit.read", "rl:huge"))), {
    count: 10,
    untilMs: 0,
  });
  assert.equal(w.call("RateLimit.details", Infinity).seconds, 0);
  assert.equal(w.call("RateLimit.details", 1e20).seconds, 0);
  assert.equal(w.call("RateLimit.details", -500).seconds, 0);

  // Negative counts clamp to 0.
  cache.put("rl:neg", "-5|" + (now + 30000), 60);
  assert.deepEqual(JSON.parse(JSON.stringify(w.call("RateLimit.read", "rl:neg"))), {
    count: 0,
    untilMs: now + 30000,
  });

  // Legacy counter ("10" without |untilMs) reports "Try again shortly.", never 00:00:00.
  const form = w.admin({
    action: "admin.forms.create",
    type: "team_registration",
    title: "Teams",
    term: "Fall 2027",
  }).form;
  w.admin({ action: "admin.forms.update", id: form.id, patch: { status: "open" } });
  cache.put("badkey:" + form.id, "10", 60);
  const legacyKey = w.api({ action: "lookup", slug: form.slug, key: "00000" });
  assert.equal(legacyKey.error.code, "too_many_attempts");
  assert.equal(legacyKey.error.details.seconds, 0);
  assert.ok(legacyKey.error.message.includes("Try again shortly."));
  assert.equal(legacyKey.error.message.includes("00:00:00"), false);

  const link = w.admin({
    action: "admin.clients.create",
    name: "Reviewer",
    forms: [form.id],
    withKey: true,
  });
  cache.put("client_key:" + link.client.id, "5", 600);
  const legacyClientKey = w.api({ action: "viewer.me", token: link.token, accessKey: "000000" });
  assert.equal(legacyClientKey.error.code, "key_locked");
  assert.equal(legacyClientKey.error.details.seconds, 0);
  assert.ok(legacyClientKey.error.message.includes("Try again shortly."));
  assert.equal(legacyClientKey.error.message.includes("00:00:00"), false);

  cache.put("bad_tokens", "30", 60);
  const legacyTokens = w.api({ action: "viewer.me", token: "nope" });
  assert.equal(legacyTokens.error.code, "too_many_attempts");
  assert.equal(legacyTokens.error.details.seconds, 0);
  assert.ok(legacyTokens.error.message.includes("Try again shortly."));
  assert.equal(legacyTokens.error.message.includes("00:00:00"), false);
});
