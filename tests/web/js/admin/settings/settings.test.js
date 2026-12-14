const test = require("node:test");
const assert = require("node:assert/strict");
const { openPage, helpers, settle } = require("../../../../harness/dom.js");
const { boot, openAdmin, person, member, submit } = require("../../../../harness/admin-page.js");

test(
  "Team size: validates range, shows conflict count and notice preview, and " +
    "updates student choices",
  async () => {
    const w = boot();
    const f = w.make("team_registration", "Projects");
    submit(w, f, person({ title: "Alpha" }));
    submit(
      w,
      f,
      person({
        leader_code: "4230010",
        title: "Beta",
        members: [member("سارة خالد حسن علي", "4230011"), member("منى أشرف كمال فؤاد", "4230012")],
      }),
    );
    const p = await openAdmin(w, `#/f/${f.slug}/questions`);
    assert.deepEqual([p.$('[name="teamMin"]').value, p.$('[name="teamMax"]').value], ["1", "6"]);
    const note = () => p.$('[name="size-conflicts"]');
    assert.ok(note().hidden);

    // Impossible range is rejected cleanly before saving.
    p.type('[name="teamMin"]', "5");
    p.type('[name="teamMax"]', "3");
    p.click('[name="save"]');
    await settle(8);
    assert.ok(p.text().includes("Team size needs a minimum"));
    assert.deepEqual(w.admin({ action: "admin.forms.get", id: f.id }).form.rules.teamSize, {
      min: 1,
      max: 6,
    });

    // Valid range previews saved-team conflict count and validates/saves size note.
    p.type('[name="teamMin"]', "2");
    p.type('[name="teamMax"]', "4");
    assert.equal(note().hidden, false);
    assert.ok(note().textContent.includes("1 saved team"));
    p.click('[name="notice-size-3"]');
    assert.equal(p.$('[name="notice-size-3"]').getAttribute("aria-pressed"), "true");
    p.click('[name="save"]');
    await settle(8);
    assert.ok(p.text().includes("Write the note for team size"));
    p.type('[name="noticeEn"]', "Others join to reach {max}.");
    assert.ok(p.$(".notice-preview").textContent.includes("Others join to reach 4."));
    p.click('[name="save"]');
    await settle(12);
    assert.equal(p.$$(".toast-err").length, 0);
    assert.deepEqual(w.admin({ action: "admin.forms.get", id: f.id }).form.rules.teamSize, {
      min: 2,
      max: 4,
      notice: { sizes: [3], text: { en: "Others join to reach {max}.", ar: "" } },
    });

    // Student form offers the exact saved size choices.
    const stu = await openPage("index.html", w, { query: `?f=${f.slug}` });
    stu.window.App.form.init();
    await settle();
    const s = helpers(stu.window);
    s.type('[name="email"]', "a@b.com");
    s.type('[name="leader_name"]', "أحمد محمد محمود أحمد");
    s.type('[name="leader_code"]', "4230999");
    s.type('[name="phone"]', "01012345678");
    s.submitForm();
    await settle();
    s.pick("major", "حاسبات");
    s.pick("level", "صفر / الأولى");
    s.pick("section", "4C-TH1");
    s.pick("curriculum", "2020");
    s.submitForm();
    await settle();
    assert.deepEqual(
      s.$$(".size-chips input").map((i) => i.value),
      ["2", "3", "4"],
    );
  },
);

