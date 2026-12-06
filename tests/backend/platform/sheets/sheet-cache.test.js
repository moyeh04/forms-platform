const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld } = require("../../../harness/appsscript-mock.js");

const plain = (v) => JSON.parse(JSON.stringify(v));

function boot() {
  const w = createWorld({ now: Date.parse("2027-09-01T10:00:00Z") });
  w.call("setup");
  w.call("setAdminPin", "4321");
  w.admin = (b) => w.api({ ...b, admin: { pin: "4321" } });
  return w;
}

test("SheetCache: stores small JSON with 180s default TTL and removes cleanly", () => {
  const w = createWorld({ now: Date.parse("2027-09-01T10:00:00Z") });
  assert.equal(w.call("SheetCache.putJson", "sc:sample", [{ id: "f_1", title: "Demo" }]), true);
  assert.deepEqual(plain(w.call("SheetCache.getJson", "sc:sample")), [
    { id: "f_1", title: "Demo" },
  ]);
  assert.equal(w.cache.has("sc:sample:0"), false, "small values are stored without chunking");

  w.setNow(w.nowMs + 179 * 1000);
  assert.deepEqual(plain(w.call("SheetCache.getJson", "sc:sample")), [
    { id: "f_1", title: "Demo" },
  ]);
  w.setNow(w.nowMs + 2 * 1000);
  assert.equal(w.call("SheetCache.getJson", "sc:sample"), null, "expires after 180 seconds");

  w.call("SheetCache.putJson", "sc:a", { ok: 1 });
  w.call("SheetCache.putJson", "sc:b", { ok: 2 });
  w.call("SheetCache.clearAll", ["sc:a", "sc:b"]);
  assert.equal(w.call("SheetCache.getJson", "sc:a"), null);
  assert.equal(w.call("SheetCache.getJson", "sc:b"), null);
});

test("SheetCache: chunks UTF-8 payloads over 85 KB safely and handles partial eviction", () => {
  const w = createWorld();
  const payload = {
    arabic: "أحمد محمد محمود ".repeat(2600),
    emoji: "🚀🎯".repeat(1200),
    ascii: "x".repeat(30000),
  };
  assert.ok(Buffer.byteLength(JSON.stringify(payload), "utf8") > 85000);
  assert.equal(w.call("SheetCache.putJson", "sc:big", payload), true);

  const manifest = JSON.parse(w.cache.get("sc:big").v);
  assert.ok(manifest.chunks >= 2 && manifest.chunks <= 8);
  for (let i = 0; i < manifest.chunks; i++) {
    const chunk = w.cache.get(`sc:big:${i}`).v;
    assert.ok(Buffer.byteLength(chunk, "utf8") <= 85000, `chunk ${i} stays under 85 KB UTF-8`);
  }
  assert.deepEqual(plain(w.call("SheetCache.getJson", "sc:big")), payload);

  // Evicting one chunk forces a clean cache miss rather than corrupt JSON.
  w.cache.delete("sc:big:1");
  assert.equal(w.call("SheetCache.getJson", "sc:big"), null);

  // A chunk carrying a mismatched generation token is rejected cleanly.
  w.call("SheetCache.putJson", "sc:big", payload);
  w.cache.set("sc:big:1", { v: "deadbeef:tampered", until: w.nowMs + 60000 });
  assert.equal(w.call("SheetCache.getJson", "sc:big"), null);

  // Undefined values are rejected without throwing and clear stale entries.
  assert.equal(w.call("SheetCache.putJson", "sc:big", undefined), false);
  assert.equal(w.cache.has("sc:big"), false);

  w.call("SheetCache.putJson", "sc:big", payload);
  w.resetMetrics();
  w.call("SheetCache.remove", "sc:big");
  assert.equal(w.metrics.cacheRemove, 1, "remove clears manifest and chunks in one batch RPC");
  assert.equal(w.cache.has("sc:big"), false);
  assert.equal(w.cache.has("sc:big:0"), false);
});

