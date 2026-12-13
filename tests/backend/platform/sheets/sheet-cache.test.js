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

test(
  "SheetCache: stores JSON with TTL, chunks UTF-8 payloads safely, and " +
    "swallows oversized/cache errors",
  () => {
    const w = createWorld({ now: Date.parse("2027-09-01T10:00:00Z") });
    assert.equal(w.call("SheetCache.putJson", "sc:sample", [{ id: "f_1", title: "Demo" }]), true);
    assert.deepEqual(plain(w.call("SheetCache.getJson", "sc:sample")), [
      { id: "f_1", title: "Demo" },
    ]);
    assert.equal(w.cache.has("sc:sample:0"), false);

    w.setNow(w.nowMs + 179 * 1000);
    assert.ok(w.call("SheetCache.getJson", "sc:sample"));
    w.setNow(w.nowMs + 2 * 1000);
    assert.equal(w.call("SheetCache.getJson", "sc:sample"), null, "expires after 180s");

    w.call("SheetCache.putJson", "sc:a", { ok: 1 });
    w.call("SheetCache.putJson", "sc:b", { ok: 2 });
    w.call("SheetCache.clearAll", ["sc:a", "sc:b"]);
    assert.deepEqual(
      [w.call("SheetCache.getJson", "sc:a"), w.call("SheetCache.getJson", "sc:b")],
      [null, null],
    );

    // UTF-8 multi-chunking, eviction/tamper safety, and single-batch remove.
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
      assert.ok(Buffer.byteLength(w.cache.get(`sc:big:${i}`).v, "utf8") <= 85000);
    }
    assert.deepEqual(plain(w.call("SheetCache.getJson", "sc:big")), payload);

    w.cache.delete("sc:big:1");
    assert.equal(w.call("SheetCache.getJson", "sc:big"), null);
    w.call("SheetCache.putJson", "sc:big", payload);
    w.cache.set("sc:big:1", { v: "deadbeef:tampered", until: w.nowMs + 60000 });
    assert.equal(w.call("SheetCache.getJson", "sc:big"), null);
    assert.equal(w.call("SheetCache.putJson", "sc:big", undefined), false);
    assert.equal(w.cache.has("sc:big"), false);

    w.call("SheetCache.putJson", "sc:big", payload);
    w.resetMetrics();
    w.call("SheetCache.remove", "sc:big");
    assert.equal(w.metrics.cacheRemove, 1);
    assert.deepEqual([w.cache.has("sc:big"), w.cache.has("sc:big:0")], [false, false]);

    // Oversized payloads and CacheService write errors fail cleanly without throwing.
    assert.equal(
      w.call("SheetCache.putJson", "sc:huge", { blob: "a".repeat(85000 * 8 + 1024) }),
      false,
    );
    assert.equal(w.cache.has("sc:huge"), false);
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
  },
);

