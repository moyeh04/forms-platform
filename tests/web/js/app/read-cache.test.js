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
            times: ["12:30 - 12:50", "12:55 - 1:15"],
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
