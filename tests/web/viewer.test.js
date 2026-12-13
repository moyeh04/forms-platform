const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld } = require("../harness/appsscript-mock.js");
const { openPage, helpers, settle } = require("../harness/dom.js");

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

test("Instructor link: opens on today, with the columns the admin chose", async () => {
  const w = boot();
  const f = w.make("reservation", "Seminar", { slots });
  bookings(w, f);
  const p = await openViewer(w, w.client({ hiddenColumns: ["phone", "email"] }));
  assert.equal(p.$("h1").textContent, "Seminar");
  assert.equal(p.$('[data-mode="today"]').getAttribute("aria-pressed"), "true");
  assert.equal(p.$$(".block").length, 1);
  assert.deepEqual(
    p
      .$$("tbody td.mono")
      .filter((c) => /\d:\d\d (?:AM|PM) - /.test(c.textContent))
      .map((c) => c.textContent),
    ["12:30 PM - 12:50 PM", "12:55 PM - 1:15 PM"],
  );
  const headers = new Set(p.$$("thead th").map((t) => t.textContent));
  assert.ok(headers.has("Team leader") && headers.has("Code"));
  assert.equal(headers.has("Phone"), false, "hidden columns never reach the page");
  assert.equal(p.text().includes("01012345678"), false);
});

test("Instructor link: switch to a day or to everything, and search", async () => {
  const w = boot();
  const f = w.make("reservation", "Seminar", { slots });
  bookings(w, f);
  const p = await openViewer(w, w.client());
  p.click('[data-mode="all"]');
  await settle(8);
  assert.equal(p.$$(".block").length, 2);
  assert.deepEqual(
    p.$$(".block").map((b) => (b.classList.contains("tint-a") ? "a" : "b")),
    ["a", "b"],
  );
  p.click('[data-mode="day"]');
  await settle(8);
  const sel = p.$$("select").find((s) => [...s.options].some((o) => o.value === "week-11-tuesday"));
  sel.value = "week-11-tuesday";
  p.fire(sel, "change");
  await settle(8);
  assert.equal(p.$$(".block").length, 1);
  assert.ok(p.text().includes("Later"));
  p.click('[data-mode="all"]');
  await settle(8);
  p.type('[name="search"]', "second");
  assert.equal(p.$$("tbody tr").length, 1);
});