test("SheetCache: skips payloads above max chunks or cache errors without throwing", () => {
  const w = createWorld();
  const oversized = { blob: "a".repeat(85000 * 8 + 1024) };
  assert.equal(w.call("SheetCache.putJson", "sc:huge", oversized), false);
  assert.equal(w.cache.has("sc:huge"), false);
  assert.equal(w.call("SheetCache.getJson", "sc:huge"), null);

  // A CacheService failure on put or putAll is swallowed cleanly.
  const realCache = w.ctx.CacheService.getScriptCache;
  w.ctx.CacheService.getScriptCache = () => ({
    put() {
      throw new Error("Cache write failed");
    },
    putAll() {
      throw new Error("Cache batch failed");
    },
    get: () => null,
    getAll: () => ({}),
    remove: () => {},
    removeAll: () => {},
  });
  assert.equal(w.call("SheetCache.putJson", "sc:err", { ok: true }), false);
  assert.equal(w.call("SheetCache.putJson", "sc:err2", { s: "a".repeat(90000) }), false);
  w.ctx.CacheService.getScriptCache = realCache;
});

test("SheetCache: forms and lists read through cache, bypass under lock, and invalidate", () => {
  const w = boot();
  const form = w.admin({
    action: "admin.forms.create",
    type: "team_registration",
    title: "Cached Form",
    term: "Fall 2027",
  }).form;
  w.admin({ action: "admin.forms.update", id: form.id, patch: { status: "open" } });

  // Warm the script cache for both Forms and Lists.
  assert.equal(w.api({ action: "getForm", slug: form.slug }).ok, true);
  assert.equal(w.cache.has("sc:forms"), true);
  assert.equal(w.cache.has("sc:lists"), true);

  // Second read hits CacheService with zero Sheets getValues calls.
  w.resetMetrics();
  assert.equal(w.api({ action: "getForm", slug: form.slug }).form.title, "Cached Form");
  assert.equal(w.metrics.getValues, 0, "warm getForm makes zero Sheets reads");

  // Inside Lock.withLock, FormsRepository bypasses SheetCache and reads Sheets.
  w.resetMetrics();
  const insideLock = w.call("Lock.withLock", () => w.call("FormsRepository.readForms"));
  assert.equal(insideLock.length, 1);
  assert.ok(w.metrics.getValues > 0, "locked write paths read fresh Sheets");

  // Updating the form invalidates sc:forms immediately.
  w.admin({ action: "admin.forms.update", id: form.id, patch: { title: "Renamed Form" } });
  assert.equal(w.cache.has("sc:forms"), false);
  assert.equal(w.api({ action: "getForm", slug: form.slug }).form.title, "Renamed Form");

  // Updating a list invalidates sc:lists immediately.
  const created = w.admin({ action: "admin.lists.create", name: "Rooms", kind: "plain" });
  assert.equal(w.cache.has("sc:lists"), false);
  assert.ok(w.admin({ action: "admin.lists.get" }).lists[created.key]);
  assert.equal(w.cache.has("sc:lists"), true);
  w.admin({ action: "admin.lists.delete", key: created.key });
  assert.equal(w.cache.has("sc:lists"), false);
});

