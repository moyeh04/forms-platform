/**
 * Client-side read cache, in-flight deduplication, safe read retries,
 * one-shot boot prefetch consumption, and public getForm SWR slot locking.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld } = require("../../../harness/appsscript-mock.js");
const { openPage, helpers, settle } = require("../../../harness/dom.js");

function bootReservation() {
  const w = createWorld({ now: Date.parse("2027-11-14T09:00:00Z") });
  w.call("setup");
  w.call("setAdminPin", "4321");
  w.admin = (b) => w.api({ ...b, admin: { pin: "4321" } });
  const form = w.admin({
    action: "admin.forms.create",
    type: "reservation",
    title: "Defense slots",
    term: "Fall 2027",
  }).form;
  w.admin({
    action: "admin.forms.update",
    id: form.id,
    patch: {
      status: "open",
      slots: {
        days: [
          {
            id: "sun",
            label: "Sunday",
            date: "2027-11-14",
            times: ["12:30 - 12:50", "12:55 - 13:15"],
          },
        ],
        capacity: 1,
      },
    },
  });
  return { w, form };
}

test(
  "Read cache: deduplicates concurrent reads and serves fresh hits " + "without extra fetches",
  async (t) => {
    const { w, form } = bootReservation();
    const dom = await openPage("index.html", w, { query: `?f=${form.slug}` });
    t.after(() => dom.window.close());
    let calls = 0;
    dom.window.fetch = async (_url, opts) => {
      calls++;
      await new Promise((r) => setTimeout(r, 15));
      return { json: async () => w.api(JSON.parse(opts.body)) };
    };
    const [a, b] = await Promise.all([
      dom.window.App.api.call({ action: "getForm", slug: form.slug }),
      dom.window.App.api.call({ action: "getForm", slug: form.slug }),
    ]);
    assert.equal(calls, 1, "concurrent identical reads share one in-flight request");
    assert.equal(a.form.slug, form.slug);
    assert.equal(b.form.slug, form.slug);
    a.form.title = "Mutated by caller";
    const c = await dom.window.App.api.call({ action: "getForm", slug: form.slug });
    assert.equal(calls, 1, "fresh cache hit skips the network");
    assert.equal(
      c.form.title,
      "Defense slots",
      "cached snapshot is cloned so mutations do not leak",
    );
  },
);

test(
  "Read cache: clears on mutating calls and logout, and retries network " + "errors on reads only",
  async (t) => {
    const { w, form } = bootReservation();
    const dom = await openPage("admin.html", w);
    t.after(() => dom.window.close());
    const { api } = dom.window.App;
    api.setPin("4321");
    let listCalls = 0;
    let updateCalls = 0;
    let failFirstList = true;
    dom.window.fetch = async (_url, opts) => {
      const body = JSON.parse(opts.body);
      if (body.action === "admin.forms.list") {
        listCalls++;
        if (failFirstList) {
          failFirstList = false;
          throw new Error("offline");
        }
      }
      if (body.action === "admin.forms.update") {
        updateCalls++;
        throw new Error("offline");
      }
      return { json: async () => w.api(body) };
    };
    const res = await api.admin("admin.forms.list");
    assert.equal(res.forms.length, 1);
    assert.equal(listCalls, 2, "read action retries once after a transient network error");
    await api.admin("admin.forms.list");
    assert.equal(listCalls, 2, "second read hits the fresh cache");
    await assert.rejects(
      () => api.admin("admin.forms.update", { id: form.id, patch: { title: "X" } }),
      (e) => e.code === "network",
    );
    assert.equal(updateCalls, 1, "mutating actions never retry on network errors");
    await api.admin("admin.forms.list");
    assert.equal(listCalls, 3, "mutating call cleared the read cache");
    api.setPin("");
    assert.equal(
      dom.window.localStorage.length,
      0,
      "admin data and PINs are never persisted to localStorage",
    );
    api.setPin("4321");
    await api.admin("admin.forms.list");
    assert.equal(listCalls, 4, "changing PIN / logout clears cached admin reads");
  },
);

test(
  "Read cache: public getForm SWR paints immediately and keeps reservation slots " +
    "disabled until live taken arrives",
  async (t) => {
    const { w, form } = bootReservation();
    const dom = await openPage("index.html", w, { query: `?f=${form.slug}` });
    t.after(() => dom.window.close());
    const p = helpers(dom.window);
    const livePayload = w.api({ action: "getForm", slug: form.slug });
    dom.window.App.readCache.writePublicForm(form.slug, livePayload);

    // Hold the live getForm fetch open so we can inspect the instant SWR render.
    let release;
    const gate = new Promise((r) => {
      release = r;
    });
    const fullLive = { ...livePayload, taken: { "sun|12:30 - 12:50": 1 } };
    dom.window.fetch = async () => {
      await gate;
      return { json: async () => fullLive };
    };

    const initPromise = dom.window.App.form.init();
    // Jump directly to the slot step while live getForm is still pending.
    const S = dom.window.App.form._state;
    assert.equal(S.view, "form", "cached public form rendered synchronously before live fetch");
    assert.equal(S.slotsLoading, true, "reservation slots start locked until live taken arrives");
    const slotStep = S.steps.findIndex((st) => st.fields.some((fd) => fd.role === "slot"));
    dom.window.App.formPage.go(slotStep);
    const dayBtn = p.$('[name="day-sun"]');
    assert.ok(dayBtn, "calendar day button renders");
    assert.equal(dayBtn.disabled, true, "day button stays disabled while live taken is loading");
    assert.equal(p.$(".slot").getAttribute("aria-busy"), "true");

    release();
    await initPromise;
    await settle();
    assert.equal(S.slotsLoading, false);
    assert.equal(p.$('[name="day-sun"]').disabled, false, "live availability unlocks the day");
    p.click('[name="day-sun"]');
    const chips = p.$$(".slot-chip.time");
    assert.equal(chips[0].disabled, true, "slot filled in live taken is disabled");
    assert.equal(chips[1].disabled, false, "open slot in live taken is clickable");
  },
);

test("Read cache: public getForm SWR enforces versioned keys and a 5-entry LRU cap", async (t) => {
  const { w, form } = bootReservation();
  const dom = await openPage("index.html", w, { query: `?f=${form.slug}` });
  t.after(() => dom.window.close());
  dom.window.APP_CONFIG.VERSION = "v-new";
  dom.window.localStorage.setItem(
    "fp_form_swr:v-old:legacy",
    JSON.stringify({ at: Date.now(), used: Date.now(), data: { ok: true, form, state: "open" } }),
  );
  const rc = dom.window.App.readCache;
  for (let i = 1; i <= 6; i++) {
    rc.writePublicForm(`slug-${i}`, {
      ok: true,
      form: { ...form, slug: `slug-${i}` },
      state: "open",
      taken: { "sun|12:30 - 12:50": 1 },
    });
  }
  assert.equal(
    dom.window.localStorage.getItem("fp_form_swr:v-old:legacy"),
    null,
    "older deploy versions are pruned on write",
  );
  const swrKeys = [];
  for (let i = 0; i < dom.window.localStorage.length; i++) {
    const k = dom.window.localStorage.key(i);
    if (k.startsWith("fp_form_swr:")) swrKeys.push(k);
  }
  assert.equal(swrKeys.length, 5, "LRU cap retains at most 5 public forms");
  const stored = rc.readPublicForm("slug-6");
  assert.equal(stored.taken, undefined, "live taken counts are never stored in localStorage");
});

test(
  "API: consumes matching one-shot window.__FP_BOOT__ prefetch " + "before calling fetch",
  async (t) => {
    const { w, form } = bootReservation();
    const dom = await openPage("index.html", w, { query: `?f=${form.slug}` });
    t.after(() => dom.window.close());
    let fetchCalls = 0;
    dom.window.fetch = async (_url, opts) => {
      fetchCalls++;
      return { json: async () => w.api(JSON.parse(opts.body)) };
    };
    const payload = w.api({ action: "getForm", slug: form.slug });
    dom.window.__FP_BOOT__ = [
      {
        action: "getForm",
        slug: form.slug,
        at: Date.now(),
        promise: Promise.resolve({ json: async () => payload }),
      },
    ];
    const first = await dom.window.App.api.call({ action: "getForm", slug: form.slug });
    assert.equal(first.form.slug, form.slug);
    assert.equal(fetchCalls, 0, "first call consumed the boot prefetch without calling fetch");
    assert.equal(dom.window.__FP_BOOT__.length, 0, "boot entry is removed after one-shot use");
    await dom.window.App.api.call({ action: "getForm", slug: form.slug }, { force: true });
    assert.equal(fetchCalls, 1, "subsequent forced read calls fetch directly");
  },
);

test(
  "API: boot entries enforce 15s TTL, device match, force skip, " +
    "and clearBoot on write and logout",
  async (t) => {
    const { w, form } = bootReservation();
    const dom = await openPage("admin.html", w);
    t.after(() => dom.window.close());
    const { api } = dom.window.App;
    api.setDevice("dev-real");
    api.setPin("4321");
    let fetchCalls = 0;
    dom.window.fetch = async (_url, opts) => {
      fetchCalls++;
      return { json: async () => w.api(JSON.parse(opts.body)) };
    };
    const listRes = w.api({ action: "admin.forms.list", admin: { pin: "4321" } });

    // Expired entry and mismatched device entry are ignored; expired is pruned.
    let expiredAborted = 0;
    dom.window.__FP_BOOT__ = [
      {
        action: "admin.forms.list",
        pin: "4321",
        device: "dev-real",
        at: Date.now() - 20000,
        abort: () => expiredAborted++,
        promise: Promise.resolve({ json: async () => listRes }),
      },
      {
        action: "admin.forms.list",
        pin: "4321",
        device: "dev-other",
        at: Date.now(),
        promise: Promise.resolve({ json: async () => listRes }),
      },
    ];
    await api.admin("admin.forms.list");
    assert.equal(fetchCalls, 1, "expired and wrong-device boot entries do not match");
    assert.equal(expiredAborted, 1, "expired boot entry is aborted and pruned");
    assert.equal(dom.window.__FP_BOOT__.length, 1, "only non-expired non-matching entry remains");

    // Plain force:true does not consume boot; force:true with useBoot:true does.
    dom.window.__FP_BOOT__ = [
      {
        action: "admin.forms.list",
        pin: "4321",
        device: "dev-real",
        at: Date.now(),
        promise: Promise.resolve({ json: async () => listRes }),
      },
    ];
    await api.admin("admin.forms.list", null, undefined, { force: true });
    assert.equal(fetchCalls, 2, "plain force:true ignores __FP_BOOT__");
    assert.equal(dom.window.__FP_BOOT__.length, 1, "boot entry remains untouched by plain force");
    await api.admin("admin.forms.list", null, undefined, { force: true, useBoot: true });
    assert.equal(fetchCalls, 2, "force:true with useBoot:true consumes matching boot entry");
    assert.equal(dom.window.__FP_BOOT__.length, 0);

    // Non-read mutation and setPin clear remaining boot entries.
    let clearedAborts = 0;
    dom.window.__FP_BOOT__ = [
      {
        action: "admin.forms.list",
        pin: "4321",
        device: "dev-real",
        at: Date.now(),
        abort: () => clearedAborts++,
        promise: new Promise(() => {}),
      },
    ];
    await api.admin("admin.forms.update", { id: form.id, patch: { title: "Updated" } });
    assert.equal(dom.window.__FP_BOOT__.length, 0, "mutation clears __FP_BOOT__");
    assert.equal(clearedAborts, 1);

    dom.window.__FP_BOOT__ = [
      {
        action: "admin.forms.list",
        pin: "4321",
        device: "dev-real",
        at: Date.now(),
        promise: new Promise(() => {}),
      },
    ];
    api.setPin("");
    assert.equal(dom.window.__FP_BOOT__.length, 0, "setPin clears __FP_BOOT__");
  },
);

test(
  "API: timeouts reject with code 'timeout' without retrying " + "and time out hung boot promises",
  async (t) => {
    const { w, form } = bootReservation();
    const dom = await openPage("index.html", w, { query: `?f=${form.slug}` });
    t.after(() => dom.window.close());
    const realSetTimeout = dom.window.setTimeout;
    const realClearTimeout = dom.window.clearTimeout;
    dom.window.setTimeout = (fn, ms) => realSetTimeout(fn, ms >= 1000 ? 15 : ms);
    dom.window.clearTimeout = (id) => realClearTimeout(id);

    const makeAbortErr = () =>
      new dom.window.DOMException("The operation was aborted.", "AbortError");
    let fetchCalls = 0;
    dom.window.fetch = (_url, opts) => {
      fetchCalls++;
      return new Promise((_resolve, reject) => {
        opts?.signal?.addEventListener("abort", () => reject(makeAbortErr()));
      });
    };
    await assert.rejects(
      () => dom.window.App.api.call({ action: "getForm", slug: form.slug }),
      (e) => e.code === "timeout" && /took too long/i.test(e.message),
    );
    assert.equal(fetchCalls, 1, "timed-out read never retries");

    // Hung boot prefetch also times out cleanly without falling back or retrying.
    let bootAborted = 0;
    dom.window.__FP_BOOT__ = [
      {
        action: "getForm",
        slug: form.slug,
        at: Date.now(),
        abort: () => bootAborted++,
        promise: new Promise(() => {}),
      },
    ];
    await assert.rejects(
      () => dom.window.App.api.call({ action: "getForm", slug: form.slug }),
      (e) => e.code === "timeout" && /took too long/i.test(e.message),
    );
    assert.equal(fetchCalls, 1, "hung boot prefetch did not trigger extra fetch");
    assert.equal(bootAborted, 1, "hung boot prefetch was aborted on timeout");

    // Boot entry that self-aborts with DOMException (code === 20) still maps to 'timeout'.
    dom.window.__FP_BOOT__ = [
      {
        action: "getForm",
        slug: form.slug,
        at: Date.now(),
        timedOut: true,
        abort: () => {},
        promise: Promise.reject(makeAbortErr()),
      },
    ];
    await assert.rejects(
      () => dom.window.App.api.call({ action: "getForm", slug: form.slug }),
      (e) => e.code === "timeout" && /took too long/i.test(e.message),
    );
    assert.equal(fetchCalls, 1, "self-timed-out boot entry never retries");
  },
);

test("API: background SWR auth error clears caches and triggers admin logout", async (t) => {
  const { w } = bootReservation();
  const dom = await openPage("admin.html", w);
  t.after(() => dom.window.close());
  const { api, readCache, admin } = dom.window.App;
  api.setPin("4321");
  await admin.start();
  await settle(8);
  assert.equal(api.getPin(), "4321");

  // Advance Date.now into the stale SWR window (between 15s and 60s).
  const baseNow = dom.window.Date.now();
  const realNow = dom.window.Date.now;
  dom.window.Date.now = () => baseNow + readCache.FRESH_TTL_MS + 1000;
  t.after(() => {
    dom.window.Date.now = realNow;
  });

  dom.window.fetch = async () => ({
    json: async () => ({ ok: false, error: { code: "bad_pin", message: "Wrong PIN." } }),
  });
  const stale = await admin.call("admin.forms.list");
  assert.equal(stale.forms.length, 1, "stale hit returns immediately");
  await settle(6);
  assert.equal(api.getPin(), "", "background SWR bad_pin signs admin out");
  assert.ok(dom.window.document.querySelector("#pin"), "login view is rendered");
});

test(
  "Read cache: hardens READ_ACTIONS, cancels stale onFresh, forces past inflight, " +
    "and validates corrupt public form storage",
  async (t) => {
    const { w, form } = bootReservation();
    const dom = await openPage("index.html", w, { query: `?f=${form.slug}` });
    t.after(() => dom.window.close());
    const rc = dom.window.App.readCache;
    assert.equal(rc.isRead("toString"), false, "Object.prototype keys are not cacheable reads");
    assert.equal(rc.isRead("constructor"), false);

    // clear() cancels onFresh from an in-flight background SWR refresh.
    let releaseBg;
    let freshCalled = 0;
    const realNow = dom.window.Date.now;
    let clock = realNow();
    dom.window.Date.now = () => clock;
    t.after(() => {
      dom.window.Date.now = realNow;
    });
    await rc.read({ action: "getForm", slug: "a" }, async () => ({ ok: true, v: 1 }));
    clock += rc.FRESH_TTL_MS + 1000;
    await rc.read(
      { action: "getForm", slug: "a" },
      () =>
        new Promise((r) => {
          releaseBg = () => r({ ok: true, v: 2 });
        }),
      { onFresh: () => freshCalled++ },
    );
    rc.clear();
    releaseBg();
    await settle(4);
    assert.equal(freshCalled, 0, "clear() suppresses stale onFresh callbacks");

    // force:true bypasses an already in-flight request for the same key.
    let releaseFirst;
    let calls = 0;
    const p1 = rc.read({ action: "getForm", slug: "b" }, () => {
      calls++;
      return new Promise((r) => {
        releaseFirst = () => r({ ok: true, v: "old" });
      });
    });
    const p2 = rc.read(
      { action: "getForm", slug: "b" },
      async () => {
        calls++;
        return { ok: true, v: "fresh" };
      },
      { force: true },
    );
    assert.equal((await p2).v, "fresh");
    assert.equal(calls, 2, "force:true starts a new network call instead of joining inflight");
    releaseFirst();
    await p1;
    const after = await rc.read({ action: "getForm", slug: "b" }, async () => ({ ok: true, v: 3 }));
    assert.equal(after.v, "fresh", "older superseded inflight never overwrites forced entry");

    // Corrupt JSON, future timestamp, tampered taken, and read-only setItem handling.
    const prefix = `fp_form_swr:${dom.window.APP_CONFIG.VERSION || "dev"}:`;
    dom.window.localStorage.setItem(prefix + "bad-json", "{broken");
    assert.equal(rc.readPublicForm("bad-json"), null);
    assert.equal(
      dom.window.localStorage.getItem(prefix + "bad-json"),
      null,
      "corrupt entry removed",
    );

    dom.window.localStorage.setItem(
      prefix + "future",
      JSON.stringify({ at: clock + 5000, data: { ok: true, form, state: "open" } }),
    );
    assert.equal(rc.readPublicForm("future"), null, "future timestamp rejected and removed");
    assert.equal(dom.window.localStorage.getItem(prefix + "future"), null);

    dom.window.localStorage.setItem(
      prefix + "tampered",
      JSON.stringify({
        at: clock,
        used: clock,
        data: { ok: true, form, state: "open", taken: { "sun|12:30 - 12:50": 99 } },
      }),
    );
    const origSet = dom.window.Storage.prototype.setItem;
    dom.window.Storage.prototype.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    t.after(() => {
      dom.window.Storage.prototype.setItem = origSet;
    });
    const clean = rc.readPublicForm("tampered");
    assert.ok(clean, "readPublicForm still succeeds when updating used timestamp throws");
    assert.equal(clean.taken, undefined, "tampered taken property is stripped");
    rc.removePublicForm("tampered");
    assert.equal(dom.window.localStorage.getItem(prefix + "tampered"), null);
  },
);

test(
  "Read cache: seeding, isFresh, 5-minute SWR window, " + "and scoped write invalidation",
  async (t) => {
    const { w, form } = bootReservation();
    const other = w.admin({
      action: "admin.forms.create",
      type: "team_registration",
      title: "Other Teams",
      term: "Fall 2027",
    }).form;
    const dom = await openPage("admin.html", w);
    t.after(() => dom.window.close());
    const { api, readCache: rc } = dom.window.App;
    api.setPin("4321");

    let clock = dom.window.Date.now();
    const realNow = dom.window.Date.now;
    dom.window.Date.now = () => clock;
    t.after(() => {
      dom.window.Date.now = realNow;
    });

    const calls = [];
    let releaseSubBg;
    dom.window.fetch = async (_url, opts) => {
      const body = JSON.parse(opts.body);
      calls.push(body.action + ":" + (body.slug || body.id || ""));
      if (body.action === "admin.submissions" && body.slug === form.slug && releaseSubBg === null) {
        return {
          json: () =>
            new Promise((r) => {
              releaseSubBg = () => r(w.api(body));
            }),
        };
      }
      return { json: async () => w.api(body) };
    };

    const adm = { pin: "4321", device: "" };
    const listPayload = { action: "admin.forms.list", admin: adm };
    assert.equal(rc.isFresh(listPayload), false);
    rc.seed(listPayload, { ok: true, forms: [form, other] });
    assert.equal(rc.isFresh(listPayload), true);
    const seeded = await api.admin("admin.forms.list");
    assert.equal(seeded.forms.length, 2);
    assert.equal(calls.length, 0, "seeded admin.forms.list serves without network");

    // Warm submissions for both forms and clients list.
    await api.admin("admin.submissions", { slug: form.slug });
    await api.admin("admin.submissions", { slug: other.slug });
    await api.admin("admin.clients.list");
    assert.equal(calls.length, 3);

    // Editing a client invalidates only admin.clients.list, keeping forms & submissions warm.
    calls.length = 0;
    await api.admin("admin.clients.create", { name: "Prof", forms: [form.slug], withKey: false });
    await api.admin("admin.forms.list");
    await api.admin("admin.submissions", { slug: form.slug });
    await api.admin("admin.clients.list");
    assert.deepEqual(
      calls,
      ["admin.clients.create:", "admin.clients.list:"],
      "client write invalidates only admin.clients.list",
    );

    // Editing a submission on form A invalidates form A but keeps forms list and form B warm.
    // Also cancels any in-flight SWR onFresh for form A.
    clock += rc.FRESH_TTL_MS + 1000;
    let staleOnFresh = 0;
    releaseSubBg = null;
    await api.admin("admin.submissions", { slug: form.slug }, undefined, {
      onFresh: () => staleOnFresh++,
    });
    await settle(2);
    assert.equal(typeof releaseSubBg, "function", "stale hit triggered background SWR");

    calls.length = 0;
    await assert.rejects(
      () =>
        api.admin("admin.submission.update", {
          slug: form.slug,
          submissionId: "missing",
          patch: { status: "done" },
        }),
      (e) => e.code === "submission_not_found",
    );
    releaseSubBg();
    await settle(4);
    assert.equal(staleOnFresh, 0, "scoped write invalidation suppressed stale onFresh");

    // 4 minutes later (< 5m STALE_TTL_MS), form B and forms list still hit SWR immediately.
    clock += 200000;
    calls.length = 0;
    const staleOther = await api.admin("admin.submissions", { slug: other.slug });
    assert.equal(staleOther.ok, true, "entry within 5-minute stale window serves immediately");
    await settle(4);
    assert.deepEqual(
      calls,
      ["admin.submissions:" + other.slug],
      "stale hit revalidates in background",
    );

    // Non-mutating reads/exports keep warm caches intact; ID-addressed writes still invalidate.
    calls.length = 0;
    rc.seed(listPayload, { ok: true, forms: [form, other] });
    const newerAt = rc.fetchedAt(listPayload);
    rc.seed(listPayload, { ok: true, forms: [form] }, newerAt - 5000);
    rc.seed(listPayload, { ok: true, forms: [form] }, Number.NaN);
    assert.equal(
      (await api.admin("admin.forms.list")).forms.length,
      2,
      "older or non-finite companion timestamp cannot overwrite newer cache entry",
    );
    rc.invalidateForWrite({ action: "admin.keys.list", slug: other.slug });
    rc.invalidateForWrite({ action: "admin.submission.key", slug: other.slug });
    rc.invalidateForWrite({ action: "admin.clients.showKey" });
    rc.invalidateForWrite({ action: "admin.print.teamList", slug: other.slug });
    rc.invalidateForWrite({ action: "admin.download.team", slug: other.slug });
    rc.invalidateForWrite({ action: "admin.views.rebuild", slug: other.slug });
    assert.equal(
      rc.isFresh({ action: "admin.submissions", slug: other.slug, admin: adm }),
      true,
      "non-mutating actions keep form cache warm",
    );
    rc.invalidateForWrite({ action: "admin.submission.delete", id: other.id });
    assert.equal(
      rc.isFresh({ action: "admin.submissions", slug: other.slug, admin: adm }),
      false,
      "ID-addressed form write invalidates slug-keyed cache entry",
    );

    // Backward clock jumps invalidate future-dated entries instead of treating them as fresh.
    clock -= 5000;
    assert.equal(rc.isFresh(listPayload), false, "negative age is never treated as fresh");
  },
);

test("Hover prefetch: single-flight cap, auth pause, touch and detached guards", async (t) => {
  const { w } = bootReservation();
  const dom = await openPage("admin.html", w);
  t.after(() => dom.window.close());
  const { api, admin } = dom.window.App;
  api.setPin("4321");

  const pending = [];
  const calls = [];
  dom.window.fetch = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push(body.action);
    return new Promise((resolve) => {
      pending.push(() => resolve({ json: async () => w.api(body) }));
    });
  };

  // Single-flight cap: second prefetch while first is in flight is skipped.
  admin.prefetch("admin.clients.list");
  admin.prefetch("admin.lists.get");
  await settle(2);
  assert.deepEqual(calls, ["admin.clients.list"], "at most one hover prefetch in flight");
  pending.shift()();
  await settle(4);

  // bindPrefetch ignores touch pointers and detached elements, and honors A.unsaved.
  calls.length = 0;
  const link = dom.window.document.createElement("a");
  dom.window.document.body.appendChild(link);
  admin.bindPrefetch(link, "admin.lists.get");
  const touchEv = new dom.window.Event("pointerenter");
  Object.defineProperty(touchEv, "pointerType", { value: "touch" });
  link.dispatchEvent(touchEv);
  await new Promise((r) => setTimeout(r, 150));
  assert.deepEqual(calls, [], "touch pointerenter never triggers hover prefetch");

  const mouseEv = new dom.window.Event("pointerenter");
  Object.defineProperty(mouseEv, "pointerType", { value: "mouse" });
  link.dispatchEvent(mouseEv);
  link.remove();
  await new Promise((r) => setTimeout(r, 150));
  assert.deepEqual(calls, [], "detached link never triggers hover prefetch");

  // Stale SWR entries stay strictly single-flight and keep cached data available on click.
  let clock = dom.window.Date.now();
  const realNow = dom.window.Date.now;
  dom.window.Date.now = () => clock;
  t.after(() => {
    dom.window.Date.now = realNow;
  });
  const rc = dom.window.App.readCache;
  admin.seed("admin.forms.list", null, { ok: true, forms: [] });
  admin.seed("admin.clients.list", null, { ok: true, clients: [], forms: [] });
  admin.seed("admin.lists.get", null, { ok: true, lists: {}, info: {}, forms: [] });
  clock += rc.FRESH_TTL_MS + 1000;
  calls.length = 0;
  pending.length = 0;
  admin.prefetch("admin.forms.list");
  admin.prefetch("admin.clients.list");
  admin.prefetch("admin.lists.get");
  await settle(2);
  assert.deepEqual(
    calls,
    ["admin.forms.list"],
    "stale-window hover prefetches stay single-flight while network POST is pending",
  );
  pending.shift()();
  await settle(4);

  // Rotated PIN on stale entries sends at most one bad_pin, logs out, and pauses further hovers.
  w.call("setAdminPin", "9999");
  clock += rc.FRESH_TTL_MS + 1000;
  calls.length = 0;
  pending.length = 0;
  admin.prefetch("admin.forms.list");
  admin.prefetch("admin.clients.list");
  admin.prefetch("admin.lists.get");
  await settle(2);
  assert.deepEqual(
    calls,
    ["admin.forms.list"],
    "stale hover sweep after PIN rotation sends at most one request before settling",
  );
  pending.shift()();
  await settle(6);
  assert.equal(api.getPin(), "", "bad_pin signs tab out immediately");
  admin.prefetch("admin.clients.list");
  await settle(2);
  assert.equal(calls.length, 1, "subsequent hover prefetches stay suppressed");
});

test(
  "Read cache: parent registration writes invalidate cached child " +
    "keyBooking reservation entries",
  async (t) => {
    const { w, form: unrelated } = bootReservation();
    const parent = w.admin({
      action: "admin.forms.create",
      type: "team_registration",
      title: "Parent Teams",
      term: "Fall 2027",
    }).form;
    const child = w.admin({
      action: "admin.forms.create",
      type: "reservation",
      title: "Child Booking",
      term: "Fall 2027",
    }).form;
    w.admin({
      action: "admin.forms.update",
      id: child.id,
      patch: { status: "open", keyBooking: { enabled: true, source: parent.id } },
    });
    const dom = await openPage("admin.html", w);
    t.after(() => dom.window.close());
    const { api, readCache: rc } = dom.window.App;
    api.setPin("4321");
    const adm = { pin: "4321", device: "" };

    for (const action of [
      "admin.submission.update",
      "admin.submission.delete",
      "admin.transfer.decide",
    ]) {
      await api.admin("admin.submissions", { slug: parent.slug });
      await api.admin("admin.submissions", { slug: child.slug });
      await api.admin("admin.submissions", { slug: unrelated.slug });
      assert.equal(rc.isFresh({ action: "admin.submissions", slug: child.slug, admin: adm }), true);
      assert.equal(
        rc.isFresh({ action: "admin.submissions", slug: unrelated.slug, admin: adm }),
        true,
      );

      rc.invalidateForWrite({ action, slug: parent.slug });
      assert.equal(
        rc.isFresh({ action: "admin.submissions", slug: parent.slug, admin: adm }),
        false,
        `${action} invalidates parent cache`,
      );
      assert.equal(
        rc.isFresh({ action: "admin.submissions", slug: child.slug, admin: adm }),
        false,
        `${action} invalidates linked child keyBooking cache`,
      );
      assert.equal(
        rc.isFresh({ action: "admin.submissions", slug: unrelated.slug, admin: adm }),
        true,
        `${action} keeps unrelated reservation cache warm`,
      );
    }
  },
);

test("Read cache: admin and viewer mark/review/progress writes scope to edited form", async (t) => {
  const { w, form: formA } = bootReservation();
  const formB = w.admin({
    action: "admin.forms.create",
    type: "reservation",
    title: "Booking Form 2",
    term: "Fall 2027",
  }).form;
  w.admin({ action: "admin.forms.update", id: formB.id, patch: { status: "open" } });

  // Admin: admin.marks.save invalidates only formA submissions & form metadata.
  const admDom = await openPage("admin.html", w);
  t.after(() => admDom.window.close());
  const { api: admApi, readCache: admRc } = admDom.window.App;
  admApi.setPin("4321");
  const adm = { pin: "4321", device: "" };
  await admApi.admin("admin.forms.list");
  await admApi.admin("admin.submissions", { slug: formA.slug });
  await admApi.admin("admin.submissions", { slug: formB.slug });
  admRc.invalidateForWrite({ action: "admin.marks.save", slug: formA.slug });
  assert.equal(admRc.isFresh({ action: "admin.submissions", slug: formA.slug, admin: adm }), false);
  assert.equal(admRc.isFresh({ action: "admin.submissions", slug: formB.slug, admin: adm }), true);
  assert.equal(admRc.isFresh({ action: "admin.forms.list", admin: adm }), true);

  // Viewer: viewer.marks.save, viewer.review, and viewer.progress.mark scope to edited form.
  const client = w.admin({
    action: "admin.clients.create",
    name: "Instructor 1",
    forms: ["*"],
    withKey: false,
    canReview: true,
  });
  const vDom = await openPage("viewer.html", w, { query: `?t=${client.token}&f=${formA.slug}` });
  t.after(() => vDom.window.close());
  const rc = vDom.window.App.readCache;
  const base = { token: client.token };
  for (const writeAct of ["viewer.marks.save", "viewer.review", "viewer.progress.mark"]) {
    rc.seed({ action: "viewer.me", ...base }, { ok: true, forms: [] });
    rc.seed({ action: "viewer.data", slug: formA.slug, mode: "all", ...base }, { ok: true });
    rc.seed({ action: "viewer.data", slug: formB.slug, mode: "all", ...base }, { ok: true });
    rc.seed(
      { action: "viewer.open", slug: formA.slug, mode: "all", ...base },
      { ok: true, slug: formA.slug },
    );
    rc.seed(
      { action: "viewer.open", slug: formB.slug, mode: "all", ...base },
      { ok: true, slug: formB.slug },
    );
    rc.invalidateForWrite({ action: writeAct, slug: formA.slug });
    assert.equal(
      rc.isFresh({ action: "viewer.data", slug: formA.slug, mode: "all", ...base }),
      false,
      `${writeAct} invalidates edited form viewer.data`,
    );
    assert.equal(
      rc.isFresh({ action: "viewer.open", slug: formA.slug, mode: "all", ...base }),
      false,
      `${writeAct} invalidates matching viewer.open`,
    );
    assert.equal(
      rc.isFresh({ action: "viewer.data", slug: formB.slug, mode: "all", ...base }),
      true,
      `${writeAct} preserves other form viewer.data`,
    );
    assert.equal(
      rc.isFresh({ action: "viewer.open", slug: formB.slug, mode: "all", ...base }),
      true,
      `${writeAct} preserves other form viewer.open`,
    );
    assert.equal(
      rc.isFresh({ action: "viewer.me", ...base }),
      true,
      `${writeAct} preserves viewer.me`,
    );
  }
});