test(
  "Setup: manages dirty savebar, panel summaries, optimistic-lock conflicts, " +
    "and tab jump on error",
  async () => {
    const w = boot();
    const f = w.make("task_submission", "Tasks");
    const p = await openAdmin(w, `#/f/${f.slug}/settings`);
    const key = p.$('[data-panel="Edit key"]');
    assert.equal(key.querySelector(".panel-head").getAttribute("aria-expanded"), "false");
    assert.ok(key.querySelector(".panel-body").hidden);
    assert.ok(p.$(".savebar").hidden);
    assert.equal(p.win.App.admin.unsaved, false);

    p.click(key.querySelector(".panel-head"));
    assert.equal(key.querySelector(".panel-body").hidden, false);
    p.type('[name="keyDays"]', "3");
    assert.ok(key.querySelector(".panel-sum").textContent.includes("3 days"));
    assert.equal(p.$(".savebar").hidden, false);
    assert.equal(p.win.App.admin.unsaved, true);
    p.type('[name="keyDays"]', "7");
    assert.ok(p.$(".savebar").hidden);

    // Concurrent edit in another window triggers conflict alert while preserving typed input.
    w.advanceDays(0.001);
    w.admin({ action: "admin.forms.update", id: f.id, patch: { status: "closed" } });
    p.type('[name="title"]', "Typed here");
    p.click('[name="save"]');
    await settle(8);
    const note = p.$(".savebar-note");
    assert.match(note.textContent, /changed in another window/);
    assert.equal(note.getAttribute("role"), "alert");
    assert.equal(p.$('[name="title"]').value, "Typed here");
    p.clickText("Discard");
    await settle(10);
    p.type('[name="title"]', "Typed again");
    p.click('[name="save"]');
    await settle(10);
    const saved = w.admin({ action: "admin.forms.get", id: f.id }).form;
    assert.deepEqual([saved.title, saved.status], ["Typed again", "closed"]);
    assert.ok(p.$(".savebar").hidden);

    // Refused save jumps to the tab and panel containing the error.
    p.type('[name="teamMin"]', "9");
    p.click('[name="tab-settings"]');
    p.click('[name="save"]');
    await settle(8);
    assert.equal(p.$('[name="tab-questions"]').getAttribute("aria-current"), "page");
    assert.equal(p.$('[data-panel="Team size"] .panel-body').hidden, false);
  },
);

test(
  "Settings: saves status/dates/labels, locks required team parts, and " +
    "preserves members on project/task forms",
  async () => {
    const w = boot();
    const f = w.make("team_registration", "Projects", { status: "draft" });
    const p = await openAdmin(w, `#/f/${f.slug}/settings`);
    ["team_size", "members", "leader_code", "leader_name"].forEach((id) => {
      assert.equal(p.$$(`[data-field="${id}"] input[type="checkbox"]`).length, 0, id);
      assert.equal(p.$(`[data-field="${id}"] .q-show`).textContent, "Always asked", id);
    });
    assert.equal(p.$$('[data-field="link"] input[type="checkbox"]').length, 2);

    const status = p.$$("select").find((s) => [...s.options].some((o) => o.value === "archived"));
    status.value = "closed";
    p.fire(status, "change");
    p.type('[name="keyDays"]', "3");
    p.type('[name="opensAt"]', "2027-10-01T09:00");
    p.fire(p.$('[name="opensAt"]'), "change");
    const row = p.$('[data-field="title"]');
    p.type(row.querySelector('input[aria-label="English label for title"]'), "Project name");
    p.click('[name="save"]');
    await settle(12);
    const saved = w.admin({ action: "admin.forms.get", id: f.id }).form;
    assert.equal(saved.status, "closed");
    assert.equal(saved.editKey.days, 3);
    assert.ok(saved.opensAt.startsWith("2027-10-01"));
    assert.equal(saved.fields.find((x) => x.id === "title").label.en, "Project name");
    const members = saved.fields.find((field) => field.role === "members");
    assert.notEqual(members.enabled, false);
    assert.equal(members.required, true);

    const task = w.make("task_submission", "Tasks");
    const tp = await openAdmin(w, `#/f/${task.slug}/settings`);
    tp.click('[name="save"]');
    await settle(12);
    const tMembers = w
      .admin({ action: "admin.forms.get", id: task.id })
      .form.fields.find((field) => field.role === "members");
    assert.notEqual(tMembers.enabled, false);
    assert.equal(tMembers.required, true);
  },
);

