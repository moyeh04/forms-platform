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
  "Read cache: deduplicates inflight, clones fresh hits, clears on " +
    "writes/logout, and retries reads only",
  async (t) => {
    const { w, form } = bootReservation();
    const dom = await openPage("admin.html", w);
    t.after(() => dom.window.close());
    const { api } = dom.window.App;
    api.setPin("4321");

    let getCalls = 0;
    let listCalls = 0;
    let updateCalls = 0;
    let failFirstList = true;
    dom.window.fetch = async (_url, opts) => {
      const body = JSON.parse(opts.body);
      if (body.action === "getForm") {
        getCalls++;
        await new Promise((r) => setTimeout(r, 15));
      }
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

    // Concurrent reads dedup into one fetch and return cloned snapshots.
    const [a, b] = await Promise.all([
      api.call({ action: "getForm", slug: form.slug }),
      api.call({ action: "getForm", slug: form.slug }),
    ]);
    assert.equal(getCalls, 1);
    a.form.title = "Mutated by caller";
    const c = await api.call({ action: "getForm", slug: form.slug });
    assert.deepEqual([getCalls, b.form.slug, c.form.title], [1, form.slug, "Defense slots"]);

    // Transient network error retries once on reads, never on writes;
    // writes and logout clear cache.
    const res = await api.admin("admin.forms.list");
    assert.deepEqual([res.forms.length, listCalls], [1, 2]);
    await api.admin("admin.forms.list");
    assert.equal(listCalls, 2);
    await assert.rejects(
      () => api.admin("admin.forms.update", { id: form.id, patch: { title: "X" } }),
      (e) => e.code === "network",
    );
    assert.equal(updateCalls, 1);
    await api.admin("admin.forms.list");
    assert.equal(listCalls, 3);
    api.setPin("");
    assert.equal(dom.window.localStorage.length, 0);
    api.setPin("4321");
    await api.admin("admin.forms.list");
    assert.equal(listCalls, 4);
  },
);

test(
  "Read cache: public getForm SWR paints locked slots until live taken " +
    "arrives and enforces versioned 5-entry LRU",
  async (t) => {
    const { w, form } = bootReservation();
    const dom = await openPage("index.html", w, { query: `?f=${form.slug}` });
    t.after(() => dom.window.close());
    const p = helpers(dom.window);
    const rc = dom.window.App.readCache;

    // Versioned keys prune old deploy versions, cap at 5 LRU entries, and strip live taken counts.
    dom.window.APP_CONFIG.VERSION = "v-new";
    dom.window.localStorage.setItem(
      "fp_form_swr:v-old:legacy",
      JSON.stringify({ at: Date.now(), used: Date.now(), data: { ok: true, form, state: "open" } }),
    );
    for (let i = 1; i <= 6; i++) {
      rc.writePublicForm(`slug-${i}`, {
        ok: true,
        form: { ...form, slug: `slug-${i}` },
        state: "open",
        taken: { "sun|12:30 - 12:50": 1 },
      });
    }
    assert.equal(dom.window.localStorage.getItem("fp_form_swr:v-old:legacy"), null);
    const swrKeys = [];
    for (let i = 0; i < dom.window.localStorage.length; i++) {
      const k = dom.window.localStorage.key(i);
      if (k.startsWith("fp_form_swr:")) swrKeys.push(k);
    }
    assert.equal(swrKeys.length, 5);
    assert.equal(rc.readPublicForm("slug-6").taken, undefined);

    // Instant SWR render keeps reservation slots disabled until live taken arrives.
    const livePayload = w.api({ action: "getForm", slug: form.slug });
    rc.writePublicForm(form.slug, livePayload);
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
    const S = dom.window.App.form._state;
    assert.deepEqual([S.view, S.slotsLoading], ["form", true]);
    const slotStep = S.steps.findIndex((st) => st.fields.some((fd) => fd.role === "slot"));
    dom.window.App.formPage.go(slotStep);
    assert.equal(p.$('[name="day-sun"]').disabled, true);
    assert.equal(p.$(".slot").getAttribute("aria-busy"), "true");

    release();
    await initPromise;
    await settle();
    assert.equal(S.slotsLoading, false);
    assert.equal(p.$('[name="day-sun"]').disabled, false);
    p.click('[name="day-sun"]');
    const chips = p.$$(".slot-chip.time");
    assert.deepEqual([chips[0].disabled, chips[1].disabled], [true, false]);
  },
);