test("SheetCache: warm viewer auth uses 0 Sheets RPCs inside lock and revokes instantly", () => {
  const w = boot();
  const form = w.admin({
    action: "admin.forms.create",
    type: "team_registration",
    title: "Auth Cache Form",
    term: "Fall 2027",
  }).form;
  w.admin({ action: "admin.forms.update", id: form.id, patch: { status: "open" } });
  const link = w.admin({
    action: "admin.clients.create",
    name: "Dr. Sam",
    forms: [form.slug],
    withKey: false,
  });

  // First viewer.me warms sc:clients and sc:forms.
  assert.equal(w.api({ action: "viewer.me", token: link.token }).ok, true);
  assert.equal(w.cache.has("sc:clients"), true);

  // Second viewer.me reads sc:clients inside ScriptLock with zero Sheets RPCs.
  w.resetMetrics();
  const warm = w.api({ action: "viewer.me", token: link.token });
  assert.equal(warm.ok, true);
  assert.equal(w.metrics.getValues, 0, "warm viewer auth does 0 Sheets reads");
  assert.equal(w.metrics.openById, 0, "warm viewer auth opens 0 spreadsheets");

  // Revocation bumps REV_CLIENTS so an unlocked read cannot resurrect stale rows.
  const staleRev = w.call("SheetCache.readRevision", "REV_CLIENTS");
  const staleRows = w.call("ClientsRepository.readClients");
  w.admin({ action: "admin.clients.update", id: link.client.id, patch: { active: false } });
  assert.equal(w.cache.has("sc:clients"), false);
  assert.equal(
    w.call("SheetCache.putVersioned", "sc:clients", "REV_CLIENTS", staleRev, staleRows),
    false,
    "putVersioned refuses stale backfill after revocation",
  );
  // Even if a stale-revision blob were manually injected, getVersioned rejects it.
  w.call("SheetCache.putJson", "sc:clients", { __sv: 1, r: staleRev, d: staleRows });
  assert.equal(w.api({ action: "viewer.me", token: link.token }).error.code, "revoked");

  // Deleting a form invalidates sc:clients via forgetForm_.
  w.admin({ action: "admin.clients.update", id: link.client.id, patch: { active: true } });
  assert.equal(w.api({ action: "viewer.me", token: link.token }).ok, true);
  assert.equal(w.cache.has("sc:clients"), true);
  w.admin({ action: "admin.forms.delete", id: form.id, confirm: form.slug });
  assert.equal(w.cache.has("sc:clients"), false);
  assert.equal(w.cache.has("sc:forms"), false);
  assert.deepEqual(w.api({ action: "viewer.me", token: link.token }).forms, []);
});

test("SheetCache: onEdit clears registry keys and never caches secrets or responses", () => {
  const w = boot();
  const form = w.admin({
    action: "admin.forms.create",
    type: "team_registration",
    title: "Secret Guard",
    term: "Fall 2027",
  }).form;
  w.admin({ action: "admin.forms.update", id: form.id, patch: { status: "open" } });
  w.admin({ action: "admin.clients.create", name: "Viewer", forms: [form.slug], withKey: false });
  w.api({ action: "getForm", slug: form.slug });
  w.admin({ action: "admin.clients.list" });
  w.api({ action: "admin.login", admin: { pin: "4321" } });

  assert.equal(w.cache.has("sc:forms"), true);
  assert.equal(w.cache.has("sc:lists"), true);
  assert.equal(w.cache.has("sc:clients"), true);

  // Sensitive secrets and device passes must never appear in CacheService.
  const allCacheText = [...w.cache.entries()].map(([k, v]) => k + ":" + v.v).join("\n");
  assert.equal(allCacheText.includes(w.props.get("ADMIN_PIN_HASH")), false);
  assert.equal(allCacheText.includes(w.props.get("PEPPER")), false);
  assert.equal(allCacheText.includes("admin_device:"), false);

  w.cache.set("admin_fails", { v: "1|9999999999999", until: w.nowMs + 60000 });
  w.call("onEdit");
  assert.equal(w.cache.has("sc:forms"), false);
  assert.equal(w.cache.has("sc:lists"), false);
  assert.equal(w.cache.has("sc:clients"), false);
  assert.equal(w.cache.has("admin_fails"), true, "onEdit leaves rate-limit entries intact");

  w.api({ action: "getForm", slug: form.slug });
  assert.equal(w.cache.has("sc:forms"), true);
  w.call("onChange");
  assert.equal(w.cache.has("sc:forms"), false, "onChange clears registry cache too");
});
