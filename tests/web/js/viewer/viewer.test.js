const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld } = require("../../../harness/appsscript-mock.js");
const { openPage, helpers, settle } = require("../../../harness/dom.js");

const ID = (c) => c.repeat(33);

function boot() {
  const w = createWorld({ now: Date.parse("2027-11-14T09:00:00Z") });
  w.call("setup");
  w.call("setAdminPin", "4321");
  w.admin = (b) => w.api({ ...b, admin: { pin: "4321" } });
  w.make = (type, title, patch = {}) => {
    const f = w.admin({
      action: "admin.forms.create",
      type,
      title,
      term: "Fall 2027",
    }).form;
    w.admin({
      action: "admin.forms.update",
      id: f.id,
      patch: { status: "open", ...patch },
    });
    return f;
  };
  w.client = (body) =>
    w.admin({
      action: "admin.clients.create",
      name: "Dr. Ahmed",
      forms: ["*"],
      withKey: false,
      ...body,
    }).token;
  return w;
}

const person = (o) => ({
  email: "a@b.com",
  leader_name: "أحمد محمد محمود أحمد",
  leader_code: "4230001",
  phone: "01012345678",
  major: "حاسبات",
  level: "صفر / الأولى",
  section: "4C-TH1",
  curriculum: "2020",
  ...o,
});

async function openViewer(w, token, extra = "") {
  const dom = await openPage("viewer.html", w, {
    query: `?t=${token}${extra}`,
  });
  await dom.window.App.viewer.start();
  await settle(10);
  return { dom, win: dom.window, ...helpers(dom.window) };
}

const slots = {
  days: [
    {
      label: "Week 11 - Sunday",
      date: "2027-11-14",
      times: ["12:30 - 12:50", "12:55 - 13:15"],
    },
    { label: "Week 11 - Tuesday", date: "2027-11-16", times: ["12:30 - 12:50"] },
  ],
  capacity: 1,
};

function bookings(w, f) {
  const book = (code, day, time, title) =>
    w.api({
      action: "submit",
      slug: f.slug,
      data: person({ leader_code: code, title, slot: { day, time } }),
    });
  book("4230001", "week-11-sunday", "12:55 - 13:15", "Second");
  book("4230002", "week-11-sunday", "12:30 - 12:50", "First");
  book("4230003", "week-11-tuesday", "12:30 - 12:50", "Later");
}

test(
  "Instructor link: boots in one viewer.open call, filters locally without " +
    "remounting header, hides columns/forms, and shows optional teammates",
  async (t) => {
    const w = boot();
    const hiddenForm = w.make("reservation", "Hidden Seminar", { slots });
    const f = w.make("reservation", "Seminar", { slots });
    bookings(w, f);

    const token = w.client({ forms: [f.slug], hiddenColumns: ["phone", "email"] });
    const dom = await openPage("viewer.html", w, { query: `?t=${token}` });
    t.after(() => dom.window.close());
    const actions = [];
    const origFetch = dom.window.fetch;
    dom.window.fetch = async (url, opts) => {
      actions.push(JSON.parse(opts.body).action);
      return origFetch(url, opts);
    };
    await dom.window.App.viewer.start();
    await settle(10);
    const p = helpers(dom.window);

    assert.deepEqual(actions, ["viewer.open"]);
    assert.equal(p.$("h1").textContent, "Seminar");
    assert.equal(
      p.$$("select").some((s) => [...s.options].some((o) => o.value === hiddenForm.slug)),
      false,
    );
    assert.equal(p.$('[data-mode="today"]').getAttribute("aria-pressed"), "true");
    assert.equal(p.$$(".block").length, 1);
    const headers = new Set(p.$$("thead th").map((th) => th.textContent));
    assert.ok(headers.has("Team leader") && headers.has("Code"));
    assert.equal(headers.has("Phone") || headers.has("Teammates"), false);
    assert.equal(p.text().includes("01012345678"), false);

    // Local Today / By day / All switching makes 0 extra network calls and keeps header & search
    // mounted.
    const bar = p.$("header.admin-bar");
    const search = p.$('[name="search"]');
    p.click('[data-mode="all"]');
    assert.equal(p.$$(".block").length, 2);
    p.click('[data-mode="day"]');
    const sel = p
      .$$("select")
      .find((s) => [...s.options].some((o) => o.value === "week-11-tuesday"));
    sel.value = "week-11-tuesday";
    p.fire(sel, "change");
    assert.equal(p.$$(".block").length, 1);
    assert.ok(p.text().includes("Later"));
    p.click('[data-mode="today"]');
    assert.equal(p.$("header.admin-bar"), bar);
    assert.equal(p.$('[name="search"]'), search);
    assert.equal(actions.length, 1);

    // Arabic normalization & Arabic-Indic digit search.
    p.click('[data-mode="all"]');
    p.type('[name="search"]', "احمد");
    assert.equal(p.$$("tbody tr").length, 3);
    p.type('[name="search"]', "٤٢٣٠٠٠٣");
    assert.equal(p.$$("tbody tr").length, 1);

    // Enabling reservation teammates displays Teammates column and names.
    const full = w.admin({ action: "admin.forms.get", id: f.id }).form;
    full.slots.capacity = 2;
    w.admin({
      action: "admin.forms.update",
      id: f.id,
      patch: {
        slots: full.slots,
        fields: full.fields.map((fd) => (fd.role === "members" ? { ...fd, enabled: true } : fd)),
      },
    });
    w.api({
      action: "submit",
      slug: f.slug,
      data: person({
        leader_code: "4230010",
        title: "Team",
        slot: { day: "week-11-sunday", time: "12:30 - 12:50" },
        members: [
          {
            name: "سارة خالد حسن علي",
            phone: "01112345678",
            code: "4230011",
            level: "صفر / الأولى",
            curriculum: "2020",
            section: "4C-TH1",
          },
        ],
      }),
    });
    const updated = await openViewer(w, token, `&f=${f.slug}`);
    assert.ok(updated.$$(".mini thead th").some((th) => th.textContent === "Teammates"));
    assert.ok(updated.text().includes("سارة خالد حسن علي"));
  },
);

