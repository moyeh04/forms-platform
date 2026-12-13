const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld } = require("../../../../harness/appsscript-mock.js");

const ID = (c) => c.repeat(33);

function boot() {
  const w = createWorld({ now: Date.parse("2027-11-14T09:00:00Z") });
  w.call("setup");
  w.call("setAdminPin", "4321");
  w.admin = (b) => w.api({ ...b, admin: { pin: "4321" } });
  const mk = (type, title, patch = {}) => {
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
  w.res = mk("reservation", "Seminar", {
    slots: {
      days: [
        {
          label: "Week 11 - Sunday",
          date: "2027-11-14",
          times: ["12:30 - 12:50", "12:55 - 13:15"],
        },
        {
          label: "Week 11 - Tuesday",
          date: "2027-11-16",
          times: ["12:30 - 12:50"],
        },
      ],
      capacity: 1,
    },
  });
  w.team = mk("task_submission", "Tasks");
  w.wa = mk("whatsapp_registration", "Group A and B");
  const sized = (d) => ({
    team_size: String((d.members || []).length + 1),
    ...d,
  });
  const person = (o) =>
    sized({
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
  const book = (code, day, time, title) =>
    w.api({
      action: "submit",
      slug: w.res.slug,
      data: person({ leader_code: code, title, slot: { day, time } }),
    });
  book("4230001", "week-11-sunday", "12:55 - 13:15", "Second");
  book("4230002", "week-11-sunday", "12:30 - 12:50", "First");
  book("4230003", "week-11-tuesday", "12:30 - 12:50", "Later");
  w.api({
    action: "submit",
    slug: w.team.slug,
    data: person({
      title: "Normalization",
      link: `https://docs.google.com/presentation/d/${ID("a")}/edit`,
      members: [
        {
          name: "سارة خالد حسن علي",
          phone: "01112345678",
          code: "4230009",
          level: "صفر / الأولى",
          curriculum: "2020",
          section: "4C-TH1",
        },
      ],
    }),
  });
  w.api({
    action: "submit",
    slug: w.wa.slug,
    data: {
      email: "a@b.com",
      name: "أحمد محمد محمود أحمد",
      phone: "01012345678",
      code: "4230001",
      level: "صفر / الأولى",
      major: "حاسبات",
      group: "A",
      section: "21",
      schedule: `https://drive.google.com/file/d/${ID("w")}/view`,
    },
  });
  w.client = (o = {}) =>
    w.admin({
      action: "admin.clients.create",
      name: "Dr. Hassan",
      forms: [w.res.slug],
      withKey: false,
      ...o,
    });
  w.data = (token, slug, extra = {}) => w.api({ action: "viewer.data", token, slug, ...extra });
  return w;
}

test("Viewer: lists only the forms the link allows, never drafts", () => {
  const w = boot();
  const draft = w.admin({
    action: "admin.forms.create",
    type: "reservation",
    title: "Draft one",
    term: "",
  }).form;
  const one = w.client();
  const names = w.api({ action: "viewer.me", token: one.token }).forms.map((f) => f.slug);
  assert.deepEqual(names, [w.res.slug]);
  const all = w.client({ name: "Everything", forms: ["*"] });
  const slugs = w.api({ action: "viewer.me", token: all.token }).forms.map((f) => f.slug);
  assert.equal(slugs.length, 3);
  assert.equal(slugs.includes(draft.slug), false);
});

test("Viewer: unknown, revoked, and regenerated links stop working", () => {
  const w = boot();
  const c = w.client();
  assert.equal(w.api({ action: "viewer.me", token: "nope" }).error.code, "bad_token");
  w.admin({
    action: "admin.clients.update",
    id: c.client.id,
    patch: { active: false },
  });
  assert.equal(w.api({ action: "viewer.me", token: c.token }).error.code, "revoked");
  const fresh = w.admin({
    action: "admin.clients.regenerate",
    id: c.client.id,
  });
  assert.equal(w.api({ action: "viewer.me", token: c.token }).error.code, "bad_token");
  assert.equal(w.api({ action: "viewer.me", token: fresh.token }).ok, true);
  assert.equal(w.admin({ action: "admin.clients.remove", id: c.client.id }).removed, true);
  assert.equal(w.api({ action: "viewer.me", token: fresh.token }).error.code, "bad_token");
});

test("Viewer: a link cannot open a form it was not given", () => {
  const w = boot();
  const c = w.client();
  assert.equal(w.data(c.token, w.team.slug).error.code, "forbidden");
});

test("Reservations: teammate names appear only when collecting teammates", () => {
  const w = boot();
  const client = w.client();
  const hidden = w.data(client.token, w.res.slug, { mode: "all" });
  assert.equal(
    hidden.columns.some((column) => column.id === "members"),
    false,
  );

  const form = w.admin({ action: "admin.forms.get", id: w.res.id }).form;
  form.slots.capacity = 2;
  w.admin({
    action: "admin.forms.update",
    id: w.res.id,
    patch: {
      slots: form.slots,
      fields: form.fields.map((field) =>
        field.role === "members" ? { ...field, enabled: true, required: true } : field,
      ),
    },
  });
  w.api({
    action: "submit",
    slug: w.res.slug,
    data: {
      email: "a@b.com",
      leader_name: "أحمد محمد محمود أحمد",
      leader_code: "4230010",
      phone: "01012345678",
      major: "حاسبات",
      level: "صفر / الأولى",
      section: "4C-TH1",
      curriculum: "2020",
      title: "Team project",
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
    },
  });
  const visible = w.data(client.token, w.res.slug, { mode: "all" });
  assert.equal(
    visible.columns.some((column) => column.id === "members"),
    true,
  );
  assert.ok(visible.rows.some((row) => row.members === "سارة خالد حسن علي"));

  w.admin({
    action: "admin.forms.update",
    id: w.res.id,
    patch: {
      fields: form.fields.map((field) =>
        field.role === "members" ? { ...field, enabled: false } : field,
      ),
    },
  });
  const disabled = w.data(client.token, w.res.slug, { mode: "all" });
  assert.equal(
    disabled.columns.some((column) => column.id === "members"),
    false,
  );
  assert.equal(JSON.stringify(disabled).includes("سارة خالد حسن علي"), false);
});

test("Reservations: today, by day, and all, in timetable order", () => {
  const w = boot();
  const c = w.client();
  const titles = (r) => r.rows.map((x) => x.title);
  assert.deepEqual(titles(w.data(c.token, w.res.slug, { mode: "all" })), [
    "First",
    "Second",
    "Later",
  ]);
  assert.deepEqual(titles(w.data(c.token, w.res.slug, { mode: "today" })), ["First", "Second"]);
  assert.deepEqual(titles(w.data(c.token, w.res.slug, { mode: "day", dayId: "week-11-tuesday" })), [
    "Later",
  ]);
  w.setNow("2027-11-16T09:00:00Z");
  assert.deepEqual(titles(w.data(c.token, w.res.slug, { mode: "today" })), ["Later"]);
  const r = w.data(c.token, w.res.slug);
  assert.equal(r.days.length, 2);
  assert.equal(r.today, "2027-11-16");
});

test("Hidden columns are removed on the server, not just in the page", () => {
  const w = boot();
  const c = w.client({ hiddenColumns: ["phone", "email"] });
  const r = w.data(c.token, w.res.slug);
  assert.equal(
    r.columns.some((x) => x.id === "phone"),
    false,
  );
  const text = JSON.stringify(r);
  assert.equal(text.includes("01012345678"), false);
  assert.equal(text.includes("a@b.com"), false);
  assert.ok(text.includes("4230002"));
});

test("Teams: groups with members, linked task, and hidden phone", () => {
  const w = boot();
  const c = w.client({ forms: [w.team.slug], hiddenColumns: ["phone"] });
  const r = w.data(c.token, w.team.slug);
  assert.equal(r.kind, "team");
  assert.equal(r.groups.length, 1);
  assert.equal(r.groups[0].title, "Normalization");
  assert.equal(r.groups[0].members.length, 2);
  assert.equal(r.groups[0].members[0].leader, true);
  assert.equal(JSON.stringify(r).includes("01112345678"), false);
});

test("Review: only links that may review can change a step", () => {
  const w = boot();
  const readonly = w.client({ forms: [w.wa.slug] });
  const rows = w.data(readonly.token, w.wa.slug).rows;
  const call = (token, status) =>
    w.api({
      action: "viewer.review",
      token,
      slug: w.wa.slug,
      submissionId: rows[0].id,
      stepId: "schedule",
      status,
    });
  assert.equal(call(readonly.token, "approved").error.code, "forbidden");
  const reviewer = w.client({
    name: "TA",
    forms: [w.wa.slug],
    canReview: true,
  });
  assert.equal(call(reviewer.token, "approved").ok, true);
  assert.equal(w.data(reviewer.token, w.wa.slug).rows[0].review.schedule, "approved");
  assert.equal(w.data(reviewer.token, w.wa.slug).steps.length, 2);
});

test("Viewer: repeated bad tokens are throttled", () => {
  const w = boot();
  for (let i = 0; i < 30; i++) w.api({ action: "viewer.me", token: "x" + i });
  assert.equal(w.api({ action: "viewer.me", token: "again" }).error.code, "too_many_attempts");
});

test("Viewer: bad tokens sent at the same time are counted one by one", () => {
  const w = boot();
  const made = w.client({});
  for (let i = 0; i < 29; i++) w.api({ action: "viewer.me", token: "x" + i });
  // Another request fills the count just as this one is checked.
  w.beforeLock = () => w.api({ action: "viewer.me", token: "late" });
  assert.equal(w.api({ action: "viewer.me", token: made.token }).error?.code, "too_many_attempts");
});

test("Viewer key: keys sent at the same time are counted one by one", () => {
  const w = boot();
  const made = w.client({ withKey: true });
  const wrong = made.accessKey === "000000" ? "111111" : "000000";
  const me = (accessKey) => w.api({ action: "viewer.me", token: made.token, accessKey });
  for (let i = 0; i < 4; i++) me(wrong);
  // Another request fills the count just as this one is checked.
  w.beforeLock = () => me(wrong);
  assert.equal(me(made.accessKey).error?.code, "key_locked");
});

test("Viewer: revocation or key rotation right before lock entry takes effect", () => {
  const w = boot();
  const made = w.client({ withKey: true });
  const id = w.admin({ action: "admin.clients.list" }).clients[0].id;
  w.beforeLock = () => w.admin({ action: "admin.clients.update", id, patch: { active: false } });
  assert.equal(
    w.api({ action: "viewer.me", token: made.token, accessKey: made.accessKey }).error?.code,
    "revoked",
  );

  w.admin({ action: "admin.clients.update", id, patch: { active: true } });
  w.beforeLock = () => w.admin({ action: "admin.clients.key", id });
  assert.equal(
    w.api({ action: "viewer.me", token: made.token, accessKey: made.accessKey }).error?.code,
    "bad_access_key",
  );
});

test(
  "Viewer key: wrong keys lock the link for a while, and a link made " +
    "before keys opens as before",
  () => {
    const w = boot();
    const made = w.client({ withKey: true });
    assert.match(made.accessKey, /^\d{6}$/);
    assert.equal(w.admin({ action: "admin.clients.list" }).clients[0].hasKey, true);
    for (let i = 0; i < 5; i++)
      assert.equal(
        w.api({
          action: "viewer.me",
          token: made.token,
          accessKey: "000000" === made.accessKey ? "111111" : "000000",
        }).error.code,
        "bad_access_key",
      );
    assert.equal(
      w.api({
        action: "viewer.me",
        token: made.token,
        accessKey: made.accessKey,
      }).error.code,
      "key_locked",
      "even the right key waits after five wrong ones",
    );
    const again = w.admin({
      action: "admin.clients.key",
      id: made.client.id,
      on: true,
    });
    assert.equal(
      w.api({
        action: "viewer.me",
        token: made.token,
        accessKey: again.accessKey,
      }).ok,
      true,
      "a new key also lifts the lock",
    );
    const rows = w.registry.getSheetByName("Clients").rows();
    assert.equal(rows[0][8], "keyHash", "the column gets its header");
    assert.equal(
      rows.flat().join("|").includes(again.accessKey),
      false,
      "the key itself is never stored",
    );
    const old = w.client({ withKey: false });
    assert.equal(old.accessKey, "");
    assert.equal(w.api({ action: "viewer.me", token: old.token }).ok, true);
  },
);

test(
  "Viewer key: the admin can read a lost key again, and a link made " +
    "before sealed keys says to make a new one",
  () => {
    const w = boot();
    const made = w.client({ withKey: true });
    const listed = w.admin({ action: "admin.clients.list" }).clients[0];
    assert.equal(listed.keyKnown, true);
    assert.equal(
      w.admin({ action: "admin.clients.showKey", id: made.client.id }).accessKey,
      made.accessKey,
    );
    const fresh = w.admin({
      action: "admin.clients.key",
      id: made.client.id,
      on: true,
    });
    assert.equal(
      w.admin({ action: "admin.clients.showKey", id: made.client.id }).accessKey,
      fresh.accessKey,
      "a new key replaces the one shown",
    );
    const sheet = w.registry.getSheetByName("Clients");
    assert.equal(sheet.rows()[0][9], "keySeal");
    sheet.getRange(2, 10).setValue(""); // a key given before keys were sealed
    assert.equal(w.admin({ action: "admin.clients.list" }).clients[0].keyKnown, false);
    assert.equal(
      w.admin({ action: "admin.clients.showKey", id: made.client.id }).error.code,
      "key_unknown",
    );
    const plain = w.client();
    assert.equal(
      w.admin({ action: "admin.clients.showKey", id: plain.client.id }).error.code,
      "no_key",
    );
  },
);

test(
  "Viewer link end: a link stops on its end " + "date and opens again when the admin moves it",
  () => {
    const w = boot();
    const made = w.client({ expires: "2027-11-20T21:59:00Z" });
    assert.equal(made.client.expires, "2027-11-20T21:59:00.000Z");
    assert.equal(w.api({ action: "viewer.me", token: made.token }).ok, true);
    w.setNow("2027-11-21T08:00:00Z");
    const shut = w.api({ action: "viewer.me", token: made.token });
    assert.equal(shut.error.code, "link_expired");
    assert.match(shut.error.message, /2027-11-20/);
    assert.equal(w.admin({ action: "admin.clients.list" }).clients[0].expired, true);
    w.admin({
      action: "admin.clients.update",
      id: made.client.id,
      patch: { expires: "2027-12-31T21:59:00Z" },
    });
    assert.equal(w.api({ action: "viewer.me", token: made.token }).ok, true);
    w.admin({
      action: "admin.clients.update",
      id: made.client.id,
      patch: { expires: "" },
    });
    w.setNow("2030-01-01T00:00:00Z");
    assert.equal(
      w.api({ action: "viewer.me", token: made.token }).ok,
      true,
      "no end date means it never ends",
    );
    assert.equal(
      w.admin({
        action: "admin.clients.update",
        id: made.client.id,
        patch: { expires: "soon" },
      }).error.code,
      "bad_date",
    );
  },
);

test(
  "Teams: a small team carries its level for the instructor, unless " +
    "the link does not show the warnings",
  () => {
    const w = boot();
    const c = w.client({ forms: [w.team.slug] });
    const plain = w.data(c.token, w.team.slug);
    assert.deepEqual(plain.sizeAlerts, []);
    assert.equal("alert" in plain.groups[0], false);
    const set = (sizeAlerts) =>
      w.admin({
        action: "admin.forms.update",
        id: w.team.id,
        patch: { rules: { sizeAlerts } },
      });
    set({ critical: { on: true, below: 2 }, warning: { on: true, below: 4 } });
    const r = w.data(c.token, w.team.slug);
    assert.deepEqual(r.sizeAlerts, [
      { level: "critical", below: 2 },
      { level: "warning", below: 4 },
    ]);
    assert.equal(r.groups[0].members.length, 2);
    assert.equal(r.groups[0].alert, "warning");
    const hidden = w.data(
      w.client({
        forms: [w.team.slug],
        hiddenColumns: ["name", "section", "code", "phone"],
      }).token,
      w.team.slug,
    );
    assert.equal(hidden.groups[0].alert, "warning", "hidden columns do not change the count");
    assert.equal(c.client.showSizeAlerts, true, "a link shows the warnings unless told otherwise");
    w.admin({
      action: "admin.clients.update",
      id: c.client.id,
      patch: { showSizeAlerts: false },
    });
    assert.equal(
      w.admin({ action: "admin.clients.list" }).clients.find((x) => x.id === c.client.id)
        .showSizeAlerts,
      false,
    );
    const kept = w.data(c.token, w.team.slug);
    assert.deepEqual(kept.sizeAlerts, []);
    assert.equal("alert" in kept.groups[0], false);
  },
);

test("Viewer: viewer.open combines link metadata with default or chosen form data", () => {
  const w = boot();
  const all = w.client({ name: "All Forms", forms: ["*"] });
  const first = w.api({ action: "viewer.open", token: all.token });
  assert.equal(first.ok, true);
  assert.equal(first.client.name, "All Forms");
  assert.equal(first.forms.length, 3);
  assert.equal(first.slug, first.forms[0].slug);
  assert.equal(first.data.form.slug, first.slug);
  assert.equal(first.data.rows.length, 3);

  const chosen = w.api({ action: "viewer.open", token: all.token, slug: w.team.slug });
  assert.equal(chosen.ok, true);
  assert.equal(chosen.slug, w.team.slug);
  assert.equal(chosen.data.kind, "team");
  assert.equal(chosen.data.groups.length, 1);

  const empty = w.client({ name: "Empty Link", forms: [] });
  const none = w.api({ action: "viewer.open", token: empty.token });
  assert.equal(none.ok, true);
  assert.deepEqual(none.forms, []);
  assert.equal(none.slug, "");
  assert.equal(none.data, null);

  assert.equal(
    w.api({ action: "viewer.open", token: empty.token, slug: w.team.slug }).error.code,
    "forbidden",
  );
  assert.equal(
    w.api({ action: "viewer.open", token: all.token, slug: "no-such-form" }).error.code,
    "form_not_found",
  );
});

test("Viewer: mode auto selects today on a matching reservation day and all otherwise", () => {
  const w = boot();
  const c = w.client({ forms: [w.res.slug, w.team.slug] });

  // Today (2027-11-14) matches Week 11 - Sunday.
  const onDay = w.data(c.token, w.res.slug, { mode: "auto" });
  assert.equal(onDay.resolvedMode, "today");
  assert.deepEqual(
    onDay.rows.map((r) => r.title),
    ["First", "Second"],
  );

  // Move to a day with no scheduled bookings.
  w.setNow("2027-11-15T09:00:00Z");
  const offDay = w.data(c.token, w.res.slug, { mode: "auto" });
  assert.equal(offDay.resolvedMode, "all");
  assert.deepEqual(
    offDay.rows.map((r) => r.title),
    ["First", "Second", "Later"],
  );

  const openAuto = w.api({ action: "viewer.open", token: c.token, mode: "auto" });
  assert.equal(openAuto.ok, true);
  assert.equal(openAuto.data.resolvedMode, "all");

  const teamAuto = w.data(c.token, w.team.slug, { mode: "auto" });
  assert.equal(teamAuto.resolvedMode, "all");
});

test(
  "Viewer: overnight bookings stay visible in today and mode auto after " +
    "midnight with 24h format and overnight metadata",
  () => {
    const w = boot();
    const late = w.admin({
      action: "admin.forms.create",
      type: "reservation",
      title: "Late Seminar",
      term: "Fall 2027",
    }).form;
    w.admin({
      action: "admin.forms.update",
      id: late.id,
      patch: {
        status: "open",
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
      },
    });
    assert.equal(
      w.api({
        action: "submit",
        slug: late.slug,
        data: {
          email: "a@b.com",
          leader_name: "أحمد محمد محمود أحمد",
          leader_code: "4230901",
          phone: "01012345678",
          major: "حاسبات",
          level: "صفر / الأولى",
          section: "4C-TH1",
          curriculum: "2020",
          title: "Night Owl",
          slot: { day: "sunday-14-nov", time: "00:30 - 01:00" },
        },
      }).ok,
      true,
    );
    // 22:15Z on Nov 14 = 00:15 local on Nov 15 (Cairo UTC+2).
    w.setNow("2027-11-14T22:15:00Z");
    const c = w.client({ forms: [late.slug] });
    const res = w.data(c.token, late.slug, { mode: "auto" });
    assert.equal(res.resolvedMode, "today");
    assert.equal(res.slotFormat, "24h");
    assert.equal(res.rows.length, 1);
    assert.equal(res.rows[0].title, "Night Owl");
    assert.equal(res.rows[0].effectiveDate, "2027-11-15");
    assert.equal(res.rows[0].overnight, true);
    assert.equal(res.rows[0].time, "00:30 - 01:00");
  },
);

test(
  "Viewer: hiddenColumns and disabled reservation fields block parent PII, " +
    "titleLink, and teammate leakage",
  () => {
    const w = boot();
    const teams = w.admin({
      action: "admin.forms.create",
      type: "team_registration",
      title: "Senior Teams",
      term: "Fall 2027",
    }).form;
    const tForm = w.admin({ action: "admin.forms.get", id: teams.id }).form;
    tForm.fields.push({
      id: "project_link",
      type: "drive_link",
      role: "link",
      label: { en: "Project link", ar: "رابط المشروع" },
      required: false,
      enabled: true,
    });
    w.admin({
      action: "admin.forms.update",
      id: teams.id,
      patch: { status: "open", fields: tForm.fields },
    });
    const driveUrl = `https://drive.google.com/file/d/${ID("k")}/view`;
    const reg = w.api({
      action: "submit",
      slug: teams.slug,
      data: {
        email: "secret-parent@example.com",
        leader_name: "أحمد محمد محمود أحمد",
        leader_code: "4230777",
        phone: "01099887766",
        major: "حاسبات",
        level: "صفر / الأولى",
        section: "4C-TH1",
        curriculum: "2020",
        team_size: "2",
        title: "Private Project",
        project_link: driveUrl,
        members: [
          {
            name: "سارة خالد حسن علي",
            phone: "01112345678",
            code: "4230778",
            level: "صفر / الأولى",
            curriculum: "2020",
            section: "4C-TH1",
          },
        ],
      },
    });
    const bookForm = w.admin({
      action: "admin.forms.create",
      type: "reservation",
      title: "Private Defense",
      term: "Fall 2027",
    }).form;
    const bFull = w.admin({ action: "admin.forms.get", id: bookForm.id }).form;
    const bFields = bFull.fields.map((f) => {
      if (f.role === "members") return { ...f, enabled: true };
      if (["phone", "email", "level", "section"].includes(f.role || f.id)) {
        return { ...f, enabled: false, required: false };
      }
      return f;
    });
    w.admin({
      action: "admin.forms.update",
      id: bookForm.id,
      patch: {
        status: "open",
        fields: bFields,
        slots: {
          days: [{ label: "Sunday", date: "2027-11-14", times: ["12:30 - 12:50"] }],
          capacity: 1,
        },
        keyBooking: { enabled: true, source: teams.id },
      },
    });
    assert.equal(
      w.api({
        action: "submit",
        slug: bookForm.slug,
        sourceKey: reg.key,
        data: { slot: { day: "sunday", time: "12:30 - 12:50" } },
      }).ok,
      true,
    );

    // Link with access ONLY to the booking form must never receive disabled parent scalar PII.
    const baseClient = w.client({ forms: [bookForm.slug] });
    const baseView = w.data(baseClient.token, bookForm.slug, { mode: "all" });
    assert.equal(baseView.rows[0].titleLink, driveUrl);
    assert.equal(baseView.rows[0].members, "سارة خالد حسن علي");
    assert.equal(baseView.rows[0].phone, "");
    assert.equal(baseView.rows[0].email, "");
    assert.equal(baseView.rows[0].level, "");
    assert.equal(baseView.rows[0].section, "");
    assert.equal(JSON.stringify(baseView).includes("01099887766"), false);
    assert.equal(JSON.stringify(baseView).includes("secret-parent@example.com"), false);

    // hiddenColumns: ["link"] strips titleLink even when title is visible.
    const noLink = w.client({ forms: [bookForm.slug], hiddenColumns: ["link"] });
    const noLinkView = w.data(noLink.token, bookForm.slug, { mode: "all" });
    assert.equal(noLinkView.rows[0].title, "Private Project");
    assert.equal(noLinkView.rows[0].titleLink, undefined);
    assert.equal(JSON.stringify(noLinkView).includes(driveUrl), false);

    // hiddenColumns: ["name"] and ["members"] suppress both members column and row.members.
    for (const col of ["name", "members"]) {
      const c = w.client({ forms: [bookForm.slug], hiddenColumns: [col] });
      const v = w.data(c.token, bookForm.slug, { mode: "all" });
      assert.equal(
        v.columns.some((x) => x.id === "members"),
        false,
        `hiddenColumns [${col}] drops members column`,
      );
      assert.equal(v.rows[0].members, undefined, `hiddenColumns [${col}] drops row.members`);
      assert.equal(JSON.stringify(v).includes("سارة خالد حسن علي"), false);
    }
  },
);