test(
  "Small teams: the admin switches on the two warnings with their " +
    "numbers, and a wrong order stays with its reason",
  async () => {
    const w = boot();
    const f = w.make("team_registration", "Projects");
    const p = await openAdmin(w, `#/f/${f.slug}/settings`);
    const sub = (name) => p.$(`[name="${name}"]`).closest(".sub-setting");
    assert.equal(p.$('[name="criticalAlert"]').checked, false);
    assert.equal(sub("criticalBelow").hidden, true, "a number shows only for a warning that is on");
    assert.equal(p.$('[name="criticalAlert"]').closest("section").dataset.panel, "Small teams");
    assert.equal(
      p.$('[name="criticalAlert"]').closest("section").hidden,
      false,
      "the warnings are in Setup",
    );
    assert.equal(
      p.$('[name="teamMax"]').closest("section").hidden,
      true,
      "away from the team size question",
    );
    assert.equal(p.$(".savebar").hidden, true, "opening the page changes nothing");
    p.click('[name="criticalAlert"]');
    p.click('[name="warningAlert"]');
    assert.deepEqual(
      [p.$('[name="criticalBelow"]').value, p.$('[name="warningBelow"]').value],
      ["3", "5"],
      "the numbers start from the biggest team size",
    );
    assert.equal(sub("warningBelow").hidden, false);
    assert.equal(
      p.$('[name="size-alerts-preview"]').textContent,
      "Critical: teams of 1 or 2. Warning: teams of 3 or 4.",
    );

    p.type('[name="warningBelow"]', "3");
    assert.ok(
      p
        .$("#size-alert-warning-err")
        .textContent.includes("higher number than the critical warning"),
    );
    p.click('[name="save"]');
    await settle(8);
    assert.ok(p.$(".savebar-note").textContent.includes("higher number than the critical warning"));
    assert.equal(p.$('[name="warningBelow"]').value, "3", "the refused number stays in its field");
    assert.equal(w.admin({ action: "admin.forms.get", id: f.id }).form.rules.sizeAlerts, undefined);

    p.type('[name="teamMax"]', "4");
    p.type('[name="warningBelow"]', "5");
    assert.ok(
      p.$("#size-alert-warning-err").textContent.includes("from 2 to 4"),
      "the biggest team size bounds the number",
    );
    p.type('[name="teamMax"]', "6");
    assert.equal(
      p.$("#size-alert-warning-err").textContent,
      "",
      "and the reason goes when the range allows it again",
    );
    p.type('[name="criticalBelow"]', "2");
    p.type('[name="warningBelow"]', "4");
    p.click('[name="save"]');
    await settle(12);
    assert.deepEqual(w.admin({ action: "admin.forms.get", id: f.id }).form.rules.sizeAlerts, {
      critical: { on: true, below: 2 },
      warning: { on: true, below: 4 },
    });
  },
);

test(
  "Reservation teammates: toggles collection, bounds/notice/fields, " +
    "conflicts, and hides disabled rosters",
  async () => {
    const w = boot();
    const f = w.make("reservation", "Seminar", {
      slots: {
        days: [
          {
            id: "one",
            label: "Sunday",
            date: "2027-11-16",
            times: ["12:30 - 12:50", "12:55 - 13:15"],
          },
        ],
        capacity: 1,
      },
    });
    const p = await openAdmin(w, `#/f/${f.slug}/questions`);
    const ask = p.$('[name="reservation-members"]');
    assert.equal(ask.checked, false);
    assert.ok(p.$(".tm-body").hidden);
    ask.checked = true;
    p.fire(ask, "change");
    assert.equal(p.$(".tm-body").hidden, false);

    p.type('[name="teammatesMin"]', "3");
    p.type('[name="teammatesMax"]', "2");
    p.click('[name="save"]');
    await settle(8);
    assert.ok(p.text().includes("number of teammates needs a minimum"));

    p.type('[name="teammatesMin"]', "0");
    p.click('[name="teammates-notice-size-0"]');
    p.type('[name="teammates-noticeEn"]', "Other students may join you, up to {max}.");
    assert.ok(p.$(".tm-body .notice-preview").textContent.includes("up to 2."));
    p.type('[name="teammates-title-en"]', "Who comes with you");
    const phone = p.$('.tm-questions [data-field="phone"] .q-show input');
    phone.checked = false;
    p.fire(phone, "change");
    p.click('[name="save"]');
    await settle(12);

    const members = w
      .admin({ action: "admin.forms.get", id: f.id })
      .form.fields.find((x) => x.role === "members");
    assert.deepEqual(
      [members.enabled, members.required, members.min, members.max, members.label.en],
      [true, false, 0, 2, "Who comes with you"],
    );
    assert.deepEqual(members.notice, {
      sizes: [0],
      text: { en: "Other students may join you, up to {max}.", ar: "" },
    });
    assert.equal(members.fields.find((x) => x.id === "phone").enabled, false);

    const book = (code, time, list) =>
      w.api({
        action: "submit",
        slug: f.slug,
        data: person({
          leader_code: code,
          title: "Library",
          slot: { day: "one", time },
          members: list,
        }),
      });
    assert.equal(book("4230010", "12:30 - 12:50", []).ok, true);
    const three = ["4230011", "4230012", "4230013"].map((c) => member("سارة خالد حسن علي", c));
    assert.equal(book("4230020", "12:55 - 13:15", three).ok, false);
    const noPhone = { ...member("سارة خالد حسن علي", "4230021") };
    delete noPhone.phone;
    assert.equal(book("4230020", "12:55 - 13:15", [noPhone]).ok, true);

    // Saved-booking conflict counter and disabling teammate collection hides roster details.
    const again = await openAdmin(w, `#/f/${f.slug}/questions`);
    const outside = () => again.$('[name="teammates-conflicts"]');
    assert.ok(outside().hidden);
    again.type('[name="teammatesMin"]', "1");
    assert.ok(outside().textContent.includes("1 saved booking is outside 1 to 2"));
    again.$('[name="reservation-members"]').checked = false;
    again.fire(again.$('[name="reservation-members"]'), "change");
    again.click('[name="save"]');
    await settle(12);
    const afterOff = w
      .admin({ action: "admin.forms.get", id: f.id })
      .form.fields.find((x) => x.role === "members");
    assert.deepEqual([afterOff.enabled, afterOff.required], [false, false]);
    const rows = w.admin({ action: "admin.submissions", slug: f.slug }).submissions;
    assert.deepEqual(rows[1].data.members, []);
  },
);