test(
  "Instructor link: team blocks, preserved team numbers, responsive tel " +
    "links, WhatsApp batchYear, and review permissions",
  async () => {
    const w = boot();
    const tasks = w.make("task_submission", "Tasks");
    const linkUrl = `https://docs.google.com/presentation/d/${ID("a")}/edit`;
    const m = (name, code) => ({
      name,
      phone: "01112345678",
      code,
      level: "صفر / الأولى",
      curriculum: "2020",
      section: "4C-TH1",
    });
    w.api({
      action: "submit",
      slug: tasks.slug,
      data: person({
        team_size: "2",
        title: "Alpha",
        link: linkUrl,
        members: [m("سارة خالد حسن علي", "4230002")],
      }),
    });
    w.advanceDays(0.01);
    w.api({
      action: "submit",
      slug: tasks.slug,
      data: person({
        team_size: "1",
        leader_code: "4230010",
        title: "Beta",
        link: linkUrl.replace("aaa", "bbb"),
        members: [],
      }),
    });
    w.advanceDays(0.01);
    w.api({
      action: "submit",
      slug: tasks.slug,
      data: person({
        team_size: "1",
        leader_code: "4230020",
        title: "Gamma",
        link: linkUrl.replace("aaa", "ccc"),
        members: [],
      }),
    });
    const betaId = w.admin({ action: "admin.submissions", slug: tasks.slug }).submissions[1].id;
    w.admin({ action: "admin.submission.delete", slug: tasks.slug, submissionId: betaId });

    const p = await openViewer(w, w.client({ hiddenColumns: ["phone"] }), `&f=${tasks.slug}`);
    const blocks = p.$$(".block");
    assert.equal(blocks.length, 2);
    assert.equal(blocks[0].querySelectorAll("tbody tr").length, 2);
    assert.ok(blocks[0].querySelector("tr.leader"));
    assert.equal(blocks[0].querySelector(".block-side a").getAttribute("href"), linkUrl);
    assert.deepEqual(
      p.$$(".team-no").map((n) => n.textContent),
      ["Team 1", "Team 3"],
    );
    assert.equal(p.text().includes("01112345678"), false);

    // Full link exposes phone as tel: link with responsive data-labels.
    const fullP = await openViewer(w, w.client(), `&f=${tasks.slug}`);
    assert.deepEqual(
      [...fullP.$(".team-card").querySelectorAll("tbody tr:first-child td[data-label]")].map(
        (c) => c.dataset.label,
      ),
      ["Section", "Code", "Phone"],
    );
    assert.equal(fullP.$(".team-card td.tel a").getAttribute("href"), "tel:01012345678");

    // WhatsApp form shows batchYear metadata and enforces read-only vs canReview step edits.
    const wa = w.make("whatsapp_registration", "Groups", { batchYear: "2029/2030" });
    w.api({
      action: "submit",
      slug: wa.slug,
      data: {
        email: "a@b.com",
        name: "أحمد محمد محمود أحمد",
        phone: "01012345678",
        code: "4230999",
        level: "صفر / الأولى",
        major: "حاسبات",
        group: "A",
        section: "21",
        schedule: `https://drive.google.com/file/d/${ID("s")}/view`,
      },
    });
    const ro = await openViewer(w, w.client(), `&f=${wa.slug}`);
    assert.deepEqual(
      [...ro.$$(".admin-bar .tag-sm")].map((tag) => tag.textContent),
      ["Batch 2029/2030"],
    );
    assert.equal(ro.$$("tbody select").length, 0);

    const rv = await openViewer(w, w.client({ canReview: true }), `&f=${wa.slug}`);
    const sel = rv.$('tbody select[aria-label="Timetable check"]');
    sel.value = "approved";
    rv.fire(sel, "change");
    await settle(8);
    assert.equal(
      w.admin({ action: "admin.submissions", slug: wa.slug }).submissions[0].review.schedule,
      "approved",
    );
  },
);