test(
  "API: consumes one-shot __FP_BOOT__ with TTL/device/force guards and times " +
    "out without retrying",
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

    // One-shot consumption, expired abort, wrong-device ignore, force vs useBoot, and clear on
    // write/logout.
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
    assert.deepEqual([fetchCalls, expiredAborted, dom.window.__FP_BOOT__.length], [1, 1, 1]);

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
    assert.deepEqual([fetchCalls, dom.window.__FP_BOOT__.length], [2, 1]);
    await api.admin("admin.forms.list", null, undefined, { force: true, useBoot: true });
    assert.deepEqual([fetchCalls, dom.window.__FP_BOOT__.length], [2, 0]);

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
    assert.deepEqual([dom.window.__FP_BOOT__.length, clearedAborts], [0, 1]);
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
    assert.equal(dom.window.__FP_BOOT__.length, 0);

    // Timeout rejects with code 'timeout' without retrying on fetch, hung boot, and
    // self-timed-out boot.
    const realSetTimeout = dom.window.setTimeout;
    const realClearTimeout = dom.window.clearTimeout;
    dom.window.setTimeout = (fn, ms) => realSetTimeout(fn, ms >= 1000 ? 15 : ms);
    dom.window.clearTimeout = (id) => realClearTimeout(id);
    const makeAbortErr = () =>
      new dom.window.DOMException("The operation was aborted.", "AbortError");
    fetchCalls = 0;
    dom.window.fetch = (_url, opts) => {
      fetchCalls++;
      return new Promise((_resolve, reject) => {
        opts?.signal?.addEventListener("abort", () => reject(makeAbortErr()));
      });
    };
    await assert.rejects(
      () => api.call({ action: "getForm", slug: form.slug }),
      (e) => e.code === "timeout" && /took too long/i.test(e.message),
    );
    assert.equal(fetchCalls, 1);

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
      () => api.call({ action: "getForm", slug: form.slug }),
      (e) => e.code === "timeout",
    );
    assert.deepEqual([fetchCalls, bootAborted], [1, 1]);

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
      () => api.call({ action: "getForm", slug: form.slug }),
      (e) => e.code === "timeout",
    );
    assert.equal(fetchCalls, 1);
  },
);

test(
  "Read cache: signs out on SWR auth error, hardens READ_ACTIONS, cancels " +
    "stale onFresh, and cleans corrupt storage",
  async (t) => {
    const { w, form } = bootReservation();
    const dom = await openPage("admin.html", w);
    t.after(() => dom.window.close());
    const { api, readCache: rc, admin } = dom.window.App;
    assert.deepEqual([rc.isRead("toString"), rc.isRead("constructor")], [false, false]);

    // Background SWR bad_pin signs admin out immediately.
    api.setPin("4321");
    await admin.start();
    await settle(8);
    let clock = dom.window.Date.now();
    const realNow = dom.window.Date.now;
    dom.window.Date.now = () => clock;
    t.after(() => {
      dom.window.Date.now = realNow;
    });
    clock += rc.FRESH_TTL_MS + 1000;
    dom.window.fetch = async () => ({
      json: async () => ({ ok: false, error: { code: "bad_pin", message: "Wrong PIN." } }),
    });
    const stale = await admin.call("admin.forms.list");
    assert.equal(stale.forms.length, 1);
    await settle(6);
    assert.equal(api.getPin(), "");
    assert.ok(dom.window.document.querySelector("#pin"));

    // clear() suppresses stale onFresh; force:true bypasses inflight without losing newer value.
    let releaseBg;
    let freshCalled = 0;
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
    assert.equal(freshCalled, 0);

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
    assert.deepEqual([(await p2).v, calls], ["fresh", 2]);
    releaseFirst();
    await p1;
    assert.equal(
      (await rc.read({ action: "getForm", slug: "b" }, async () => ({ ok: true, v: 3 }))).v,
      "fresh",
    );

    // Corrupt JSON, future timestamps, tampered taken, and QuotaExceededError on touch.
    const idx = await openPage("index.html", w, { query: `?f=${form.slug}` });
    t.after(() => idx.window.close());
    const idxRc = idx.window.App.readCache;
    const realIdxNow = idx.window.Date.now;
    idx.window.Date.now = () => clock;
    t.after(() => {
      idx.window.Date.now = realIdxNow;
    });
    const prefix = `fp_form_swr:${idx.window.APP_CONFIG.VERSION || "dev"}:`;
    idx.window.localStorage.setItem(prefix + "bad-json", "{broken");
    assert.equal(idxRc.readPublicForm("bad-json"), null);
    assert.equal(idx.window.localStorage.getItem(prefix + "bad-json"), null);
    idx.window.localStorage.setItem(
      prefix + "future",
      JSON.stringify({ at: clock + 5000, data: { ok: true, form, state: "open" } }),
    );
    assert.equal(idxRc.readPublicForm("future"), null);
    idx.window.localStorage.setItem(
      prefix + "tampered",
      JSON.stringify({
        at: clock,
        used: clock,
        data: { ok: true, form, state: "open", taken: { "sun|12:30 - 12:50": 99 } },
      }),
    );
    const origSet = idx.window.Storage.prototype.setItem;
    idx.window.Storage.prototype.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    t.after(() => {
      idx.window.Storage.prototype.setItem = origSet;
    });
    const clean = idxRc.readPublicForm("tampered");
    assert.ok(clean && clean.taken === undefined);
    idxRc.removePublicForm("tampered");
    assert.equal(idx.window.localStorage.getItem(prefix + "tampered"), null);
  },
);

