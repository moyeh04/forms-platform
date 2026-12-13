const test = require("node:test");
const assert = require("node:assert/strict");
const { settle } = require("../../../harness/dom.js");
const { boot, open, AR_NAME, fillAbout, fillStudy } = require("../../../harness/form-page.js");

test(
  "Reservation: optional teammates with size note, disabled full slots, " +
    "overnight rollover, and ticket clock",
  async () => {
    const w = boot("reservation", {
      slots: {
        format: "24h",
        dayCutoff: 2,
        pattern: { start: "22:00", end: "01:00", length: 30, gap: 0 },
        days: [
          {
            label: "Sunday 14 Nov",
            date: "2027-11-14",
            hours: { start: "22:00", end: "01:00", length: 30, gap: 0 },
            times: ["23:30 - 00:00", "00:00 - 00:30", "00:30 - 01:00"],
            overnightTimes: ["00:00 - 00:30", "00:30 - 01:00"],
          },
        ],
        capacity: 1,
      },
    });
    const f = w.admin({ action: "admin.forms.get", id: w.form.id }).form;
    Object.assign(
      f.fields.find((x) => x.role === "members"),
      {
        enabled: true,
        required: false,
        min: 0,
        max: 2,
        notice: {
          sizes: [1, 7],
          text: { en: "Other students may join you, up to {max}.", ar: "" },
        },
      },
    );
    w.admin({
      action: "admin.forms.update",
      id: w.form.id,
      patch: {
        fields: f.fields,
        steps: f.steps.map((step) =>
          step.id === "project" ? { ...step, fields: step.fields.concat(["members"]) } : step,
        ),
      },
    });
    assert.deepEqual(
      w.api({ action: "getForm", slug: w.form.slug }).form.fields.find((x) => x.role === "members")
        .notice.sizes,
      [1],
    );
    // Pre-book first slot so taken-slot disabling is exercised.
    w.api({
      action: "submit",
      slug: w.form.slug,
      data: {
        email: "a@b.com",
        leader_name: AR_NAME,
        leader_code: "4230001",
        phone: "01012345678",
        major: "حاسبات",
        level: "صفر / الأولى",
        section: "4C-TH1",
        curriculum: "2020",
        title: "Taken",
        slot: { day: "sunday-14-nov", time: "23:30 - 00:00" },
        members: [],
      },
    });

    const p = await open(w);
    await fillAbout(p, "4230777");
    p.submitForm();
    await settle();
    await fillStudy(p);
    p.submitForm();
    await settle();
    p.type('[name="title"]', "Midnight Demo");
    assert.equal(p.$(".members-wrap .size-notice"), null);
    p.click('[name="add-member"]');
    await settle();
    assert.equal(
      p.$(".members-wrap .size-notice").textContent,
      "Other students may join you, up to 2.",
    );
    p.type('[name="members.0.name"]', "سارة خالد حسن علي");
    p.type('[name="members.0.phone"]', "01112345678");
    p.type('[name="members.0.code"]', "4230002");
    p.pick("members.0.level", "صفر / الأولى");
    p.pick("members.0.curriculum", "2020");
    p.pick("members.0.section", "4C-TH1");
    p.submitForm();
    await settle();

    assert.equal(p.$(".step-title").textContent, "Time slot");
    assert.ok(p.$(".slot-days .cal-date.is-day").textContent.includes("2 left"));
    p.click(p.$('[name="day-sunday-14-nov"]'));
    await settle();
    const chips = p.$$(".slot-chip.time");
    assert.equal(chips.length, 3);
    assert.equal(chips[0].disabled, true);
    assert.ok(chips[0].classList.contains("is-full"));
    assert.ok(
      chips[2].textContent.includes("12:30 AM - 1:00 AM") &&
        chips[2].textContent.includes("next day"),
    );
    p.click(chips[2]);
    await settle();
    p.submitForm();
    await settle();
    assert.ok(
      p.text().includes("سارة خالد حسن علي") &&
        p.text().includes("12:30 AM - 1:00 AM") &&
        p.text().includes("next day"),
    );
    p.submitForm();
    await settle(12);

    const ticket = p.$("#ticket");
    assert.ok(ticket.textContent.includes("سارة خالد حسن علي"));
    assert.equal(p.$$(".key-digit").length, 5);
    const when = p.$('#ticket [name="when"]');
    assert.ok(when.textContent.includes("12:30 AM - 1:00 AM") && when.textContent.includes("15"));
    assert.deepEqual([...p.win.App.ticket.handAngles("12:55 - 1:15")], [27.5, 330]);
    assert.deepEqual([...p.win.App.ticket.slotArc("12:55 - 1:15")], [330, 450]);
    assert.deepEqual([...p.win.App.ticket.slotArc("10:00 - 11:30")], [300, 345]);
    const saved = w.admin({ action: "admin.submissions", slug: w.form.slug }).submissions[1];
    assert.equal(saved.data.members[0].code, "4230002");
  },
);