test(
  "SheetCache: forms/lists/clients cache cleanly, bypass under lock, clear on " +
    "onEdit/onChange, and never cache secrets",
  () => {
    const w = boot();
    const form = w.admin({
      action: "admin.forms.create",
      type: "team_registration",
      title: "Cached Form",
      term: "Fall 2027",
    }).form;
    w.admin({ action: "admin.forms.update", id: form.id, patch: { status: "open" } });
    const link = w.admin({
      action: "admin.clients.create",
      name: "Dr. Sam",
      forms: [form.slug],
      withKey: false,
    });

    assert.equal(w.api({ action: "getForm", slug: form.slug }).ok, true);
    assert.equal(w.api({ action: "viewer.me", token: link.token }).ok, true);
    w.api({ action: "admin.login", admin: { pin: "4321" } });
    assert.deepEqual(
      [w.cache.has("sc:forms"), w.cache.has("sc:lists"), w.cache.has("sc:clients")],
      [true, true, true],
    );

    // Secrets and device passes never appear in CacheService.
    const allCacheText = [...w.cache.entries()].map(([k, v]) => k + ":" + v.v).join("\n");
    assert.equal(allCacheText.includes(w.props.get("ADMIN_PIN_HASH")), false);
    assert.equal(allCacheText.includes(w.props.get("PEPPER")), false);
    assert.equal(allCacheText.includes("admin_device:"), false);

    // Warm getForm and warm viewer.me use 0 Sheets RPCs.
    w.resetMetrics();
    assert.equal(w.api({ action: "getForm", slug: form.slug }).form.title, "Cached Form");
    assert.equal(w.api({ action: "viewer.me", token: link.token }).ok, true);
    assert.deepEqual([w.metrics.getValues, w.metrics.openById], [0, 0]);

    // Inside Lock.withLock, FormsRepository bypasses SheetCache.
    w.resetMetrics();
    assert.equal(w.call("Lock.withLock", () => w.call("FormsRepository.readForms")).length, 1);
    assert.ok(w.metrics.getValues > 0);

    // Form & list updates invalidate immediately.
    w.admin({ action: "admin.forms.update", id: form.id, patch: { title: "Renamed Form" } });
    assert.equal(w.cache.has("sc:forms"), false);
    assert.equal(w.api({ action: "getForm", slug: form.slug }).form.title, "Renamed Form");

    const created = w.admin({ action: "admin.lists.create", name: "Rooms", kind: "plain" });
    assert.equal(w.cache.has("sc:lists"), false);
    assert.ok(w.admin({ action: "admin.lists.get" }).lists[created.key]);
    assert.equal(w.cache.has("sc:lists"), true);
    w.admin({ action: "admin.lists.delete", key: created.key });
    assert.equal(w.cache.has("sc:lists"), false);

    // Client revocation bumps REV_CLIENTS and defeats stale backfill or manual stale injection.
    const staleRev = w.call("SheetCache.readRevision", "REV_CLIENTS");
    const staleRows = w.call("ClientsRepository.readClients");
    w.admin({ action: "admin.clients.update", id: link.client.id, patch: { active: false } });
    assert.equal(w.cache.has("sc:clients"), false);
    assert.equal(
      w.call("SheetCache.putVersioned", "sc:clients", "REV_CLIENTS", staleRev, staleRows),
      false,
    );
    w.call("SheetCache.putJson", "sc:clients", { __sv: 1, r: staleRev, d: staleRows });
    assert.equal(w.api({ action: "viewer.me", token: link.token }).error.code, "revoked");

    // Re-enable, warm, test onEdit/onChange clearing registry keys while preserving rate limits.
    w.admin({ action: "admin.clients.update", id: link.client.id, patch: { active: true } });
    assert.equal(w.api({ action: "viewer.me", token: link.token }).ok, true);
    w.api({ action: "getForm", slug: form.slug });
    w.cache.set("admin_fails", { v: "1|9999999999999", until: w.nowMs + 60000 });
    w.call("onEdit");
    assert.deepEqual(
      [
        w.cache.has("sc:forms"),
        w.cache.has("sc:lists"),
        w.cache.has("sc:clients"),
        w.cache.has("admin_fails"),
      ],
      [false, false, false, true],
    );
    w.api({ action: "getForm", slug: form.slug });
    w.call("onChange");
    assert.equal(w.cache.has("sc:forms"), false);

    // Deleting a form invalidates both sc:forms and sc:clients via forgetForm_.
    w.api({ action: "viewer.me", token: link.token });
    w.admin({ action: "admin.forms.delete", id: form.id, confirm: form.slug });
    assert.deepEqual([w.cache.has("sc:clients"), w.cache.has("sc:forms")], [false, false]);
    assert.deepEqual(w.api({ action: "viewer.me", token: link.token }).forms, []);
  },
);