test("Instructor link: small teams are listed by level and marked on their card", async () => {
  const w = boot();
  const f = w.make("team_registration", "Projects", {
    rules: {
      sizeAlerts: {
        critical: { on: true, below: 2 },
        warning: { on: true, below: 3 },
      },
    },
  });
  const m = (code) => ({
    name: "سارة خالد حسن علي",
    phone: "01112345678",
    code,
    level: "صفر / الأولى",
    curriculum: "2020",
    section: "4C-TH1",
  });
  const team = (code, title, members) => {
    w.advanceDays(0.01);
    w.api({
      action: "submit",
      slug: f.slug,
      data: person({
        team_size: String(members.length + 1),
        leader_code: code,
        title,
        members,
      }),
    });
  };
  team("4230001", "Alpha", []);
  team("4230002", "Beta", [m("4230011")]);
  team("4230003", "Gamma", [m("4230012"), m("4230013")]);
  const p = await openViewer(w, w.client());
  assert.equal(
    p.$('[name="size-alert-critical"]').textContent,
    "Critical: one team has fewer than 2 people: Team 1.",
  );
  assert.equal(
    p.$('[name="size-alert-warning"]').textContent,
    "Warning: one team has fewer than 3 people: Team 2.",
  );
  const tags = p.$$(".team-card").map((c) => {
    const t = c.querySelector('[name="size-tag"]');
    return t ? [t.textContent, t.title] : null;
  });
  assert.deepEqual(tags, [
    ["Critical", "Fewer than 2 people"],
    ["Warning", "Fewer than 3 people"],
    null,
  ]);
  p.type('[name="search"]', "Gamma");
  assert.equal(p.$$(".team-card").length, 1);
  assert.ok(
    p.$('[name="size-alert-critical"]'),
    "the count is over the whole form, whatever the search shows",
  );

  const id = w.admin({ action: "admin.clients.list" }).clients[0].id;
  w.admin({
    action: "admin.clients.update",
    id,
    patch: { showSizeAlerts: false },
  });
  p.click('[name="refresh"]');
  await settle(10);
  assert.equal(p.$(".size-alerts"), null, "nothing when the link does not show the warnings");
  assert.equal(p.$('[name="size-tag"]'), null);
});

test(
  "Instructor link: invalid/missing/revoked errors and private key screen " + "with theme toggle",
  async () => {
    const w = boot();
    w.make("team_registration", "Projects");
    const bad = await openViewer(w, "not-a-real-token");
    assert.ok(bad.text().includes("This link is not valid"));
    const none = await openPage("viewer.html", w, { query: "" });
    await none.window.App.viewer.start();
    await settle(4);
    assert.ok(none.window.document.body.textContent.includes("missing its access code"));

    const temp = w.admin({
      action: "admin.clients.create",
      name: "Temp",
      forms: ["*"],
      withKey: false,
    });
    w.admin({ action: "admin.clients.update", id: temp.client.id, patch: { active: false } });
    const off = await openViewer(w, temp.token);
    assert.ok(off.text().includes("turned off"));

    // Key-protected link hides client name until unlocked and preserves typed key across theme
    // toggle.
    const made = w.admin({
      action: "admin.clients.create",
      name: "Dr. Ahmed",
      forms: ["*"],
      withKey: true,
    });
    const p = await openViewer(w, made.token);
    assert.ok(p.$("#access-key"));
    assert.equal(p.text().includes("Dr. Ahmed"), false);
    p.type("#access-key", "12");
    p.click('[name="theme"]');
    assert.equal(p.win.document.documentElement.getAttribute("data-theme"), "dark");
    assert.equal(p.$("#access-key").value, "12");
    p.type("#access-key", made.accessKey);
    p.submitForm();
    await settle(10);
    assert.ok(p.text().includes("Viewing as Dr. Ahmed"));
    assert.ok(p.$('.admin-bar [name="theme"]'));
  },
);

test(
  "Instructor link: discards stale out-of-order form switches, keeps header " +
    "mounted on Teams/Progress toggle, and reindexes notes",
  async (t) => {
    const w = boot();
    const { key } = w.admin({
      action: "admin.lists.create",
      name: "Milestones",
      kind: "milestones",
    });
    w.admin({
      action: "admin.lists.set",
      key,
      values: [{ value: "m_1", label: { en: "Task 1", ar: "المهمة 1" } }],
    });
    const a = w.make("team_registration", "Alpha Form", {
      progress: { from: key, milestones: [{ id: "m_1", label: { en: "Task 1" } }] },
    });
    const b = w.make("team_registration", "Beta Form");
    const c = w.make("team_registration", "Gamma Form");
    w.api({
      action: "submit",
      slug: a.slug,
      data: person({ team_size: "1", title: "Project 1", members: [] }),
    });
    const token = w.client({ progress: "mark" });
    const dom = await openPage("viewer.html", w, { query: `?t=${token}&f=${a.slug}` });
    t.after(() => dom.window.close());
    await dom.window.App.viewer.start();
    await settle(8);
    const p = helpers(dom.window);
    assert.equal(p.$("h1").textContent, "Alpha Form");

    // Switch to slow uncached Beta, then to Gamma (uncached network race) -> stale Beta discarded.
    let releaseBeta;
    const origFetch = dom.window.fetch;
    dom.window.fetch = async (url, opts) => {
      const body = JSON.parse(opts.body);
      if (body.action === "viewer.data" && body.slug === b.slug && releaseBeta === "hold") {
        await new Promise((r) => {
          releaseBeta = r;
        });
      }
      return origFetch(url, opts);
    };
    const formSel = p.$('select[aria-label="Form"]');
    releaseBeta = "hold";
    formSel.value = b.slug;
    p.fire(formSel, "change");
    formSel.value = c.slug;
    p.fire(formSel, "change");
    await settle(6);
    assert.equal(p.$("h1").textContent, "Gamma Form");
    releaseBeta();
    await settle(6);
    assert.equal(p.$("h1").textContent, "Gamma Form");

    // Switch to slow Beta, then back to cached Alpha -> cache-hit loadSeq discards slow Beta too.
    dom.window.App.readCache.clear();
    releaseBeta = "hold";
    formSel.value = b.slug;
    p.fire(formSel, "change");
    formSel.value = a.slug;
    p.fire(formSel, "change");
    await settle(4);
    assert.equal(p.$("h1").textContent, "Alpha Form");
    releaseBeta();
    await settle(6);
    assert.equal(p.$("h1").textContent, "Alpha Form");

    // Teams/Progress switch keeps header & search mounted; saved note is searchable immediately.
    const bar = p.$("header.admin-bar");
    const search = p.$('[name="search"]');
    p.click('[name="view-progress"]');
    await settle(4);
    assert.equal(p.$("header.admin-bar"), bar);
    assert.equal(p.$('[name="search"]'), search);
    p.click('[name="cell-1-m_1"]');
    await settle(2);
    p.type('.mark-box [name="teamNote"]', "UniqueRemark42");
    p.click('.mark-box [name="save-teamNote"]');
    await settle(10);
    p.click('[name="mark-done"]');
    p.click('[name="view-teams"]');
    await settle(4);
    p.type('[name="search"]', "UniqueRemark42");
    assert.equal(p.$$(".team-card").length, 1);
  },
);