test(
  "Who can register: picks majors and individual or group sections, and " + "clears with All",
  async () => {
    const w = boot();
    const f = w.make("team_registration", "Projects");
    const p = await openAdmin(w, `#/f/${f.slug}/settings`);
    const who = p.$('[data-panel="Who can register"]');
    assert.equal(who.querySelector(".panel-sum").textContent, "Everyone");
    assert.equal(p.$('[name="major-all"]').getAttribute("aria-pressed"), "true");
    assert.equal(p.$('[name="section-all"]').getAttribute("aria-pressed"), "true");

    p.click('[name="major-حاسبات"]');
    p.click('[name="section-4C-TH1"]');
    p.click('[name="section-4C-O2"]');
    p.click('[name="save"]');
    await settle(12);
    const saved = w.admin({ action: "admin.forms.get", id: f.id }).form.rules;
    assert.deepEqual([saved.majors, saved.sections], [["حاسبات"], ["4C-TH1", "4C-O2"]]);

    const q = await openAdmin(w, `#/f/${f.slug}/settings`);
    q.click('[name="major-all"]');
    q.click('[name="section-group-4C"]');
    assert.equal(q.$('[name="section-all"]').getAttribute("aria-pressed"), "true");
    q.click('[name="save"]');
    await settle(12);
    const cleared = w.admin({ action: "admin.forms.get", id: f.id }).form.rules;
    assert.deepEqual([cleared.majors, cleared.sections], [[], []]);
  },
);

test(
  "Setup: defers admin.keys.list until Edit key expands, reuses keys without " +
    "refetching, and extends expired/chosen keys",
  async () => {
    const w = boot();
    const f = w.make("team_registration", "Projects");
    submit(w, f, person({ leader_code: "4230001", title: "Old", members: [] }));
    w.setNow(w.nowMs + 10 * 86400000);
    submit(w, f, person({ leader_code: "4230002", title: "Library", members: [] }));
    submit(w, f, person({ leader_code: "4230003", title: "Clinic", members: [] }));
    const keys = () => w.admin({ action: "admin.keys.list", slug: f.slug }).keys;
    const before = keys();

    const p = await openAdmin(w, `#/f/${f.slug}/settings`);
    let keyListCalls = 0;
    const origFetch = p.win.fetch;
    p.win.fetch = async (url, opts) => {
      const body = JSON.parse(opts.body);
      if (body.action === "admin.keys.list") keyListCalls++;
      return origFetch(url, opts);
    };
    assert.equal(p.$('[data-panel="Edit key"] .keys-summary').hidden, true);
    p.click('[data-panel="Edit key"] .panel-head');
    await settle(6);
    assert.equal(keyListCalls, 1);
    assert.ok(p.$(".keys-summary").textContent.includes("1 expired"));

    p.click('[name="extend-keys"]');
    await settle(6);
    assert.equal(keyListCalls, 1);
    assert.equal(p.$('[name="which-expired"]').getAttribute("aria-pressed"), "true");
    assert.equal(p.$('[name="which-soon"]'), null);
    p.click('[name="extend-go"]');
    await settle(10);
    assert.equal(keyListCalls, 1);
    const after = keys();
    assert.equal(after[0].expired, false);
    assert.equal(after[1].keyExpires, before[1].keyExpires);
    assert.ok(p.$(".keys-summary").textContent.includes("all working"));

    p.click('[name="extend-keys"]');
    await settle(6);
    p.click('[name="which-chosen"]');
    await settle(1);
    assert.equal(p.$('[name="extend-go"]').disabled, true);
    p.type('[name="key-search"]', "clinic");
    await settle(1);
    assert.equal(p.$$(".key-row").length, 1);
    p.click('[name="choose-shown"]');
    await settle(1);
    p.click('[name="extend-30"]');
    await settle(1);
    p.click('[name="extend-go"]');
    await settle(10);
    const last = keys();
    assert.equal(Date.parse(last[2].keyExpires) - Date.parse(before[2].keyExpires), 30 * 86400000);
    assert.equal(last[1].keyExpires, before[1].keyExpires);
  },
);