test(
  "SheetCache: reservation slot counts read with 0 Sheets RPCs, bypass lock, " +
    "and invalidate on booking writes",
  () => {
    const w = boot();
    const form = w.admin({
      action: "admin.forms.create",
      type: "reservation",
      title: "Oral Slots",
      term: "Fall 2027",
    }).form;
    const slots = {
      days: [
        {
          label: "Week 1 - Sunday",
          date: "2027-11-14",
          times: ["10:00 - 10:30", "11:00 - 11:30"],
        },
      ],
      capacity: 2,
    };
    w.admin({ action: "admin.forms.update", id: form.id, patch: { status: "open", slots } });
    const cacheKey = "sc:slots:" + form.id;
    const bookingData = (code, time) => ({
      email: `student${code}@example.com`,
      leader_name: "أحمد محمد محمود أحمد",
      leader_code: code,
      phone: "01012345678",
      major: "حاسبات",
      level: "صفر / الأولى",
      section: "4C-TH1",
      curriculum: "2020",
      title: "Secret Project " + code,
      slot: { day: "week-1-sunday", time },
    });
    const book = (code, time) =>
      w.api({ action: "submit", slug: form.slug, data: bookingData(code, time) });

    const first = book("4230001", "10:00 - 10:30");
    assert.equal(first.ok, true);

    // Cold getForm populates sc:slots:<formId> with counts only (zero PII).
    const cold = w.api({ action: "getForm", slug: form.slug });
    assert.equal(cold.ok, true);
    assert.deepEqual(cold.taken, { "week-1-sunday|10:00 - 10:30": 1 });
    assert.equal(w.cache.has(cacheKey), true);
    const cachedRaw = w.cache.get(cacheKey).v;
    assert.equal(cachedRaw.includes("4230001"), false, "zero student codes in slot cache");
    assert.equal(cachedRaw.includes("student4230001"), false, "zero emails in slot cache");
    assert.equal(cachedRaw.includes("01012345678"), false, "zero phones in slot cache");
    assert.equal(cachedRaw.includes("أحمد"), false, "zero names in slot cache");

    // Warm reservation getForm hits SheetCache with 0 openById and 0 getValues.
    w.resetMetrics();
    const warm = w.api({ action: "getForm", slug: form.slug });
    assert.equal(warm.ok, true);
    assert.deepEqual(warm.taken, { "week-1-sunday|10:00 - 10:30": 1 });
    assert.equal(w.metrics.openById, 0, "warm reservation getForm opens 0 spreadsheets");
    assert.equal(w.metrics.getValues, 0, "warm reservation getForm reads 0 Sheets ranges");

    // Inside Lock.withLock, readSlotCounts always bypasses SheetCache and reads live Sheets.
    const liveForm = w.call("FormsRepository.requireForm", form.id);
    w.resetMetrics();
    const lockedCounts = w.call("Lock.withLock", () =>
      w.call("ResponsesRepository.readSlotCounts", liveForm),
    );
    assert.deepEqual(plain(lockedCounts), { "week-1-sunday|10:00 - 10:30": 1 });
    assert.ok(w.metrics.getValues > 0, "locked slot count read bypasses SheetCache");

    // Stale revision captured before a booking write cannot resurrect old slot counts.
    const staleRev = w.call("SheetCache.readRevision", "REV_SLOTS");
    const second = book("4230002", "10:00 - 10:30");
    assert.equal(second.ok, true);
    assert.equal(w.cache.has(cacheKey), false, "submit immediately invalidates sc:slots:<formId>");
    assert.equal(
      w.call("SheetCache.putVersioned", cacheKey, "REV_SLOTS", staleRev, {
        "week-1-sunday|10:00 - 10:30": 1,
      }),
      false,
      "stale putVersioned cannot resurrect old slot counts after submit",
    );
    // Even a manually injected stale-revision blob is rejected on read.
    w.call("SheetCache.putJson", cacheKey, {
      __sv: 1,
      r: staleRev,
      d: { "week-1-sunday|10:00 - 10:30": 1 },
    });
    assert.deepEqual(w.api({ action: "getForm", slug: form.slug }).taken, {
      "week-1-sunday|10:00 - 10:30": 2,
    });

    // Moving a booking invalidates sc:slots:<formId> immediately.
    assert.equal(w.cache.has(cacheKey), true);
    assert.equal(
      w.api({
        action: "update",
        slug: form.slug,
        key: first.key,
        data: { slot: { day: "week-1-sunday", time: "11:00 - 11:30" } },
      }).ok,
      true,
    );
    assert.equal(w.cache.has(cacheKey), false, "edit immediately invalidates sc:slots:<formId>");
    assert.deepEqual(w.api({ action: "getForm", slug: form.slug }).taken, {
      "week-1-sunday|10:00 - 10:30": 1,
      "week-1-sunday|11:00 - 11:30": 1,
    });

    // Cancelling by key invalidates sc:slots:<formId> immediately.
    assert.equal(w.cache.has(cacheKey), true);
    assert.equal(w.api({ action: "remove", slug: form.slug, key: first.key }).removed, true);
    assert.equal(w.cache.has(cacheKey), false, "cancel immediately invalidates sc:slots:<formId>");
    assert.deepEqual(w.api({ action: "getForm", slug: form.slug }).taken, {
      "week-1-sunday|10:00 - 10:30": 1,
    });

    // Admin slot move invalidates sc:slots:<formId> immediately.
    assert.equal(w.cache.has(cacheKey), true);
    assert.equal(
      w.admin({
        action: "admin.submission.update",
        slug: form.slug,
        submissionId: second.id,
        patch: { data: bookingData("4230002", "11:00 - 11:30") },
      }).ok,
      true,
    );
    assert.equal(
      w.cache.has(cacheKey),
      false,
      "admin slot move immediately invalidates sc:slots:<formId>",
    );
    assert.deepEqual(w.api({ action: "getForm", slug: form.slug }).taken, {
      "week-1-sunday|11:00 - 11:30": 1,
    });

    // Admin deletion of a booking invalidates sc:slots:<formId> immediately.
    assert.equal(w.cache.has(cacheKey), true);
    assert.equal(
      w.admin({ action: "admin.submission.delete", slug: form.slug, submissionId: second.id })
        .deleted,
      true,
    );
    assert.equal(
      w.cache.has(cacheKey),
      false,
      "admin delete immediately invalidates sc:slots:<formId>",
    );
    assert.deepEqual(w.api({ action: "getForm", slug: form.slug }).taken, {});

    // onEdit and busy-lock onChange bump REV_SLOTS so cached slot counts miss.
    const revBeforeEdit = w.props.get("REV_SLOTS");
    w.call("onEdit");
    assert.notEqual(w.props.get("REV_SLOTS"), revBeforeEdit, "onEdit bumps REV_SLOTS");
    const revBeforeBusy = w.props.get("REV_SLOTS");
    w.lock.busy = true;
    try {
      w.call("onChange");
    } finally {
      w.lock.busy = false;
    }
    assert.notEqual(
      w.props.get("REV_SLOTS"),
      revBeforeBusy,
      "busy-lock onChange fallback still bumps REV_SLOTS",
    );

    // Deleting the reservation form removes sc:slots:<formId> and bumps REV_SLOTS.
    w.api({ action: "getForm", slug: form.slug });
    assert.equal(w.cache.has(cacheKey), true);
    const revBeforeDelete = w.props.get("REV_SLOTS");
    w.admin({ action: "admin.forms.delete", id: form.id, confirm: form.slug });
    assert.equal(w.cache.has(cacheKey), false, "deleting form removes sc:slots:<formId>");
    assert.notEqual(w.props.get("REV_SLOTS"), revBeforeDelete, "deleting form bumps REV_SLOTS");
  },
);