test(
  "Instructor link: revocation on reload or background SWR clears session " +
    "and renders closed view",
  async (t) => {
    const w = boot();
    const f = w.make("team_registration", "Projects");
    const made = w.admin({
      action: "admin.clients.create",
      name: "Instructor 1",
      forms: [f.slug],
      withKey: false,
    });
    const dom = await openPage("viewer.html", w, { query: `?t=${made.token}&f=${f.slug}` });
    t.after(() => dom.window.close());
    await dom.window.App.viewer.start();
    await settle(8);
    const p = helpers(dom.window);
    assert.equal(p.$("h1").textContent, "Projects");

    // Revoking the link closes open dialogs, evicts cached state, and renders closedView.
    dom.window.App.ui.dialog({
      title: "Open dialog",
      body: dom.window.App.ui.h("p", null, "Sensitive overlay"),
    });
    assert.ok(p.$("dialog.dialog[open]"), "dialog is open before revocation");
    w.admin({ action: "admin.clients.update", id: made.client.id, patch: { active: false } });
    p.click('[name="refresh"]');
    await settle(8);
    assert.equal(p.$("dialog.dialog[open]"), null, "revocation closes open dialogs");
    assert.equal(dom.window.App.viewer.state.data, null);
    assert.equal(dom.window.App.viewer.state.me, null);
    assert.deepEqual(Object.keys(dom.window.App.viewer.state.allData), []);
    assert.ok(
      p.text().includes("turned off"),
      "revoked reload renders closedView instead of toast",
    );

    // Background SWR revocation also clears session and renders closedView.
    w.admin({ action: "admin.clients.update", id: made.client.id, patch: { active: true } });
    await dom.window.App.viewer.start();
    await settle(8);
    assert.equal(p.$("h1").textContent, "Projects");

    // Populate readCache for viewer.data, advance clock into stale window, and revoke.
    await dom.window.App.viewer.load(true);
    const rc = dom.window.App.readCache;
    const baseNow = dom.window.Date.now();
    const realNow = dom.window.Date.now;
    dom.window.Date.now = () => baseNow + rc.FRESH_TTL_MS + 1000;
    t.after(() => {
      dom.window.Date.now = realNow;
    });
    w.admin({ action: "admin.clients.update", id: made.client.id, patch: { active: false } });
    await dom.window.App.viewer.call("viewer.data", { slug: f.slug, mode: "all" });
    await settle(8);
    assert.equal(dom.window.App.viewer.state.data, null, "background SWR revocation clears data");
    assert.ok(p.text().includes("turned off"), "background SWR revocation renders closedView");
  },
);

test(
  "Instructor link: renders canonical 24h overnight slots in AM/PM with " +
    "next-day label in table, search, and print",
  async () => {
    const w = boot();
    const f = w.make("reservation", "Late Seminar", {
      slots: {
        format: "24h",
        dayCutoff: 2,
        pattern: { start: "22:00", end: "01:00", length: 30, gap: 0 },
        days: [
          {
            label: "Sunday 14 Nov",
            date: "2027-11-14",
            hours: { start: "22:00", end: "01:00", length: 30, gap: 0 },
            times: ["10:00 - 10:30", "23:30 - 00:00", "00:30 - 01:00"],
            overnightTimes: ["00:30 - 01:00"],
          },
        ],
        capacity: 1,
      },
    });
    w.setNow("2027-11-14T07:00:00Z");
    assert.equal(
      w.api({
        action: "submit",
        slug: f.slug,
        data: person({
          leader_code: "4230801",
          title: "Morning Slot",
          slot: { day: "sunday-14-nov", time: "10:00 - 10:30" },
        }),
      }).ok,
      true,
    );
    assert.equal(
      w.api({
        action: "submit",
        slug: f.slug,
        data: person({
          leader_code: "4230802",
          title: "Night Slot",
          slot: { day: "sunday-14-nov", time: "00:30 - 01:00" },
        }),
      }).ok,
      true,
    );
    const p = await openViewer(w, w.client());
    const times = new Set(p.$$("tbody td.mono").map((c) => c.textContent));
    assert.ok(times.has("10:00 AM - 10:30 AM"), "morning canonical 24h slot renders with AM/PM");
    assert.ok(
      times.has("12:30 AM - 1:00 AM (2027-11-15)"),
      "overnight slot renders in AM/PM with its effective calendar date",
    );
    p.type('[name="search"]', "2027-11-15");
    await settle(4);
    assert.equal(p.$$("tbody tr").length, 1, "search matches effective calendar date");
    assert.ok(p.text().includes("Night Slot"));
    p.type('[name="search"]', "12:30 am");
    await settle(4);
    assert.equal(p.$$("tbody tr").length, 1, "search matches formatted AM/PM time");
    assert.ok(p.text().includes("Night Slot"));
    p.type('[name="search"]', "");
    await settle(4);
    p.win.App.viewer.preparePrint();
    assert.ok(
      p.$(".print-sheet").textContent.includes("12:30 AM - 1:00 AM (2027-11-15)"),
      "viewer print sheet uses AM/PM + effective calendar date",
    );
  },
);