test(
  "Limits and checks: admin can allow multiple submissions per leader, " +
    "require unique Drive links, and key-booking hides the code switch",
  async () => {
    const w = boot();
    const f = w.make("task_submission", "Tasks");
    const p = await openAdmin(w, `#/f/${f.slug}/settings`);
    const panel = p.$('[data-panel="Limits and checks"]');
    const sum = () => panel.querySelector(".panel-sum").textContent;
    const byCode = p.$('[name="uniqueBy"]');
    const byLink = p.$('[name="uniqueLink"]');
    const teamWrap = p.$('[name="uniqueAcrossForm"]').closest(".sub-setting");

    assert.equal(byCode.checked, true, "task forms start with one submission per leader");
    assert.equal(byLink.checked, false, "unique Drive links starts off");
    assert.equal(teamWrap.hidden, false, "one team per student shows while code uniqueness is on");
    assert.equal(sum(), "No limit");
    assert.equal(p.$(".savebar").hidden, true, "opening the panel changes nothing");

    byCode.checked = false;
    p.fire(byCode, "change");
    assert.equal(teamWrap.hidden, true, "one team per student hides when leaders may repeat");
    assert.equal(sum(), "No limit · multiple submissions allowed");

    byLink.checked = true;
    p.fire(byLink, "change");
    assert.equal(sum(), "No limit · multiple submissions allowed · unique Drive links");

    p.click('[name="save"]');
    await settle(12);
    const saved = w.admin({ action: "admin.forms.get", id: f.id }).form.rules;
    assert.equal(saved.uniqueBy, "");
    assert.equal(saved.uniqueLink, true);

    const reload = await openAdmin(w, `#/f/${f.slug}/settings`);
    assert.equal(reload.$('[name="uniqueBy"]').checked, false);
    assert.equal(reload.$('[name="uniqueLink"]').checked, true);
    assert.equal(reload.$('[name="uniqueAcrossForm"]').closest(".sub-setting").hidden, true);

    const linkA = `https://docs.google.com/presentation/d/${"a".repeat(33)}/edit`;
    const linkB = `https://docs.google.com/presentation/d/${"b".repeat(33)}/edit`;
    assert.equal(submit(w, f, person({ title: "Task 1", link: linkA, members: [] })).ok, true);
    assert.equal(submit(w, f, person({ title: "Task 2", link: linkB, members: [] })).ok, true);
    assert.equal(
      submit(
        w,
        f,
        person({
          leader_code: "4230099",
          title: "Task 1 Copy",
          link: `https://drive.google.com/file/d/${"a".repeat(33)}/view`,
          members: [],
        }),
      ).error.code,
      "duplicate_link",
    );

    const res = w.make("reservation", "Booking");
    w.admin({
      action: "admin.forms.update",
      id: res.id,
      patch: { rules: { uniqueBy: "" }, keyBooking: { enabled: false, source: f.id } },
    });
    const rp = await openAdmin(w, `#/f/${res.slug}/settings`);
    const rPanel = rp.$('[data-panel="Limits and checks"]');
    const rSum = () => rPanel.querySelector(".panel-sum").textContent;
    const toggleKeyBooking = (on) => {
      const box = rp.$('[name="keyBooking"]');
      box.checked = on;
      rp.fire(box, "change");
    };
    assert.equal(rp.$('[name="uniqueLink"]'), null, "reservations have no Drive link switch");
    const resCode = rp.$('[name="uniqueBy"]');
    assert.equal(resCode.closest(".unique-code-rule").hidden, false);
    assert.equal(resCode.checked, false);
    assert.equal(rSum(), "No limit · multiple submissions allowed");
    assert.equal(rp.$(".savebar").hidden, true);
    toggleKeyBooking(true);
    assert.equal(
      resCode.closest(".unique-code-rule").hidden,
      true,
      "key booking hides the code switch",
    );
    assert.equal(rSum(), "No limit");
    // Unchecking keyBooking restores the untouched saved state and hides the save bar.
    toggleKeyBooking(false);
    assert.equal(resCode.closest(".unique-code-rule").hidden, false);
    assert.equal(resCode.checked, false, "keyBooking round-trip does not mutate uniqueBy");
    assert.equal(rSum(), "No limit · multiple submissions allowed");
    assert.equal(rp.$(".savebar").hidden, true, "save bar clears when keyBooking returns off");
    // Saving with keyBooking on persists leader_code uniqueness on the server.
    toggleKeyBooking(true);
    rp.click('[name="save"]');
    await settle(12);
    assert.equal(
      w.admin({ action: "admin.forms.get", id: res.id }).form.rules.uniqueBy,
      "leader_code",
    );

    // Turning off the Drive link question in Questions hides all Drive controls and summary text.
    const proj = w.make("team_registration", "Projects", { rules: { uniqueLink: true } });
    const pp = await openAdmin(w, `#/f/${proj.slug}/settings`);
    const pPanel = pp.$('[data-panel="Limits and checks"]');
    const pSum = () => pPanel.querySelector(".panel-sum").textContent;
    const driveSelectWrap = pPanel.querySelector("select").closest(".field-row");
    const linkToggle = pp.$('[data-field="link"] .q-show input');
    assert.ok(pSum().includes("unique Drive links"));
    assert.equal(driveSelectWrap.hidden, false);
    assert.equal(pp.$('[name="uniqueLink"]').closest("div").hidden, false);
    assert.equal(pPanel.querySelector(".subpanel").hidden, false);
    linkToggle.checked = false;
    pp.fire(linkToggle, "change");
    assert.equal(driveSelectWrap.hidden, true, "Drive check dropdown hides with Drive link");
    assert.equal(pp.$('[name="uniqueLink"]').closest("div").hidden, true);
    assert.equal(pPanel.querySelector(".subpanel").hidden, true);
    assert.equal(pSum().includes("unique Drive links"), false);
    linkToggle.checked = true;
    pp.fire(linkToggle, "change");
    assert.equal(driveSelectWrap.hidden, false);
    assert.equal(pp.$('[name="uniqueLink"]').closest("div").hidden, false);
    assert.equal(pPanel.querySelector(".subpanel").hidden, false);
    assert.ok(pSum().includes("unique Drive links"));
  },
);

