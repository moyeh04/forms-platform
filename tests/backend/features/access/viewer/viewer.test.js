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
    const f = w.admin({ action: "admin.forms.create", type, title, term: "Fall 2027" }).form;
    w.admin({ action: "admin.forms.update", id: f.id, patch: { status: "open", ...patch } });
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
        { label: "Week 11 - Tuesday", date: "2027-11-16", times: ["12:30 - 12:50"] },
      ],
      capacity: 1,
    },
  });
  w.team = mk("task_submission", "Tasks");
  w.wa = mk("whatsapp_registration", "Group A and B");
  const sized = (d) => ({ team_size: String((d.members || []).length + 1), ...d });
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

test(
  "Viewer: scopes forms, excludes drafts, rejects unauthorized, revoked, " +
    "regenerated, and removed links",
  () => {
    const w = boot();
    const draft = w.admin({
      action: "admin.forms.create",
      type: "reservation",
      title: "Draft one",
      term: "",
    }).form;
    const one = w.client();
    assert.deepEqual(
      w.api({ action: "viewer.me", token: one.token }).forms.map((f) => f.slug),
      [w.res.slug],
    );
    assert.equal(w.data(one.token, w.team.slug).error.code, "forbidden");
    const all = w.client({ name: "Everything", forms: ["*"] });
    const slugs = w.api({ action: "viewer.me", token: all.token }).forms.map((f) => f.slug);
    assert.equal(slugs.length, 3);
    assert.equal(slugs.includes(draft.slug), false);

    assert.equal(w.api({ action: "viewer.me", token: "nope" }).error.code, "bad_token");
    w.admin({ action: "admin.clients.update", id: one.client.id, patch: { active: false } });
    assert.equal(w.api({ action: "viewer.me", token: one.token }).error.code, "revoked");
    const fresh = w.admin({ action: "admin.clients.regenerate", id: one.client.id });
    assert.equal(w.api({ action: "viewer.me", token: one.token }).error.code, "bad_token");
    assert.equal(w.api({ action: "viewer.me", token: fresh.token }).ok, true);
    assert.equal(w.admin({ action: "admin.clients.remove", id: one.client.id }).removed, true);
    assert.equal(w.api({ action: "viewer.me", token: fresh.token }).error.code, "bad_token");
  },
);

test("Reservations: today, by day, all, mode auto, and teammate collection gating", () => {
  const w = boot();
  const c = w.client({ forms: [w.res.slug, w.team.slug] });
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
  const onDay = w.data(c.token, w.res.slug, { mode: "auto" });
  assert.equal(onDay.resolvedMode, "today");
  assert.deepEqual(titles(onDay), ["First", "Second"]);
  assert.equal(
    onDay.columns.some((col) => col.id === "members"),
    false,
  );

  w.setNow("2027-11-15T09:00:00Z");
  const offDay = w.data(c.token, w.res.slug, { mode: "auto" });
  assert.equal(offDay.resolvedMode, "all");
  assert.equal(
    w.api({ action: "viewer.open", token: c.token, mode: "auto" }).data.resolvedMode,
    "all",
  );
  assert.equal(w.data(c.token, w.team.slug, { mode: "auto" }).resolvedMode, "all");

  w.setNow("2027-11-16T09:00:00Z");
  assert.deepEqual(titles(w.data(c.token, w.res.slug, { mode: "today" })), ["Later"]);
  const r = w.data(c.token, w.res.slug);
  assert.deepEqual([r.days.length, r.today], [2, "2027-11-16"]);

  // Enable, submit with teammate, then disable teammate collection.
  const form = w.admin({ action: "admin.forms.get", id: w.res.id }).form;
  form.slots.capacity = 2;
  w.admin({
    action: "admin.forms.update",
    id: w.res.id,
    patch: {
      slots: form.slots,
      fields: form.fields.map((f) =>
        f.role === "members" ? { ...f, enabled: true, required: true } : f,
      ),
    },
  });
  w.setNow("2027-11-14T09:00:00Z");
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
  const visible = w.data(c.token, w.res.slug, { mode: "all" });
  assert.equal(
    visible.columns.some((col) => col.id === "members"),
    true,
  );
  assert.ok(visible.rows.some((row) => row.members === "سارة خالد حسن علي"));

  w.admin({
    action: "admin.forms.update",
    id: w.res.id,
    patch: {
      fields: form.fields.map((f) => (f.role === "members" ? { ...f, enabled: false } : f)),
    },
  });
  const disabled = w.data(c.token, w.res.slug, { mode: "all" });
  assert.equal(
    disabled.columns.some((col) => col.id === "members"),
    false,
  );
  assert.equal(JSON.stringify(disabled).includes("سارة خالد حسن علي"), false);
});