test(
  "Instructor link: lockout countdown ticks, expires cleanly, " + "and yields to validation errors",
  async (t) => {
    const w = boot();
    w.make("team_registration", "Projects");
    const link = w.admin({
      action: "admin.clients.create",
      name: "Reviewer",
      forms: ["*"],
      withKey: true,
    });
    for (let i = 0; i < 5; i++) {
      w.api({ action: "viewer.me", token: link.token, accessKey: "000000" });
    }
    const dom = await openPage("viewer.html", w, { query: `?t=${link.token}` });
    t.after(() => dom.window.close());
    let now = Date.parse("2027-11-14T09:00:00Z");
    const timers = new Map();
    let nextId = 1;
    dom.window.Date.now = () => now;
    dom.window.setTimeout = (fn) => {
      const id = nextId++;
      timers.set(id, fn);
      return id;
    };
    dom.window.clearTimeout = (id) => timers.delete(id);
    const flushOneTick = () => {
      const first = [...timers.entries()][0];
      assert.ok(first, "a countdown timer is scheduled");
      timers.delete(first[0]);
      first[1]();
    };

    const p = helpers(dom.window);
    await dom.window.App.viewer.start();
    await settle(4);
    p.type("#access-key", "000000");
    p.submitForm("form");
    await settle(4);
    assert.ok(p.$("#access-key-err").textContent.includes("00:10:00"), "initial countdown shown");

    now += 1000;
    flushOneTick();
    assert.ok(p.$("#access-key-err").textContent.includes("00:09:59"), "countdown ticks by 1s");

    // Non-lockout validation error clears lockState so old timer cannot overwrite it.
    p.type("#access-key", "123");
    p.submitForm("form");
    await settle(4);
    assert.equal(p.$("#access-key-err").textContent, "The key has six digits.");
    assert.equal(timers.size, 0, "short-key validation error stops countdown timer");

    // Re-trigger lockout and advance past expiry: transitions to non-clock retry text.
    p.type("#access-key", "000000");
    p.submitForm("form");
    await settle(4);
    assert.ok(p.$("#access-key-err").textContent.includes("00:10:00"));
    now += 601 * 1000;
    flushOneTick();
    const expired = p.$("#access-key-err").textContent;
    assert.equal(expired.includes("00:00:00"), false, "never stuck on 00:00:00");
    assert.ok(expired.includes("try again now"), "shows non-clock retry message on expiry");
    assert.equal(timers.size, 0, "expired countdown clears its timer");
  },
);

function makeMarkedBookingForm(w) {
  const f = w.make("reservation", "Booking Form 1", {
    slots: {
      days: [{ id: "sun", label: "Sunday", date: "2027-11-14", times: ["12:30 - 12:50"] }],
      capacity: 1,
    },
    marks: {
      enabled: true,
      criteria: [
        { id: "demo", name: "Demo", scope: "team", max: 10 },
        { id: "qa", name: "Q&A", scope: "individual", max: 10 },
      ],
    },
  });
  const fields = f.fields.map((fd) =>
    fd.role === "members" ? { ...fd, enabled: true, min: 0, max: 3 } : fd,
  );
  return w.admin({ action: "admin.forms.update", id: f.id, patch: { fields } }).form;
}