test(
  "SheetCache: admin form stats cache uses 0 Sheets RPCs with zero PII, " +
    "invalidates on writes, and registry entries use 30-minute TTL",
  () => {
    const w = boot();
    const team = w.admin({
      action: "admin.forms.create",
      type: "team_registration",
      title: "Stats Teams",
      term: "Fall 2027",
    }).form;
    const updated = w.admin({
      action: "admin.forms.update",
      id: team.id,
      patch: {
        status: "open",
        progress: {
          milestones: [{ id: "m1", label: { en: "Proposal", ar: "المقترح" } }],
        },
      },
    });
    assert.equal(updated.ok, true);
    const sub = w.api({
      action: "submit",
      slug: team.slug,
      data: {
        team_size: "2",
        email: "secret-student@example.com",
        leader_name: "أحمد محمد محمود أحمد",
        leader_code: "4231111",
        phone: "01012345678",
        major: "حاسبات",
        level: "صفر / الأولى",
        section: "4C-TH1",
        curriculum: "2020",
        members: [
          {
            name: "سارة خالد حسن علي",
            phone: "01112345678",
            code: "4231112",
            level: "صفر / الأولى",
            curriculum: "2020",
            section: "4C-TH1",
          },
        ],
        title: "Secret Project Title",
      },
    });
    assert.equal(sub.ok, true);

    const statsKey = "sc:stats:" + team.id;
    const cold = w.admin({ action: "admin.forms.get", id: team.slug });
    assert.equal(cold.ok, true);
    assert.deepEqual(cold.teamSizes, { 2: 1 });
    assert.deepEqual(cold.progressMarks, {});
    assert.equal(w.cache.has(statsKey), true);
    const rawStats = w.cache.get(statsKey).v;
    assert.equal(rawStats.includes("4231111"), false, "zero student codes in stats cache");
    assert.equal(rawStats.includes("secret-student"), false, "zero emails in stats cache");
    assert.equal(rawStats.includes("01012345678"), false, "zero phones in stats cache");
    assert.equal(rawStats.includes("أحمد"), false, "zero names in stats cache");

    // Warm admin.forms.get does 0 Sheets reads and opens 0 spreadsheets.
    w.resetMetrics();
    const warm = w.admin({ action: "admin.forms.get", id: team.slug });
    assert.equal(warm.ok, true);
    assert.deepEqual(warm.teamSizes, { 2: 1 });
    assert.equal(w.metrics.openById, 0, "warm admin.forms.get opens 0 spreadsheets");
    assert.equal(w.metrics.getValues, 0, "warm admin.forms.get reads 0 Sheets ranges");

    // Forms/Lists survive 20 minutes while Clients and stats stay bounded to 3 minutes.
    w.admin({ action: "admin.clients.list" });
    assert.ok(w.call("SheetCache.getJson", "sc:clients"), "clients cached after read");
    w.setNow(w.nowMs + 190 * 1000);
    assert.equal(w.call("SheetCache.getJson", statsKey), null, "stats expire after 180s");
    assert.equal(w.call("SheetCache.getJson", "sc:clients"), null, "clients expire after 180s");
    assert.ok(w.call("SheetCache.getJson", "sc:forms"), "registry forms stay cached past 180s");
    assert.ok(w.call("SheetCache.getJson", "sc:lists"), "registry lists stay cached past 180s");
    w.setNow(w.nowMs + 1700 * 1000);
    assert.equal(w.call("SheetCache.getJson", "sc:forms"), null, "registry forms expire at 1800s");

    // Progress mark immediately invalidates sc:stats:<formId> and updates progressMarks.
    w.admin({ action: "admin.forms.get", id: team.slug });
    assert.equal(w.cache.has(statsKey), true);
    const revBeforeMark = w.props.get("REV_STATS");
    const marked = w.admin({
      action: "admin.progress.mark",
      slug: team.slug,
      submissionId: sub.id,
      milestone: "m1",
      state: "submitted",
    });
    assert.equal(marked.ok, true);
    assert.equal(w.cache.has(statsKey), false, "progress mark invalidates stats cache");
    assert.notEqual(w.props.get("REV_STATS"), revBeforeMark, "progress mark bumps REV_STATS");
    assert.deepEqual(w.admin({ action: "admin.forms.get", id: team.slug }).progressMarks, {
      m1: 1,
    });

    // onEdit and busy-lock fallback bump every registry revision including REV_STATS.
    const revBeforeEdit = w.props.get("REV_STATS");
    w.call("onEdit");
    assert.notEqual(w.props.get("REV_STATS"), revBeforeEdit, "onEdit bumps REV_STATS");
    const beforeBusy = {
      forms: w.props.get("REV_FORMS"),
      lists: w.props.get("REV_LISTS"),
      clients: w.props.get("REV_CLIENTS"),
      stats: w.props.get("REV_STATS"),
    };
    w.lock.busy = true;
    try {
      w.call("onChange");
    } finally {
      w.lock.busy = false;
    }
    assert.notEqual(w.props.get("REV_FORMS"), beforeBusy.forms, "busy fallback bumps REV_FORMS");
    assert.notEqual(w.props.get("REV_LISTS"), beforeBusy.lists, "busy fallback bumps REV_LISTS");
    assert.notEqual(
      w.props.get("REV_CLIENTS"),
      beforeBusy.clients,
      "busy fallback bumps REV_CLIENTS",
    );
    assert.notEqual(w.props.get("REV_STATS"), beforeBusy.stats, "busy fallback bumps REV_STATS");

    // setup() also bumps REV_STATS.
    const revBeforeSetup = w.props.get("REV_STATS");
    w.call("setup");
    assert.notEqual(w.props.get("REV_STATS"), revBeforeSetup, "setup bumps REV_STATS");

    // CacheService errors during onEdit never prevent all five REV_* bumps in fallback.
    const beforeErr = {
      forms: w.props.get("REV_FORMS"),
      lists: w.props.get("REV_LISTS"),
      clients: w.props.get("REV_CLIENTS"),
      slots: w.props.get("REV_SLOTS"),
      stats: w.props.get("REV_STATS"),
    };
    const origGetScriptCache = w.ctx.CacheService.getScriptCache;
    w.ctx.CacheService.getScriptCache = () => ({
      get: () => null,
      getAll: () => ({}),
      put: () => {},
      putAll: () => {},
      remove: () => {},
      removeAll: () => {
        throw new Error("cache quota");
      },
    });
    try {
      w.call("onEdit");
    } finally {
      w.ctx.CacheService.getScriptCache = origGetScriptCache;
    }
    assert.notEqual(w.props.get("REV_FORMS"), beforeErr.forms, "cache error still bumps REV_FORMS");
    assert.notEqual(w.props.get("REV_LISTS"), beforeErr.lists, "cache error still bumps REV_LISTS");
    assert.notEqual(
      w.props.get("REV_CLIENTS"),
      beforeErr.clients,
      "cache error still bumps REV_CLIENTS",
    );
    assert.notEqual(w.props.get("REV_SLOTS"), beforeErr.slots, "cache error still bumps REV_SLOTS");
    assert.notEqual(w.props.get("REV_STATS"), beforeErr.stats, "cache error still bumps REV_STATS");
  },
);