test(
  "Viewer: overnight bookings stay visible in today and mode auto after " +
    "midnight with 24h metadata",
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
    w.setNow("2027-11-14T22:15:00Z");
    const c = w.client({ forms: [late.slug] });
    const res = w.data(c.token, late.slug, { mode: "auto" });
    assert.deepEqual([res.resolvedMode, res.slotFormat, res.rows.length], ["today", "24h", 1]);
    assert.deepEqual(
      [res.rows[0].title, res.rows[0].effectiveDate, res.rows[0].overnight, res.rows[0].time],
      ["Night Owl", "2027-11-15", true, "00:30 - 01:00"],
    );
  },
);

test(
  "Viewer: hidden columns strip server-side on reservations/teams and review " +
    "requires canReview",
  () => {
    const w = boot();
    const cRes = w.client({ hiddenColumns: ["phone", "email"] });
    const rRes = w.data(cRes.token, w.res.slug);
    assert.equal(
      rRes.columns.some((x) => x.id === "phone"),
      false,
    );
    const resText = JSON.stringify(rRes);
    assert.equal(resText.includes("01012345678") || resText.includes("a@b.com"), false);
    assert.ok(resText.includes("4230002"));

    const cTeam = w.client({ forms: [w.team.slug], hiddenColumns: ["phone"] });
    const rTeam = w.data(cTeam.token, w.team.slug);
    assert.deepEqual(
      [rTeam.kind, rTeam.groups.length, rTeam.groups[0].title],
      ["team", 1, "Normalization"],
    );
    assert.equal(rTeam.groups[0].members.length, 2);
    assert.equal(rTeam.groups[0].members[0].leader, true);
    assert.equal(JSON.stringify(rTeam).includes("01112345678"), false);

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
    const reviewer = w.client({ name: "TA", forms: [w.wa.slug], canReview: true });
    assert.equal(call(reviewer.token, "approved").ok, true);
    assert.equal(w.data(reviewer.token, w.wa.slug).rows[0].review.schedule, "approved");
    assert.equal(w.data(reviewer.token, w.wa.slug).steps.length, 2);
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

    const baseClient = w.client({ forms: [bookForm.slug] });
    const baseView = w.data(baseClient.token, bookForm.slug, { mode: "all" });
    assert.equal(baseView.rows[0].titleLink, driveUrl);
    assert.equal(baseView.rows[0].members, "سارة خالد حسن علي");
    assert.deepEqual(
      [
        baseView.rows[0].phone,
        baseView.rows[0].email,
        baseView.rows[0].level,
        baseView.rows[0].section,
      ],
      ["", "", "", ""],
    );
    assert.equal(JSON.stringify(baseView).includes("01099887766"), false);
    assert.equal(JSON.stringify(baseView).includes("secret-parent@example.com"), false);

    const noLink = w.client({ forms: [bookForm.slug], hiddenColumns: ["link"] });
    const noLinkView = w.data(noLink.token, bookForm.slug, { mode: "all" });
    assert.equal(noLinkView.rows[0].title, "Private Project");
    assert.equal(noLinkView.rows[0].titleLink, undefined);
    assert.equal(JSON.stringify(noLinkView).includes(driveUrl), false);

    for (const col of ["name", "members"]) {
      const c = w.client({ forms: [bookForm.slug], hiddenColumns: [col] });
      const v = w.data(c.token, bookForm.slug, { mode: "all" });
      assert.equal(
        v.columns.some((x) => x.id === "members"),
        false,
      );
      assert.equal(v.rows[0].members, undefined);
      assert.equal(JSON.stringify(v).includes("سارة خالد حسن علي"), false);
    }
  },
);