test(
  "Instructor link: reservation teammate names " + "are displayed only when collection is enabled",
  async () => {
    const w = boot();
    const f = w.make("reservation", "Seminar", {
      slots: {
        days: [{ label: "Sunday", date: "2027-11-14", times: ["12:30 - 12:50"] }],
        capacity: 1,
      },
    });
    w.api({
      action: "submit",
      slug: f.slug,
      data: person({
        title: "Solo",
        slot: { day: "sunday", time: "12:30 - 12:50" },
      }),
    });
    const reader = await openViewer(w, w.client(), `&f=${f.slug}`);
    assert.equal(
      reader.$$(".mini thead th").some((th) => th.textContent === "Teammates"),
      false,
    );
    reader.click('[data-mode="all"]');
    await settle(8);

    const form = w.admin({ action: "admin.forms.get", id: f.id }).form;
    form.slots.capacity = 2;
    w.admin({
      action: "admin.forms.update",
      id: f.id,
      patch: {
        slots: form.slots,
        fields: form.fields.map((field) =>
          field.role === "members" ? { ...field, enabled: true } : field,
        ),
      },
    });
    w.api({
      action: "submit",
      slug: f.slug,
      data: person({
        leader_code: "4230010",
        title: "Team",
        slot: { day: "sunday", time: "12:30 - 12:50" },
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
    const updated = await openViewer(
      w,
      reader.win.location.search.match(/[?&]t=([^&]+)/)[1],
      `&f=${f.slug}`,
    );
    assert.ok(updated.$$(".mini thead th").some((th) => th.textContent === "Teammates"));
    updated.click('[data-mode="all"]');
    await settle(8);
    assert.ok(updated.text().includes("سارة خالد حسن علي"));
  },
);

test(
  "Instructor link: teams are tinted blocks with a star and a linked " +
    "task, and hidden columns vanish",
  async () => {
    const w = boot();
    const f = w.make("task_submission", "Tasks");
    const link = `https://docs.google.com/presentation/d/${ID("a")}/edit`;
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
      slug: f.slug,
      data: person({
        team_size: "2",
        title: "Alpha",
        link,
        members: [m("سارة خالد حسن علي", "4230002")],
      }),
    });
    w.api({
      action: "submit",
      slug: f.slug,
      data: person({
        team_size: "1",
        leader_code: "4230010",
        title: "Beta",
        link: link.replace("aaa", "bbb"),
        members: [],
      }),
    });
    const p = await openViewer(w, w.client({ hiddenColumns: ["phone"] }));
    const blocks = p.$$(".block");
    assert.equal(blocks.length, 2);
    assert.ok(blocks[0].classList.contains("tint-a") && blocks[1].classList.contains("tint-b"));
    assert.equal(blocks[0].querySelectorAll("tbody tr").length, 2);
    assert.ok(blocks[0].querySelector("tr.leader .icon-star"));
    assert.equal(blocks[0].querySelector(".block-side a").getAttribute("href"), link);
    assert.ok(blocks[0].querySelectorAll(".mini thead th")[2].textContent.includes("Section"));
    assert.equal(p.text().includes("01112345678"), false);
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
  "Instructor link: WhatsApp metadata shows " + "the batch year without subject or semester",
  async () => {
    const w = boot();
    const f = w.make("whatsapp_registration", "Groups", {
      batchYear: "2029/2030",
    });
    const page = await openViewer(w, w.client(), `&f=${f.slug}`);
    assert.equal(page.$("h1").textContent, "Groups");
    assert.deepEqual(
      [...page.$$(".admin-bar .tag-sm")].map((tag) => tag.textContent),
      ["Batch 2029/2030"],
    );
  },
);

test("Instructor link: reviewers can mark steps, read-only links only see them", async () => {
  const w = boot();
  const f = w.make("whatsapp_registration", "Groups");
  w.api({
    action: "submit",
    slug: f.slug,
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
  const ro = await openViewer(w, w.client());
  assert.equal(ro.$$("tbody select").length, 0);
  assert.ok(ro.text().includes("Timetable check"));

  const rv = await openViewer(w, w.client({ canReview: true }));
  const sel = rv.$('tbody select[aria-label="Timetable check"]');
  sel.value = "approved";
  rv.fire(sel, "change");
  await settle(8);
  assert.equal(
    w.admin({ action: "admin.submissions", slug: f.slug }).submissions[0].review.schedule,
    "approved",
  );
});

test("Instructor link: invalid, missing, and turned-off links explain themselves", async () => {
  const w = boot();
  w.make("reservation", "Seminar", { slots });
  const bad = await openViewer(w, "not-a-real-token");
  assert.ok(bad.text().includes("This link is not valid"));
  const none = await openPage("viewer.html", w, { query: "" });
  await none.window.App.viewer.start();
  await settle(4);
  assert.ok(none.window.document.body.textContent.includes("missing its access code"));

  const made = w.admin({
    action: "admin.clients.create",
    name: "Temp",
    forms: ["*"],
    withKey: false,
  });
  w.admin({
    action: "admin.clients.update",
    id: made.client.id,
    patch: { active: false },
  });
  const off = await openViewer(w, made.token);
  assert.ok(off.text().includes("turned off"));
});

test("Instructor link: only the forms shared with the client are listed", async () => {
  const w = boot();
  const a = w.make("reservation", "Seminar A", { slots });
  const b = w.make("reservation", "Seminar B", { slots });
  const p = await openViewer(w, w.client({ forms: [b.slug] }));
  assert.equal(p.$("h1").textContent, "Seminar B");
  assert.equal(
    p.$$("select").some((s) => [...s.options].some((o) => o.value === a.slug)),
    false,
  );
});

test(
  "Instructor link: each member value names " + "its column and the phone is a call link",
  async () => {
    const w = boot();
    const f = w.make("team_registration", "Teams");
    w.api({
      action: "submit",
      slug: f.slug,
      data: person({ title: "Library", team_size: "1", members: [] }),
    });
    const p = await openViewer(w, w.client());
    const labels = p
      .$$(".team-card tbody tr:first-child td[data-label]")
      .map((c) => c.dataset.label);
    assert.deepEqual(
      labels,
      ["Section", "Code", "Phone"],
      "the phone layout prints these in place of the table head",
    );
    assert.equal(p.$(".team-card td.tel a").getAttribute("href"), "tel:01012345678");
  },
);

test(
  "Teams: a card shows the number the team was " + "given, with a gap where a team cancelled",
  async () => {
    const w = boot();
    const f = w.make("team_registration", "Projects", {
      rules: { teamSize: { min: 1, max: 3 } },
    });
    ["Alpha", "Beta", "Gamma"].forEach((title, i) => {
      w.advanceDays(0.01);
      w.api({
        action: "submit",
        slug: f.slug,
        data: person({ team_size: "1", leader_code: "423000" + (i + 1), title }),
      });
    });
    const beta = w.admin({ action: "admin.submissions", slug: f.slug }).submissions[1];
    w.admin({
      action: "admin.submission.delete",
      slug: f.slug,
      submissionId: beta.id,
    });
    const p = await openViewer(w, w.client());
    assert.deepEqual(
      p.$$(".team-no").map((n) => n.textContent),
      ["Team 1", "Team 3"],
    );
  },
);

test(
  "Instructor link: the key screen says what the page is, and " +
    "switching the theme keeps the typed key",
  async () => {
    const w = boot();
    w.make("team_registration", "Projects");
    const made = w.admin({
      action: "admin.clients.create",
      name: "Dr. Ahmed",
      forms: ["*"],
      withKey: true,
    });
    const p = await openViewer(w, made.token);
    assert.ok(p.$("#access-key"), "the link asks for its key");
    assert.equal(p.$(".login-top .tool-label").textContent, "Instructor view");
    assert.ok(p.text().includes("a private page for an instructor"));
    assert.ok(!p.text().includes("Dr. Ahmed"), "the name of the link is not shown before the key");
    p.type("#access-key", "12");
    p.click('[name="theme"]');
    assert.equal(p.win.document.documentElement.getAttribute("data-theme"), "dark");
    assert.equal(p.$("#access-key").value, "12");
    p.type("#access-key", made.accessKey);
    p.submitForm();
    await settle(10);
    assert.ok(p.text().includes("Viewing as Dr. Ahmed"));
    assert.ok(p.$('.admin-bar [name="theme"]'), "the same switch after the link opens");
  },
);

test(
  "Instructor link: Today, By day, and All filter locally with zero extra " +
    "network calls and Arabic-normalized search",
  async (t) => {
    const w = boot();
    const f = w.make("reservation", "Seminar", { slots });
    bookings(w, f);
    const token = w.client();
    const dom = await openPage("viewer.html", w, { query: `?t=${token}` });
    t.after(() => dom.window.close());
    const actions = [];
    dom.window.fetch = async (_url, opts) => {
      const body = JSON.parse(opts.body);
      actions.push(body.action);
      if (body.action === "viewer.open") {
        const me = w.api({ action: "viewer.me", token: body.token });
        const slug = body.slug || me.forms[0].slug;
        const data = w.api({ action: "viewer.data", token: body.token, slug, mode: "all" });
        return {
          json: async () => ({ ok: true, client: me.client, forms: me.forms, slug, data }),
        };
      }
      return { json: async () => w.api(body) };
    };
    await dom.window.App.viewer.start();
    await settle(8);
    const p = helpers(dom.window);
    assert.deepEqual(actions, ["viewer.open"], "boots in one viewer.open request when supported");
    assert.equal(p.$('[data-mode="today"]').getAttribute("aria-pressed"), "true");
    assert.equal(p.$$(".block").length, 1);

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
    assert.equal(p.$$(".block").length, 1);
    assert.equal(p.$("header.admin-bar"), bar, "mode and day toggles keep header mounted");
    assert.equal(p.$('[name="search"]'), search, "mode and day toggles keep search mounted");
    assert.equal(actions.length, 1, "Today, By day, and All make zero network requests");

    p.click('[data-mode="all"]');
    p.type('[name="search"]', "احمد");
    assert.equal(p.$$("tbody tr").length, 3, "Arabic search matches without hamza");
    p.type('[name="search"]', "٤٢٣٠٠٠٣");
    assert.equal(p.$$("tbody tr").length, 1, "Arabic-Indic digits match Latin codes");
  },
);

test("Instructor link: rapid form switches discard stale out-of-order responses", async (t) => {
  const w = boot();
  const a = w.make("team_registration", "Alpha Form");
  const b = w.make("team_registration", "Beta Form");
  const token = w.client();
  const dom = await openPage("viewer.html", w, { query: `?t=${token}&f=${a.slug}` });
  t.after(() => dom.window.close());
  await dom.window.App.viewer.start();
  await settle(8);
  const p = helpers(dom.window);
  assert.equal(p.$("h1").textContent, "Alpha Form");

  // Clear cached data for both forms so both switches hit the network out of order.
  dom.window.App.viewer.state.allData = {};
  dom.window.App.readCache.clear();
  let releaseBeta;
  const betaGate = new Promise((r) => {
    releaseBeta = r;
  });
  dom.window.fetch = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    if (body.action === "viewer.data" && body.slug === b.slug) await betaGate;
    return { json: async () => w.api(body) };
  };

  const formSel = p.$('select[aria-label="Form"]');
  formSel.value = b.slug;
  p.fire(formSel, "change");
  formSel.value = a.slug;
  p.fire(formSel, "change");
  await settle(6);
  assert.equal(p.$("h1").textContent, "Alpha Form");
  releaseBeta();
  await settle(6);
  assert.equal(p.$("h1").textContent, "Alpha Form", "stale response never overwrites newer switch");
});

test(
  "Instructor link: cached form switch invalidates pending in-flight switch " +
    "via loadSeq and reindexes progress notes",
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

    // Keep Alpha cached in S.allData[a.slug], switch to Beta (in-flight), then back to Alpha.
    let releaseBeta;
    const betaGate = new Promise((r) => {
      releaseBeta = r;
    });
    const origFetch = dom.window.fetch;
    dom.window.fetch = async (url, opts) => {
      const body = JSON.parse(opts.body);
      if (body.action === "viewer.data" && body.slug === b.slug) await betaGate;
      return origFetch(url, opts);
    };
    const formSel = p.$('select[aria-label="Form"]');
    formSel.value = b.slug;
    p.fire(formSel, "change");
    formSel.value = a.slug;
    p.fire(formSel, "change");
    await settle(4);
    assert.equal(p.$("h1").textContent, "Alpha Form");
    releaseBeta();
    await settle(6);
    assert.equal(
      p.$("h1").textContent,
      "Alpha Form",
      "cache-hit switch back to Alpha increments loadSeq and discards slow Beta response",
    );

    // Marking a progress note reindexes the team so search matches the new note immediately.
    const bar = p.$("header.admin-bar");
    const search = p.$('[name="search"]');
    p.click('[name="view-progress"]');
    await settle(4);
    assert.equal(p.$("header.admin-bar"), bar, "Teams/Progress switch keeps header mounted");
    assert.equal(p.$('[name="search"]'), search, "Teams/Progress switch keeps search mounted");
    p.click('[name="cell-1-m_1"]');
    await settle(2);
    p.type('.mark-box [name="teamNote"]', "UniqueRemark42");
    p.click('.mark-box [name="save-teamNote"]');
    await settle(10);
    p.click('[name="mark-done"]');
    p.click('[name="view-teams"]');
    await settle(4);
    p.type('[name="search"]', "UniqueRemark42");
    assert.equal(p.$$(".team-card").length, 1, "reindexed team matches newly saved progress note");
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

    // Revoking the link and clicking Refresh must evict cached state and render closedView.
    w.admin({ action: "admin.clients.update", id: made.client.id, patch: { active: false } });
    p.click('[name="refresh"]');
    await settle(8);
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
  assert.ok(
    p.$(".print-sheet .marks-print").textContent.includes("13"),
    "viewer print sheet reflects Load latest marks after Cancel",
  );
});