test("Setup SWR: skips onFresh during typing debounce and keeps active tab", async (t) => {
  const w = boot();
  const f = w.make("team_registration", "Projects");
  const dom = await openPage("admin.html", w, { hash: `#/f/${f.slug}/settings` });
  t.after(() => dom.window.close());
  const p = helpers(dom.window);
  let clock = dom.window.Date.now();
  const realNow = dom.window.Date.now;
  dom.window.Date.now = () => clock;
  t.after(() => {
    dom.window.Date.now = realNow;
  });

  let releaseBg = null;
  dom.window.fetch = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    if (body.action === "admin.forms.get" && releaseBg === "hold") {
      return {
        json: () =>
          new Promise((r) => {
            releaseBg = () => r(w.api(body));
          }),
      };
    }
    return { json: async () => w.api(body) };
  };

  dom.window.App.api.setPin("4321");
  await dom.window.App.admin.start();
  await settle(8);

  // Server title changes elsewhere while local cache enters stale window.
  w.admin({ action: "admin.forms.update", id: f.id, patch: { title: "Server Renamed" } });
  clock += dom.window.App.readCache.FRESH_TTL_MS + 1000;
  releaseBg = "hold";
  await dom.window.App.admin.render();
  await settle(4);
  assert.equal(typeof releaseBg, "function", "stale hit started background SWR");

  // Type into title immediately (within 150ms debounce, before A.unsaved flips true).
  const titleInput = p.$('[name="title"]');
  titleInput.value = "Draft Typing";
  p.fire(titleInput, "input");
  releaseBg();
  await settle(6);
  assert.equal(
    p.$('[name="title"]').value,
    "Draft Typing",
    "onFresh must not wipe in-progress typing during dirty debounce",
  );

  // After Discard + switching to Questions, a clean SWR repaint keeps Questions active.
  p.click('[name="discard"]');
  await settle(2);
  p.click('[name="tab-questions"]');
  await settle(2);
  clock += dom.window.App.readCache.FRESH_TTL_MS + 1000;
  releaseBg = null;
  await dom.window.App.admin.render();
  await settle(8);
  assert.equal(
    p.$('[name="tab-questions"]').getAttribute("aria-current"),
    "page",
    "tab selection stays on Questions after SWR refresh",
  );
  assert.equal(p.$('[name="title"]').value, "Server Renamed");
});