test("Viewer: bad-token and bad-key throttling serialize concurrent attempts inside lock", () => {
  const w1 = boot();
  for (let i = 0; i < 30; i++) w1.api({ action: "viewer.me", token: "x" + i });
  assert.equal(w1.api({ action: "viewer.me", token: "again" }).error.code, "too_many_attempts");

  const w2 = boot();
  const m2 = w2.client({});
  for (let i = 0; i < 29; i++) w2.api({ action: "viewer.me", token: "x" + i });
  w2.beforeLock = () => w2.api({ action: "viewer.me", token: "late" });
  assert.equal(w2.api({ action: "viewer.me", token: m2.token }).error?.code, "too_many_attempts");

  const w3 = boot();
  const m3 = w3.client({ withKey: true });
  const wrong = m3.accessKey === "000000" ? "111111" : "000000";
  const me = (accessKey) => w3.api({ action: "viewer.me", token: m3.token, accessKey });
  for (let i = 0; i < 4; i++) me(wrong);
  w3.beforeLock = () => me(wrong);
  assert.equal(me(m3.accessKey).error?.code, "key_locked");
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

test("Viewer key & expiry: lockout, sealed key reveal, legacy links, and end dates", () => {
  const w = boot();
  const made = w.client({ withKey: true, expires: "2027-11-20T21:59:00Z" });
  assert.match(made.accessKey, /^\d{6}$/);
  assert.equal(made.client.expires, "2027-11-20T21:59:00.000Z");
  assert.equal(
    w.admin({ action: "admin.clients.showKey", id: made.client.id }).accessKey,
    made.accessKey,
  );
  const wrong = "000000" === made.accessKey ? "111111" : "000000";
  for (let i = 0; i < 5; i++) {
    assert.equal(
      w.api({ action: "viewer.me", token: made.token, accessKey: wrong }).error.code,
      "bad_access_key",
    );
  }
  assert.equal(
    w.api({ action: "viewer.me", token: made.token, accessKey: made.accessKey }).error.code,
    "key_locked",
  );
  const fresh = w.admin({ action: "admin.clients.key", id: made.client.id, on: true });
  assert.equal(
    w.api({ action: "viewer.me", token: made.token, accessKey: fresh.accessKey }).ok,
    true,
  );
  assert.equal(
    w.admin({ action: "admin.clients.showKey", id: made.client.id }).accessKey,
    fresh.accessKey,
  );

  const sheet = w.registry.getSheetByName("Clients");
  const rows = sheet.rows();
  assert.deepEqual([rows[0][8], rows[0][9]], ["keyHash", "keySeal"]);
  assert.equal(rows.flat().join("|").includes(fresh.accessKey), false);
  sheet.getRange(2, 10).setValue("");
  assert.equal(w.admin({ action: "admin.clients.list" }).clients[0].keyKnown, false);
  assert.equal(
    w.admin({ action: "admin.clients.showKey", id: made.client.id }).error.code,
    "key_unknown",
  );

  w.setNow("2027-11-21T08:00:00Z");
  const shut = w.api({ action: "viewer.me", token: made.token, accessKey: fresh.accessKey });
  assert.equal(shut.error.code, "link_expired");
  assert.match(shut.error.message, /2027-11-20/);
  assert.equal(w.admin({ action: "admin.clients.list" }).clients[0].expired, true);
  w.admin({ action: "admin.clients.update", id: made.client.id, patch: { expires: "" } });
  w.setNow("2030-01-01T00:00:00Z");
  assert.equal(
    w.api({ action: "viewer.me", token: made.token, accessKey: fresh.accessKey }).ok,
    true,
  );
  assert.equal(
    w.admin({ action: "admin.clients.update", id: made.client.id, patch: { expires: "soon" } })
      .error.code,
    "bad_date",
  );

  const plain = w.client({ withKey: false });
  assert.equal(plain.accessKey, "");
  assert.equal(
    w.admin({ action: "admin.clients.showKey", id: plain.client.id }).error.code,
    "no_key",
  );
  assert.equal(w.api({ action: "viewer.me", token: plain.token }).ok, true);
});

test("Teams: small-team size alerts follow form config and client showSizeAlerts", () => {
  const w = boot();
  const c = w.client({ forms: [w.team.slug] });
  const plain = w.data(c.token, w.team.slug);
  assert.deepEqual(plain.sizeAlerts, []);
  assert.equal("alert" in plain.groups[0], false);

  w.admin({
    action: "admin.forms.update",
    id: w.team.id,
    patch: {
      rules: { sizeAlerts: { critical: { on: true, below: 2 }, warning: { on: true, below: 4 } } },
    },
  });
  const r = w.data(c.token, w.team.slug);
  assert.deepEqual(r.sizeAlerts, [
    { level: "critical", below: 2 },
    { level: "warning", below: 4 },
  ]);
  assert.equal(r.groups[0].alert, "warning");
  const hidden = w.data(
    w.client({ forms: [w.team.slug], hiddenColumns: ["name", "section", "code", "phone"] }).token,
    w.team.slug,
  );
  assert.equal(hidden.groups[0].alert, "warning");
  w.admin({ action: "admin.clients.update", id: c.client.id, patch: { showSizeAlerts: false } });
  const kept = w.data(c.token, w.team.slug);
  assert.deepEqual(kept.sizeAlerts, []);
  assert.equal("alert" in kept.groups[0], false);
});

test(
  "Viewer: viewer.open combines link metadata with default, chosen, empty, " + "and error forms",
  () => {
    const w = boot();
    const all = w.client({ name: "All Forms", forms: ["*"] });
    const first = w.api({ action: "viewer.open", token: all.token });
    assert.deepEqual(
      [first.ok, first.client.name, first.forms.length, first.data.rows.length],
      [true, "All Forms", 3, 3],
    );
    assert.equal(first.data.form.slug, first.slug);

    const chosen = w.api({ action: "viewer.open", token: all.token, slug: w.team.slug });
    assert.deepEqual(
      [chosen.ok, chosen.slug, chosen.data.kind, chosen.data.groups.length],
      [true, w.team.slug, "team", 1],
    );

    const empty = w.client({ name: "Empty Link", forms: [] });
    const none = w.api({ action: "viewer.open", token: empty.token });
    assert.deepEqual([none.ok, none.forms, none.slug, none.data], [true, [], "", null]);
    assert.equal(
      w.api({ action: "viewer.open", token: empty.token, slug: w.team.slug }).error.code,
      "forbidden",
    );
    assert.equal(
      w.api({ action: "viewer.open", token: all.token, slug: "no-such-form" }).error.code,
      "form_not_found",
    );
  },
);

test(
  "Viewer marks config: enforces canConfigureMarks, visible Mark column, base, " +
    "and marks-only scope",
  () => {
    const w = boot();
    const baseCriteria = [
      { id: "demo", name: "Demo", scope: "team", max: 12 },
      { id: "qa", name: "Q&A", scope: "individual", max: 8 },
    ];
    const plain = w.client({ name: "Plain", forms: [w.res.slug, w.team.slug] });
    assert.equal(plain.client.canConfigureMarks, false);
    assert.equal(w.data(plain.token, w.res.slug).canConfigureMarks, undefined);
    assert.equal(
      w.api({
        action: "viewer.marks.config",
        token: plain.token,
        slug: w.res.slug,
        marks: { enabled: true, criteria: baseCriteria },
      }).error.code,
      "forbidden",
    );

    const hiddenMark = w.client({
      name: "Hidden Mark",
      forms: [w.res.slug],
      canConfigureMarks: true,
      hiddenColumns: ["mark"],
    });
    assert.equal(w.data(hiddenMark.token, w.res.slug).canConfigureMarks, undefined);
    assert.equal(
      w.api({
        action: "viewer.marks.config",
        token: hiddenMark.token,
        slug: w.res.slug,
        marks: { enabled: true, criteria: baseCriteria },
      }).error.code,
      "forbidden",
    );

    const cfg = w.client({
      name: "Course Lead",
      forms: [w.res.slug, w.team.slug],
      canConfigureMarks: true,
    });
    assert.equal(
      w.api({
        action: "viewer.marks.config",
        token: cfg.token,
        slug: w.team.slug,
        marks: { enabled: true, criteria: baseCriteria },
      }).error.code,
      "wrong_type",
    );

    const view = w.data(cfg.token, w.res.slug);
    assert.equal(view.canConfigureMarks, true);
    assert.ok(view.marksBase && view.marksConfig && view.marksUsage);

    // Omitted or blank base is refused with stale; stale base is refused.
    assert.equal(
      w.api({
        action: "viewer.marks.config",
        token: cfg.token,
        slug: w.res.slug,
        marks: { enabled: true, criteria: baseCriteria },
      }).error.code,
      "stale",
    );
    assert.equal(
      w.api({
        action: "viewer.marks.config",
        token: cfg.token,
        slug: w.res.slug,
        base: "   ",
        marks: { enabled: true, criteria: baseCriteria },
      }).error.code,
      "stale",
    );
    assert.equal(
      w.api({
        action: "viewer.marks.config",
        token: cfg.token,
        slug: w.res.slug,
        base: "1999-01-01T00:00:00.000Z",
        marks: { enabled: true, criteria: baseCriteria },
      }).error.code,
      "stale",
    );
    const saved = w.api({
      action: "viewer.marks.config",
      token: cfg.token,
      slug: w.res.slug,
      base: view.marksBase,
      title: "Hijacked",
      status: "closed",
      marks: { enabled: false, criteria: baseCriteria },
    });
    assert.equal(saved.ok, true);
    assert.equal(saved.marks.enabled, true);
    assert.equal(saved.marks.criteria.length, 2);
    assert.equal(saved.marks.criteria[0].max, 12);
    const after = w.admin({ action: "admin.forms.get", id: w.res.id }).form;
    assert.deepEqual([after.title, after.status, after.marks.enabled], ["Seminar", "open", true]);

    // In-lock TOCTOU guard refuses when admin archives or disables marks before lock entry.
    w.beforeLock = () =>
      w.admin({ action: "admin.forms.update", id: w.res.id, patch: { status: "archived" } });
    assert.equal(
      w.api({
        action: "viewer.marks.config",
        token: cfg.token,
        slug: w.res.slug,
        base: saved.updatedAt,
        marks: { enabled: true, criteria: baseCriteria },
      }).error.code,
      "forbidden",
    );
    const reopened = w.admin({
      action: "admin.forms.update",
      id: w.res.id,
      patch: { status: "open" },
    }).form;
    w.beforeLock = () =>
      w.admin({
        action: "admin.forms.update",
        id: w.res.id,
        patch: { marks: { enabled: false } },
      });
    assert.equal(
      w.api({
        action: "viewer.marks.config",
        token: cfg.token,
        slug: w.res.slug,
        base: reopened.updatedAt,
        marks: { enabled: true, criteria: baseCriteria },
      }).error.code,
      "wrong_type",
    );

    // Refuses when admin disables marks on the reservation form.
    assert.equal(
      w.api({
        action: "viewer.marks.config",
        token: cfg.token,
        slug: w.res.slug,
        base: reopened.updatedAt,
        marks: { enabled: true, criteria: baseCriteria },
      }).error.code,
      "wrong_type",
    );
  },
);

test("Small-team acceptance: admin and authorized client accept/undo and survive edits", () => {
  const w = boot();
  w.admin({
    action: "admin.forms.update",
    id: w.team.id,
    patch: {
      rules: { sizeAlerts: { critical: { on: true, below: 2 }, warning: { on: true, below: 4 } } },
    },
  });
  const sub = w.admin({ action: "admin.submissions", slug: w.team.slug }).submissions[0];

  // Admin accept persists { by: "admin", at } and survives submission data patch; undo clears it.
  const admAccept = w.admin({
    action: "admin.submission.acceptSize",
    slug: w.team.slug,
    submissionId: sub.id,
    accepted: true,
  });
  assert.equal(admAccept.ok, true);
  assert.equal(admAccept.sizeAccepted.by, "admin");
  w.admin({
    action: "admin.submission.update",
    slug: w.team.slug,
    submissionId: sub.id,
    data: { ...sub.data, title: "Normalization Revised" },
  });
  assert.equal(
    w.admin({ action: "admin.submissions", slug: w.team.slug }).submissions[0].sizeAccepted.by,
    "admin",
  );
  assert.equal(
    w.admin({
      action: "admin.submission.acceptSize",
      slug: w.team.slug,
      submissionId: sub.id,
      accepted: false,
    }).sizeAccepted,
    null,
  );

  // Client authz: requires canAcceptSmallTeams, showSizeAlerts, and enabled alerts on a team form.
  const plain = w.client({ name: "Plain", forms: [w.team.slug] });
  assert.equal(
    w.api({
      action: "viewer.team.acceptSize",
      token: plain.token,
      slug: w.team.slug,
      submissionId: sub.id,
      accepted: true,
    }).error.code,
    "forbidden",
  );
  const hiddenAlerts = w.client({
    name: "No Alerts",
    forms: [w.team.slug],
    canAcceptSmallTeams: true,
    showSizeAlerts: false,
  });
  assert.equal(
    w.api({
      action: "viewer.team.acceptSize",
      token: hiddenAlerts.token,
      slug: w.team.slug,
      submissionId: sub.id,
      accepted: true,
    }).error.code,
    "forbidden",
  );

  const approver = w.client({
    name: "Dr. Hany",
    forms: [w.team.slug, w.res.slug],
    canAcceptSmallTeams: true,
    showSizeAlerts: true,
  });
  assert.equal(
    w.api({
      action: "viewer.team.acceptSize",
      token: approver.token,
      slug: w.res.slug,
      submissionId: sub.id,
      accepted: true,
    }).error.code,
    "wrong_type",
  );
  const cliAccept = w.api({
    action: "viewer.team.acceptSize",
    token: approver.token,
    slug: w.team.slug,
    submissionId: sub.id,
    accepted: true,
  });
  assert.equal(cliAccept.ok, true);
  assert.equal(cliAccept.sizeAccepted.by, "Dr. Hany");
  const viewData = w.data(approver.token, w.team.slug);
  assert.equal(viewData.canAcceptSmallTeams, true);
  assert.equal(viewData.groups[0].sizeAccepted.by, "Dr. Hany");
  assert.equal(
    w.api({
      action: "viewer.team.acceptSize",
      token: approver.token,
      slug: w.team.slug,
      submissionId: sub.id,
      accepted: false,
    }).sizeAccepted,
    null,
  );

  // Security invariants: non-small teams cannot be accepted, shrinkage via transfer/update/admin
  // clears acceptance, and student lookup strips internal _-prefixed keys.
  const trForm = w.admin({
    action: "admin.forms.create",
    type: "team_registration",
    title: "Size Invariants",
    term: "Fall 2027",
  }).form;
  w.admin({
    action: "admin.forms.update",
    id: trForm.id,
    patch: {
      status: "open",
      rules: {
        uniqueBy: "leader_code",
        uniqueAcrossForm: true,
        transfers: true,
        teamSize: { min: 1, max: 5 },
        sizeAlerts: { critical: { on: true, below: 2 }, warning: { on: true, below: 4 } },
      },
    },
  });
  const mkMember = (code) => ({
    name: "سارة خالد حسن علي",
    phone: "01112345678",
    code,
    level: "صفر / الأولى",
    curriculum: "2020",
    section: "4C-TH1",
  });
  const mkTeam = (leaderCode, members) => ({
    email: "t@example.com",
    leader_name: "أحمد محمد محمود أحمد",
    leader_code: leaderCode,
    phone: "01012345678",
    major: "حاسبات",
    level: "صفر / الأولى",
    section: "4C-TH1",
    curriculum: "2020",
    team_size: String(members.length + 1),
    title: "Team " + leaderCode,
    members,
  });
  const big = w.api({
    action: "submit",
    slug: trForm.slug,
    data: mkTeam("4231001", [mkMember("4231002"), mkMember("4231003"), mkMember("4231004")]),
  });
  assert.equal(big.ok, true);
  assert.equal(
    w.admin({
      action: "admin.submission.acceptSize",
      slug: trForm.slug,
      submissionId: big.id,
      accepted: true,
    }).error.code,
    "invalid",
    "non-small team cannot be accepted",
  );

  // Accepted 2-person team: lookup strips _sizeAccepted, update+transfer shrinkage clears it.
  const tA = w.api({
    action: "submit",
    slug: trForm.slug,
    data: mkTeam("4231101", [mkMember("4231102")]),
  });
  const tB = w.api({
    action: "submit",
    slug: trForm.slug,
    data: mkTeam("4231201", [mkMember("4231202")]),
  });
  assert.equal(
    w.admin({
      action: "admin.submission.acceptSize",
      slug: trForm.slug,
      submissionId: tA.id,
      accepted: true,
    }).ok,
    true,
  );
  const looked = w.api({ action: "lookup", slug: trForm.slug, key: tA.key });
  assert.equal(looked.ok, true);
  assert.equal("_sizeAccepted" in looked.submission.data, false, "lookup strips _sizeAccepted");

  // Update replaces teammate with a member held by tB via transfer -> tA shrinks to 1 -> cleared.
  const shrunk = w.api({
    action: "update",
    slug: trForm.slug,
    key: tA.key,
    data: mkTeam("4231101", [mkMember("4231202")]),
    transfer: ["4231202"],
  });
  assert.equal(shrunk.ok, true);
  const rowsAfterUpdate = w.admin({ action: "admin.submissions", slug: trForm.slug }).submissions;
  assert.equal(
    rowsAfterUpdate.find((x) => x.id === tA.id).sizeAccepted,
    null,
    "update+transfer shrinkage clears _sizeAccepted",
  );

  // Accept tB (2 people), approve incoming transfer out of tB -> tB shrinks to 1 -> cleared.
  assert.equal(
    w.admin({
      action: "admin.submission.acceptSize",
      slug: trForm.slug,
      submissionId: tB.id,
      accepted: true,
    }).ok,
    true,
  );
  const reqId = w.api({ action: "lookup", slug: trForm.slug, key: tB.key }).transfers.incoming[0]
    .id;
  assert.equal(
    w.api({
      action: "transfer.decide",
      slug: trForm.slug,
      key: tB.key,
      id: reqId,
      approve: true,
    }).ok,
    true,
  );
  const rowsAfterTransfer = w.admin({ action: "admin.submissions", slug: trForm.slug }).submissions;
  assert.equal(
    rowsAfterTransfer.find((x) => x.id === tB.id).sizeAccepted,
    null,
    "transfer.decide shrinkage clears source _sizeAccepted",
  );

  // Admin edit shrinking an accepted team also clears _sizeAccepted.
  assert.equal(
    w.admin({
      action: "admin.submission.acceptSize",
      slug: trForm.slug,
      submissionId: tA.id,
      accepted: true,
    }).ok,
    true,
  );
  assert.equal(
    w.admin({
      action: "admin.submission.update",
      slug: trForm.slug,
      submissionId: tA.id,
      patch: { data: mkTeam("4231101", []) },
    }).ok,
    true,
  );
  assert.equal(
    w
      .admin({ action: "admin.submissions", slug: trForm.slug })
      .submissions.find((x) => x.id === tA.id).sizeAccepted,
    null,
    "admin shrinkage clears _sizeAccepted",
  );
});