test(
  "Read cache & hover prefetch: seeding, 5m SWR, scoped invalidation, " +
    "single-flight cap, and PIN rotation",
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
    const { api, readCache: rc, admin } = dom.window.App;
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
    assert.equal((await api.admin("admin.forms.list")).forms.length, 2);
    assert.equal(calls.length, 0);

    await api.admin("admin.submissions", { slug: form.slug });
    await api.admin("admin.submissions", { slug: other.slug });
    await api.admin("admin.clients.list");

    // Client write invalidates only admin.clients.list.
    calls.length = 0;
    await api.admin("admin.clients.create", { name: "Prof", forms: [form.slug], withKey: false });
    await api.admin("admin.forms.list");
    await api.admin("admin.submissions", { slug: form.slug });
    await api.admin("admin.clients.list");
    assert.deepEqual(calls, ["admin.clients.create:", "admin.clients.list:"]);

    // Scoped submission write cancels stale onFresh for form A while form B stays within 5m SWR.
    clock += rc.FRESH_TTL_MS + 1000;
    let staleOnFresh = 0;
    releaseSubBg = null;
    await api.admin("admin.submissions", { slug: form.slug }, undefined, {
      onFresh: () => staleOnFresh++,
    });
    await settle(2);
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
    assert.equal(staleOnFresh, 0);

    clock += 200000;
    calls.length = 0;
    assert.equal((await api.admin("admin.submissions", { slug: other.slug })).ok, true);
    await settle(4);
    assert.deepEqual(calls, ["admin.submissions:" + other.slug]);

    // Non-mutating reads keep cache warm; ID-addressed writes invalidate; negative age is stale.
    rc.seed(listPayload, { ok: true, forms: [form, other] });
    const newerAt = rc.fetchedAt(listPayload);
    rc.seed(listPayload, { ok: true, forms: [form] }, newerAt - 5000);
    rc.seed(listPayload, { ok: true, forms: [form] }, Number.NaN);
    assert.equal((await api.admin("admin.forms.list")).forms.length, 2);
    for (const act of [
      "admin.keys.list",
      "admin.submission.key",
      "admin.clients.showKey",
      "admin.print.teamList",
      "admin.download.team",
      "admin.views.rebuild",
    ]) {
      rc.invalidateForWrite({ action: act, slug: other.slug });
    }
    assert.equal(rc.isFresh({ action: "admin.submissions", slug: other.slug, admin: adm }), true);
    rc.invalidateForWrite({ action: "admin.submission.delete", id: other.id });
    assert.equal(rc.isFresh({ action: "admin.submissions", slug: other.slug, admin: adm }), false);
    clock -= 5000;
    assert.equal(rc.isFresh(listPayload), false);

    // Hover prefetch: single-flight cap, touch/detached guards, and PIN rotation pause.
    const pending = [];
    const prefCalls = [];
    dom.window.fetch = async (_url, opts) => {
      const body = JSON.parse(opts.body);
      prefCalls.push(body.action);
      return new Promise((resolve) => {
        pending.push(() => resolve({ json: async () => w.api(body) }));
      });
    };
    admin.prefetch("admin.clients.list");
    admin.prefetch("admin.lists.get");
    await settle(2);
    assert.deepEqual(prefCalls, ["admin.clients.list"]);
    pending.shift()();
    await settle(4);

    prefCalls.length = 0;
    const link = dom.window.document.createElement("a");
    dom.window.document.body.appendChild(link);
    admin.bindPrefetch(link, "admin.lists.get");
    const touchEv = new dom.window.Event("pointerenter");
    Object.defineProperty(touchEv, "pointerType", { value: "touch" });
    link.dispatchEvent(touchEv);
    await new Promise((r) => setTimeout(r, 150));
    assert.deepEqual(prefCalls, []);
    const mouseEv = new dom.window.Event("pointerenter");
    Object.defineProperty(mouseEv, "pointerType", { value: "mouse" });
    link.dispatchEvent(mouseEv);
    link.remove();
    await new Promise((r) => setTimeout(r, 150));
    assert.deepEqual(prefCalls, []);

    w.call("setAdminPin", "9999");
    admin.seed("admin.forms.list", null, { ok: true, forms: [] });
    admin.seed("admin.clients.list", null, { ok: true, clients: [], forms: [] });
    clock += rc.FRESH_TTL_MS + 1000;
    prefCalls.length = 0;
    pending.length = 0;
    admin.prefetch("admin.forms.list");
    admin.prefetch("admin.clients.list");
    await settle(2);
    assert.deepEqual(prefCalls, ["admin.forms.list"]);
    pending.shift()();
    await settle(6);
    assert.equal(api.getPin(), "");
    admin.prefetch("admin.clients.list");
    await settle(2);
    assert.equal(prefCalls.length, 1);
  },
);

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