test(
  "Reservation SWR: disables Next/Submit while slotsLoading, clears stale full draft slot, " +
    "and does not clobber keyEntry",
  async (t) => {
    const w = boot("reservation", {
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
    });
    const { openPage, helpers } = require("../../../harness/dom.js");
    const dom = await openPage("index.html", w, { query: `?f=${w.form.slug}` });
    t.after(() => dom.window.close());
    const p = helpers(dom.window);
    const livePayload = w.api({ action: "getForm", slug: w.form.slug });
    dom.window.App.readCache.writePublicForm(w.form.slug, livePayload);

    // Pre-populate a draft on the review step pointing at a slot that is now full live.
    const draftData = {
      email: "student1@example.com",
      leader_name: AR_NAME,
      leader_code: "4230001",
      phone: "01012345678",
      major: "حاسبات",
      level: "صفر / الأولى",
      section: "4C-TH1",
      curriculum: "2020",
      title: "Project 1",
      slot: { day: "sun", time: "12:30 - 12:50" },
    };
    dom.window.sessionStorage.setItem(
      `fp_draft_${w.form.slug}`,
      JSON.stringify({ data: draftData, step: 99 }),
    );

    let releaseLive;
    const gate = new Promise((r) => {
      releaseLive = r;
    });
    let submitCalls = 0;
    dom.window.fetch = async (_url, opts) => {
      const body = JSON.parse(opts.body);
      if (body.action === "submit") submitCalls++;
      if (body.action === "getForm") {
        await gate;
        return { json: async () => ({ ...livePayload, taken: { "sun|12:30 - 12:50": 1 } }) };
      }
      return { json: async () => w.api(body) };
    };

    const initDone = dom.window.App.form.init();
    const S = dom.window.App.form._state;
    const P = dom.window.App.formPage;
    assert.equal(S.slotsLoading, true);
    assert.equal(S.steps[S.stepIndex].review, true, "draft restored onto review step");
    assert.equal(p.$('button[type="submit"]').disabled, true, "submit disabled while slotsLoading");
    await P.submit();
    P.next();
    assert.equal(submitCalls, 0, "P.submit and P.next refuse submission while slotsLoading");

    // Jump to slot step: forwardButton disabled and P.next blocked there too.
    const slotStep = S.steps.findIndex((st) => st.fields.some((fd) => fd.type === "slot"));
    P.go(slotStep);
    assert.equal(p.$('button[type="submit"]').disabled, true, "Next disabled on slot step");
    P.next();
    assert.equal(S.stepIndex, slotStep, "P.next stays on slot step while slotsLoading");

    // Once live taken arrives, full draft slot is cleared and forwardButton re-enables.
    releaseLive();
    await initDone;
    await settle();
    assert.equal(S.slotsLoading, false);
    assert.deepEqual({ ...S.data.slot }, { day: "", time: "" }, "full draft slot cleared");
    assert.equal(p.$('button[type="submit"]').disabled, false, "forwardButton re-enabled");

    // Switching to keyEntry while live getForm is pending must not be clobbered.
    let releaseSecond;
    const gate2 = new Promise((r) => {
      releaseSecond = r;
    });
    dom.window.fetch = async () => {
      await gate2;
      return { json: async () => ({ ...livePayload, state: "closed" }) };
    };
    const secondInit = dom.window.App.form.init();
    S.view = "keyEntry";
    releaseSecond();
    await secondInit;
    assert.equal(S.view, "keyEntry", "applyLiveForm does not clobber keyEntry view");
    assert.equal(S.slotsLoading, false);
  },
);

test(
  "Form SWR: clamps shrinking step count, evicts corrupt cache, " + "and evicts form_not_found",
  async (t) => {
    const w = boot("team_registration");
    const { openPage, helpers } = require("../../../harness/dom.js");
    const dom = await openPage("index.html", w, { query: `?f=${w.form.slug}` });
    t.after(() => dom.window.close());
    const p = helpers(dom.window);
    const livePayload = w.api({ action: "getForm", slug: w.form.slug });
    const rc = dom.window.App.readCache;

    // Live form shrinking to fewer steps clamps S.stepIndex instead of crashing.
    rc.writePublicForm(w.form.slug, livePayload);
    dom.window.sessionStorage.setItem(
      `fp_draft_${w.form.slug}`,
      JSON.stringify({ data: {}, step: 4 }),
    );
    const fewerSteps = {
      ...livePayload,
      form: {
        ...livePayload.form,
        steps: [{ id: "only", title: { en: "All", ar: "الكل" }, fields: ["email"] }],
      },
    };
    dom.window.fetch = async () => ({ json: async () => fewerSteps });
    await dom.window.App.form.init();
    await settle();
    const S = dom.window.App.form._state;
    assert.equal(S.view, "form");
    assert.ok(S.stepIndex < S.steps.length, "stepIndex clamped to live step count");

    // form_not_found evicts cached public form and shows error instead of keeping stale cache.
    rc.writePublicForm(w.form.slug, livePayload);
    dom.window.fetch = async () => ({
      json: async () => ({ ok: false, error: { code: "form_not_found", message: "Missing" } }),
    });
    await dom.window.App.form.init();
    await settle();
    assert.equal(S.view, "error", "form_not_found displays error view");
    assert.equal(rc.readPublicForm(w.form.slug), null, "form_not_found evicts localStorage entry");

    // Transient network error keeps cached non-reservation form usable.
    rc.writePublicForm(w.form.slug, livePayload);
    dom.window.fetch = async () => {
      throw new Error("offline");
    };
    await dom.window.App.form.init();
    await settle();
    assert.equal(S.view, "form", "network error keeps cached non-reservation form");

    // Corrupt cached form that throws during render is evicted and falls back cleanly to live.
    const prefix = `fp_form_swr:${dom.window.APP_CONFIG.VERSION || "dev"}:`;
    dom.window.localStorage.setItem(
      prefix + w.form.slug,
      JSON.stringify({
        at: Date.now(),
        used: Date.now(),
        data: {
          ok: true,
          state: "open",
          form: { slug: w.form.slug, title: "Broken", fields: [null], steps: [] },
        },
      }),
    );
    dom.window.fetch = async () => ({ json: async () => livePayload });
    await dom.window.App.form.init();
    await settle();
    assert.equal(S.view, "form", "corrupt cached render recovered via live fetch");
    assert.equal(p.$("h1").textContent, livePayload.form.title);
  },
);