test("Instructor link: marks dialog edit + reindex, read-only text, and disabled", async (t) => {
  const w = boot();
  const f = makeMarkedBookingForm(w);
  const sub = w.api({
    action: "submit",
    slug: f.slug,
    data: person({
      leader_name: "أحمد محمد محمود علي",
      leader_code: "4230001",
      title: "Project 1",
      slot: { day: "sun", time: "12:30 - 12:50" },
      members: [
        {
          name: "سارة خالد حسن علي",
          code: "4230002",
          phone: "01112345678",
          level: "صفر / الأولى",
          curriculum: "2020",
          section: "4C-TH1",
        },
      ],
    }),
  });
  assert.equal(sub.ok, true, JSON.stringify(sub));

  // Read-only link renders plain em-dash (zero dead button) when ungraded.
  const roTok = w.client({ canReview: false });
  const roDom = await openPage("viewer.html", w, { query: `?t=${roTok}&f=${f.slug}` });
  t.after(() => roDom.window.close());
  await roDom.window.App.viewer.start();
  await settle(8);
  const ro = helpers(roDom.window);
  ro.click('[data-mode="all"]');
  await settle(4);
  assert.equal(ro.$('[name="marks-open"]'), null, "read-only empty cell has no dead button");
  assert.equal(ro.$("td.col-mark").textContent, "—");

  // Reviewer link opens dialog, saves marks, updates button, and reindexes row for search.
  const rwTok = w.client({ canReview: true });
  const rwDom = await openPage("viewer.html", w, { query: `?t=${rwTok}&f=${f.slug}` });
  t.after(() => rwDom.window.close());
  await rwDom.window.App.viewer.start();
  await settle(8);
  const rw = helpers(rwDom.window);
  rw.click('[data-mode="all"]');
  await settle(4);
  rw.click('[name="marks-open"]');
  await settle(4);
  rw.type('[name="team-demo"]', "9.25");
  rw.type('[name="member-0-qa"]', "8.5");
  rw.type('[name="member-1-qa"]', "8.5");
  rw.click('[name="marks-save"]');
  await settle(10);
  assert.equal(rw.$('[name="marks-open"]').textContent, "17.75/20");
  rw.type('[name="search"]', "17.75");
  assert.equal(rw.$$(".booking-table tbody tr").length, 1, "V.reindex indexes saved marks");

  // Read-only link sees uniform total button and renders ZERO <input readonly> in dialog.
  ro.click('[name="refresh"]');
  await settle(10);
  ro.click('[data-mode="all"]');
  await settle(4);
  assert.equal(ro.$('[name="marks-open"]').textContent, "17.75/20");
  ro.click('[name="marks-open"]');
  await settle(4);
  assert.equal(ro.$("dialog[open] input"), null, "read-only marks dialog renders zero inputs");
  assert.ok(ro.$("dialog[open]").textContent.includes("9.25"));
  ro.click('[name="marks-close"]');

  // Disabling marks removes Show marks toggle and Mark column from viewer.
  w.admin({ action: "admin.forms.update", id: f.id, patch: { marks: { enabled: false } } });
  const offDom = await openPage("viewer.html", w, { query: `?t=${rwTok}&f=${f.slug}` });
  t.after(() => offDom.window.close());
  await offDom.window.App.viewer.start();
  await settle(8);
  const off = helpers(offDom.window);
  assert.equal(off.$('[name="show-marks"]'), null, "Show marks hidden when marks disabled");
  assert.equal(off.$("th.col-mark"), null, "Mark column absent when marks disabled");
});

test("Instructor link: restricted links edit marks and recover conflicts safely", async (t) => {
  const w = boot();
  const f = makeMarkedBookingForm(w);
  const sub = w.api({
    action: "submit",
    slug: f.slug,
    data: person({
      leader_name: "أحمد محمد محمود علي",
      leader_code: "4230001",
      title: "Project 1",
      slot: { day: "sun", time: "12:30 - 12:50" },
      members: [
        {
          name: "سارة خالد حسن علي",
          code: "4230002",
          phone: "01112345678",
          level: "صفر / الأولى",
          curriculum: "2020",
          section: "4C-TH1",
        },
      ],
    }),
  });
  assert.equal(sub.ok, true, JSON.stringify(sub));

  // Hidden code + members link uses opaque keys and never exposes redacted codes or teammate name.
  const tok = w.client({ canReview: true, hiddenColumns: ["code", "members"] });
  const dom = await openPage("viewer.html", w, { query: `?t=${tok}&f=${f.slug}` });
  t.after(() => dom.window.close());
  await dom.window.App.viewer.start();
  await settle(8);
  const p = helpers(dom.window);
  p.click('[data-mode="all"]');
  await settle(4);
  p.click('[name="marks-open"]');
  await settle(4);
  const dlgText = p.$("dialog[open]").textContent;
  assert.equal(dlgText.includes("4230001"), false, "leader code hidden in dialog");
  assert.equal(dlgText.includes("4230002"), false, "teammate code hidden in dialog");
  assert.equal(dlgText.includes("سارة"), false, "teammate name hidden in dialog");

  // Save marks through opaque keys, then trigger a conflict and verify redacted Load latest.
  p.type('[name="team-demo"]', "8");
  p.type('[name="member-1-qa"]', "9");
  p.click('[name="marks-save"]');
  await settle(10);
  assert.equal(p.$('[name="marks-open"]').textContent, "Team 8/10 · 1/2");

  p.click('[name="marks-open"]');
  await settle(4);
  w.setNow(Date.parse("2027-11-14T09:05:00Z"));
  w.admin({
    action: "admin.marks.save",
    slug: f.slug,
    submissionId: sub.id,
    team: { demo: 7 },
    members: { 4230002: { qa: 6 } },
  });
  p.type('[name="team-demo"]', "10");
  p.click('[name="marks-save"]');
  await settle(10);
  assert.equal(p.$(".marks-conflict").hidden, false, "conflict revealed on restricted viewer");
  const afterConflictText = p.$("dialog[open]").textContent;
  assert.equal(afterConflictText.includes("4230001"), false);
  assert.equal(afterConflictText.includes("4230002"), false);
  assert.equal(afterConflictText.includes("سارة"), false);
  p.click('[name="marks-load-latest"]');
  assert.equal(p.$('[name="team-demo"]').value, "7");
  assert.equal(p.$('[name="member-1-qa"]').value, "6");

  // Cancel after Load latest still syncs r.mark, V.reindex search, and print sheet.
  p.click('[name="marks-close"]');
  p.type('[name="search"]', "13");
  assert.equal(p.$$(".booking-table tbody tr").length, 1, "search matches Load latest total 13");
  p.type('[name="search"]', "");
  dom.window.print = () => {};
  p.click('[name="print"]');
  p.click('[name="studio-print"]');
  assert.ok(
    p.$(".print-sheet .marks-print").textContent.includes("13"),
    "viewer print sheet reflects Load latest marks after Cancel",
  );
});