test("Setup controls overview: syncs live switches, opens panels, and saves cleanly", async () => {
  const w = boot();
  const f = w.make("reservation", "Oral Defense");
  const p = await openAdmin(w, `#/f/${f.slug}/settings`);

  const grid = p.$(".controls-overview");
  assert.ok(grid, "Form controls summary grid renders on Setup");
  assert.equal(grid.hidden, false);
  const emailSw = p.$('[name="overview-confirmEmail"]');
  const marksSw = p.$('[name="overview-marks"]');
  assert.equal(emailSw.getAttribute("role"), "switch");
  assert.equal(marksSw.getAttribute("role"), "switch");
  assert.equal(emailSw.checked, true);
  assert.equal(marksSw.checked, true);

  // Toggling overview switch syncs the backing panel checkbox, tile summary, and sticky savebar.
  emailSw.checked = false;
  p.fire(emailSw, "change");
  assert.equal(p.$('[name="confirmEmail"]').checked, false);
  assert.equal(p.$(".savebar").hidden, false);

  marksSw.checked = false;
  p.fire(marksSw, "change");
  assert.equal(p.$('[name="marks-enabled"]').checked, false);
  assert.equal(p.$(".marks-setup-body").hidden, true);

  // Clicking a control tile opens its Setup panel.
  const marksTileBtn = [...p.$$(".control-tile-btn")].find((b) =>
    b.textContent.includes("Booking marks"),
  );
  marksTileBtn.click();
  assert.equal(p.$('[data-panel="Marks"] .panel-body').hidden, false);

  // Header Status dropdown updates the Setup Status tile live without losing unsaved edits.
  const statusTile = [...p.$$(".control-tile")].find(
    (t) => t.querySelector(".control-tile-name")?.textContent === "Status",
  );
  assert.equal(statusTile.querySelector(".badge").textContent, "Open");
  const headStatus = p.$('.page-head select[name="status"]');
  headStatus.value = "closed";
  p.fire(headStatus, "change");
  await settle(10);
  assert.equal(
    statusTile.querySelector(".badge").textContent,
    "Closed",
    "Status tile updates immediately when header dropdown saves",
  );

  // Move to category... updates category in place without wiping unsaved Setup edits.
  p.type('[name="title"]', "Edited Defense");
  assert.equal(p.$(".savebar").hidden, false);
  p.click('.page-head [name="move-category"]');
  await settle(2);
  p.type('dialog[open] input[name="move-category-input"]', "Labs");
  p.click('dialog[open] [name="save-category"]');
  await settle(10);
  assert.equal(p.$(".page-head .cat-label")?.textContent, "Labs", "header category updated live");
  assert.equal(p.$('[name="title"]').value, "Edited Defense", "unsaved Setup title preserved");
  assert.equal(p.$(".savebar").hidden, false, "savebar remains dirty for unsaved title");

  p.click('[name="save"]');
  await settle(12);
  const saved = w.admin({ action: "admin.forms.get", id: f.id }).form;
  assert.deepEqual(
    [
      saved.title,
      saved.category,
      saved.status,
      saved.notifications.confirmEmail,
      saved.marks.enabled,
    ],
    ["Edited Defense", "Labs", "closed", false, false],
  );
});