test("Instructor link: Configure marks dialog edits rubric and reloads cleanly", async (t) => {
  const w = boot();
  const f = makeMarkedBookingForm(w);
  const sub = w.api({
    action: "submit",
    slug: f.slug,
    data: person({
      leader_name: "أحمد محمد محمود علي",
      leader_code: "4230001",
      title: "Project 1",
      slot: { day: "sun", time: "12:30 - 12:50" },
      members: [],
    }),
  });
  w.admin({
    action: "admin.marks.save",
    slug: f.slug,
    submissionId: sub.id,
    team: { demo: 9 },
  });

  // Link without canConfigureMarks hides the Configure marks toolbar button.
  const noCfg = await openViewer(w, w.client({ canReview: true }), `&f=${f.slug}`);
  t.after(() => noCfg.dom.window.close());
  assert.equal(noCfg.$('[name="configure-marks"]'), null);

  // Link with canConfigureMarks opens dialog, shows impact warning, adds criterion, and saves.
  const tok = w.client({ canReview: true, canConfigureMarks: true });
  const p = await openViewer(w, tok, `&f=${f.slug}`);
  t.after(() => p.dom.window.close());
  assert.ok(p.$('[name="configure-marks"]'), "Configure marks button shown for authorized link");
  p.click('[name="configure-marks"]');
  await settle(6);
  const dlg = p.$("dialog.marks-config-dialog[open]");
  assert.ok(dlg, "Configure marks dialog opens");

  p.type('[name="crit-max-0"]', "6");
  assert.equal(p.$('[name="marks-impact"]').hidden, false);
  assert.ok(p.$('[name="marks-impact"]').textContent.includes("marks up to 9"));
  p.type('[name="crit-max-0"]', "10");

  p.click('[name="marks-add"]');
  p.type('[name="crit-name-2"]', "Presentation");
  p.type('[name="crit-max-2"]', "5");
  p.click('[name="marks-config-save"]');
  await settle(12);
  assert.equal(p.$("dialog.marks-config-dialog[open]"), null);
  const saved = w.admin({ action: "admin.forms.get", id: f.id }).form;
  assert.equal(saved.marks.criteria.length, 3);
  assert.equal(saved.marks.criteria[2].name, "Presentation");
});

test(
  "Instructor link: accepts and undoes small teams in place with strict " + "permission gating",
  async (t) => {
    const w = boot();
    const f = w.make("team_registration", "Projects", {
      rules: {
        teamSize: { min: 1, max: 5 },
        sizeAlerts: { critical: { on: true, below: 2 }, warning: { on: true, below: 4 } },
      },
    });
    const sub = w.api({
      action: "submit",
      slug: f.slug,
      data: person({ team_size: "1", members: [], title: "Solo Project" }),
    });
    assert.equal(sub.ok, true);

    // Unauthorized viewer sees alert without Accept, and read-only Accepted once approved.
    const ro = await openViewer(
      w,
      w.client({ forms: [f.slug], showSizeAlerts: true, canAcceptSmallTeams: false }),
      `&f=${f.slug}`,
    );
    t.after(() => ro.dom.window.close());
    assert.ok(ro.$('[name="size-tag"]'));
    assert.equal(ro.$('[name="size-accept"]'), null);

    // Authorized viewer accepts in place (clearing alert banner), then undoes in place.
    const rw = await openViewer(
      w,
      w.client({ forms: [f.slug], showSizeAlerts: true, canAcceptSmallTeams: true }),
      `&f=${f.slug}`,
    );
    t.after(() => rw.dom.window.close());
    assert.ok(rw.$(".size-alerts-slot .size-alerts"));
    rw.click('[name="size-accept"]');
    await settle(10);
    assert.ok(rw.$('[name="size-accepted"]').textContent.includes("Small team accepted"));
    assert.ok(rw.$('[name="size-accept-undo"]'));
    assert.equal(
      rw.$(".size-alerts-slot .size-alerts"),
      null,
      "banner clears once small team accepted",
    );

    // Read-only viewer refresh sees muted Accepted pill without Undo button.
    ro.click('[name="refresh"]');
    await settle(10);
    assert.equal(ro.$('[name="size-accepted"]').textContent, "Accepted");
    assert.equal(ro.$('[name="size-accept-undo"]'), null);

    // Authorized viewer undoes acceptance and warning + banner return in place.
    rw.click('[name="size-accept-undo"]');
    await settle(10);
    assert.ok(rw.$('[name="size-tag"]'));
    assert.ok(rw.$(".size-alerts-slot .size-alerts"));
  },
);

test(
  "Instructor link: Print Studio enforces hidden columns across A4 print, " +
    "Excel export, and poisoned localStorage",
  async (t) => {
    const w = boot();
    const f = makeMarkedBookingForm(w);
    const sub = w.api({
      action: "submit",
      slug: f.slug,
      data: person({
        email: "secret@example.com",
        leader_name: "أحمد محمد محمود علي",
        leader_code: "4230901",
        phone: "01099998888",
        section: "4C-O3",
        title: "Hidden Guard",
        slot: { day: "sun", time: "12:30 - 12:50" },
        members: [],
      }),
    });
    assert.equal(sub.ok, true);

    const tok = w.client({
      canReview: false,
      hiddenColumns: ["code", "phone", "email", "section"],
    });
    const dom = await openPage("viewer.html", w, { query: `?t=${tok}&f=${f.slug}` });
    t.after(() => dom.window.close());
    // Poison viewer localStorage with hidden column ids before booting.
    dom.window.localStorage.setItem(
      `fp_print_viewer_${f.slug}`,
      JSON.stringify({
        columns: ["time", "name", "code", "phone", "email", "section", "title", "mark"],
        showMarks: true,
        includeOverview: true,
      }),
    );
    await dom.window.App.viewer.start();
    await settle(8);
    const p = helpers(dom.window);
    p.click('[data-mode="all"]');
    await settle(4);

    p.click('[name="print"]');
    const dlg = p.$("dialog.print-dialog[open]");
    assert.ok(dlg, "viewer Print Studio opens");
    assert.equal(
      dlg.querySelector('[name="studio-all-bookings"]'),
      null,
      "viewer dialog omits Admin Google Sheets panel",
    );
    const pickerValues = new Set(
      [...dlg.querySelectorAll('input[name="print-col"]')].map((x) => x.value),
    );
    for (const hid of ["code", "phone", "email", "section"]) {
      assert.equal(pickerValues.has(hid), false, `hidden column ${hid} absent from picker`);
    }

    dom.window.print = () => {};
    p.click('[name="studio-print"]');
    const printedText = p.$(".print-sheet").textContent;
    for (const leak of ["4230901", "01099998888", "secret@example.com", "4C-O3"]) {
      assert.equal(printedText.includes(leak), false, `hidden value ${leak} never printed`);
    }
    dom.window.dispatchEvent(new dom.window.Event("afterprint"));

    // Export Excel through viewer Print Studio -> valid PK ZIP with zero hidden PII.
    let xlsxBlob = null;
    const origClick = dom.window.HTMLAnchorElement.prototype.click;
    dom.window.HTMLAnchorElement.prototype.click = () => {};
    dom.window.URL.createObjectURL = (blob) => {
      xlsxBlob = blob;
      return "blob:viewer-xlsx";
    };
    dom.window.URL.revokeObjectURL = () => {};
    p.click('[name="print"]');
    p.click('[name="studio-xlsx"]');
    dom.window.HTMLAnchorElement.prototype.click = origClick;
    assert.ok(xlsxBlob, "viewer Export Excel created a Blob");
    const xlsxBytes = await new Promise((res, rej) => {
      const r = new dom.window.FileReader();
      r.addEventListener("load", () => res(new Uint8Array(r.result)));
      r.addEventListener("error", () => rej(r.error));
      r.readAsArrayBuffer(xlsxBlob);
    });
    assert.deepEqual(Array.from(xlsxBytes.slice(0, 4)), [0x50, 0x4b, 0x03, 0x04]);
    const rawText = new TextDecoder().decode(xlsxBytes);
    for (const leak of ["4230901", "01099998888", "secret@example.com", "4C-O3"]) {
      assert.equal(rawText.includes(leak), false, `hidden value ${leak} never in viewer .xlsx`);
    }
    assert.ok(rawText.includes("Hidden Guard"), "allowed project title exported");
  },
);

test(
  "Instructor link: category optgroups in form picker, live filtered count with Clear filters, " +
    "and refused access key retention (Rule #2)",
  async () => {
    const w = boot();
    const db = w.make("reservation", "DB Seminar", { category: "Database", slots });
    w.make("team_registration", "HW Projects", { category: "Hardware" });
    bookings(w, db);

    // Refused access key stays in #access-key with aria-invalid="true" (Rule #2).
    const made = w.admin({
      action: "admin.clients.create",
      name: "Dr. Sara",
      forms: ["*"],
      withKey: true,
    });
    const gate = await openViewer(w, made.token);
    gate.type("#access-key", "999999");
    gate.submitForm();
    await settle(8);
    assert.equal(gate.$("#access-key").value, "999999", "refused access key stays in input");
    assert.equal(gate.$("#access-key").getAttribute("aria-invalid"), "true");
    assert.ok(gate.$(".field.has-error"));

    // Unlocking opens the viewer with <optgroup> category grouping in the Form picker.
    gate.type("#access-key", made.accessKey);
    gate.submitForm();
    await settle(10);
    const picker = gate.$('select[aria-label="Form"]');
    assert.deepEqual(
      [...picker.querySelectorAll("optgroup")].map((g) => g.label),
      ["Database", "Hardware"],
      "Form picker groups forms by category when two or more categories exist",
    );

    // Live filtered count and Clear filters recovery action.
    gate.click('[data-mode="all"]');
    assert.equal(gate.$(".toolbar-count").hidden, true, "count hidden when unfiltered");
    gate.type('[name="search"]', "Later");
    assert.equal(gate.$(".toolbar-count").hidden, false);
    assert.equal(gate.$(".toolbar-count").textContent, "1 of 3");
    gate.type('[name="search"]', "no-match-anywhere");
    assert.equal(gate.$(".toolbar-count").textContent, "0 of 3");
    assert.ok(gate.$('[name="clear-filters"]'), "filtered-empty offers Clear filters");
    gate.click('[name="clear-filters"]');
    assert.equal(gate.$('[name="search"]').value, "");
    assert.equal(gate.$(".toolbar-count").hidden, true);
    assert.equal(gate.$$("tbody tr").length, 3);
  },
);
