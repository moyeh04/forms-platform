const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld } = require("../../../../harness/appsscript-mock.js");

function boot(marksPatch = { team: 20, individual: 5 }) {
  const w = createWorld({ now: Date.parse("2027-11-14T10:00:00Z") });
  w.call("setup");
  w.call("setAdminPin", "4321");
  w.admin = (b) => w.api({ ...b, admin: { pin: "4321" } });
  w.form = w.admin({
    action: "admin.forms.create",
    type: "reservation",
    title: "Booking Form 1",
    term: "Fall 2027",
  }).form;
  w.admin({
    action: "admin.forms.update",
    id: w.form.id,
    patch: {
      status: "open",
      slots: {
        days: [{ label: "Day 1", date: "2027-11-14", times: ["12:30 - 12:50"] }],
        capacity: 2,
      },
      marks: marksPatch,
    },
  });
  const day = w.admin({ action: "admin.forms.get", id: w.form.id }).form.slots.days[0].id;
  w.day = day;
  w.api({
    action: "submit",
    slug: w.form.slug,
    data: {
      email: "a@b.com",
      leader_name: "أحمد محمد محمود أحمد",
      leader_code: "4230001",
      phone: "01012345678",
      major: "حاسبات",
      level: "صفر / الأولى",
      section: "4C-TH1",
      curriculum: "2020",
      title: "Project 1",
      slot: { day, time: "12:30 - 12:50" },
    },
  });
  w.id = w.admin({ action: "admin.submissions", slug: w.form.slug }).submissions[0].id;
  w.client = (o = {}) =>
    w.admin({
      action: "admin.clients.create",
      name: "Instructor 1",
      forms: [w.form.slug],
      withKey: false,
      ...o,
    });
  return w;
}

test("Booking marks: custom criteria normalize ids, validate bounds, and report marksUsage", () => {
  const w = boot({
    enabled: true,
    criteria: [
      { name: "Demo Quality", scope: "team", max: 10 },
      { name: "Architecture", scope: "team", max: 5 },
      { name: "Discussion", scope: "individual", max: 10 },
    ],
  });
  const got = w.admin({ action: "admin.forms.get", id: w.form.id });
  assert.deepEqual(
    got.form.marks.criteria.map((c) => [c.id, c.name, c.scope, c.max]),
    [
      ["demo_quality", "Demo Quality", "team", 10],
      ["architecture", "Architecture", "team", 5],
      ["discussion", "Discussion", "individual", 10],
    ],
  );
  assert.deepEqual(got.marksUsage, { gradedBookings: 0, byCriterion: {} });

  const save = (o) =>
    w.admin({ action: "admin.marks.save", slug: w.form.slug, submissionId: w.id, ...o });
  assert.equal(save({ team: { demo_quality: 11 } }).error.code, "bad_mark", "over criterion max");
  assert.equal(save({ team: { nope: 5 } }).error.code, "bad_mark", "unknown criterion id");
  assert.equal(
    save({ members: { 4230001: { discussion: 11 } } }).error.code,
    "bad_mark",
    "over individual criterion max",
  );
  const out = save({
    baseAt: "",
    team: { demo_quality: 8.5, architecture: 4 },
    members: { 4230001: { discussion: 9 } },
  }).marks;
  assert.deepEqual(
    [out.teamSubtotal, out.teamMax, out.individualMax, out.grandMax],
    [12.5, 15, 10, 25],
  );
  assert.equal(out.members[0].total, 21.5);
  assert.ok(out.updatedAt, "updatedAt recorded on save");

  const after = w.admin({ action: "admin.forms.get", id: w.form.id });
  assert.deepEqual(after.marksUsage, {
    gradedBookings: 1,
    byCriterion: {
      demo_quality: { bookings: 1, maxRecorded: 8.5 },
      architecture: { bookings: 1, maxRecorded: 4 },
      discussion: { bookings: 1, maxRecorded: 9 },
    },
  });

  // Disabling marks hides them from viewer columns and rejects saves; re-enabling restores them.
  w.admin({ action: "admin.forms.update", id: w.form.id, patch: { marks: { enabled: false } } });
  const c = w.client({ canReview: true });
  const vOff = w.api({ action: "viewer.data", token: c.token, slug: w.form.slug, mode: "all" });
  assert.equal(
    vOff.columns.some((col) => col.id === "mark"),
    false,
    "mark column omitted when marks disabled",
  );
  assert.equal(vOff.rows[0].mark, undefined, "mark view omitted when disabled");
  assert.equal(save({ team: { demo_quality: 9 } }).error.code, "wrong_type");

  w.admin({
    action: "admin.forms.update",
    id: w.form.id,
    patch: { marks: { enabled: true, criteria: got.form.marks.criteria } },
  });
  const restored = w.admin({ action: "admin.submissions", slug: w.form.slug }).submissions[0].marks;
  assert.equal(restored.members[0].total, 21.5, "saved marks survive disable/re-enable");
});

test("Booking marks: only a link with review rights and the Mark column may save", () => {
  const w = boot();
  const save = (token) =>
    w.api({
      action: "viewer.marks.save",
      token,
      slug: w.form.slug,
      submissionId: w.id,
      team: { team: 9 },
    });
  assert.equal(save(w.client().token).error.code, "forbidden", "a read-only link");
  const hidden = w.client({ canReview: true, hiddenColumns: ["mark"] });
  assert.equal(save(hidden.token).error.code, "forbidden", "a link that hides marks");
  assert.equal(save(w.client({ canReview: true }).token).marks.team.team, 9);
});

test(
  "Booking marks: hiddenColumns ['members'] redacts non-leader names and " +
    "codes in viewer.data, viewer.marks.save, and marks_changed conflicts",
  () => {
    const w = boot();
    const full = w.admin({ action: "admin.forms.get", id: w.form.id }).form;
    full.fields.find((f) => f.role === "members").enabled = true;
    w.admin({
      action: "admin.forms.update",
      id: w.form.id,
      patch: { fields: full.fields },
    });
    w.api({
      action: "submit",
      slug: w.form.slug,
      data: {
        email: "b@b.com",
        leader_name: "عمر يوسف إبراهيم سعيد",
        leader_code: "4230010",
        phone: "01012345679",
        major: "حاسبات",
        level: "صفر / الأولى",
        section: "4C-TH1",
        curriculum: "2020",
        title: "Team Project",
        slot: { day: w.day, time: "12:30 - 12:50" },
        members: [
          {
            name: "سارة خالد حسن علي",
            phone: "01112345678",
            code: "4230099",
            level: "صفر / الأولى",
            curriculum: "2020",
            section: "4C-TH1",
          },
        ],
      },
    });
    const teamRow = w
      .admin({ action: "admin.submissions", slug: w.form.slug })
      .submissions.find((s) => s.code === "4230010");
    const c = w.client({ canReview: true, hiddenColumns: ["members"] });
    const view = w.api({ action: "viewer.data", token: c.token, slug: w.form.slug, mode: "all" });
    const vRow = view.rows.find((r) => r.id === teamRow.id);
    assert.equal(vRow.mark.members[0].leader, true);
    assert.equal(vRow.mark.members[0].name, "عمر يوسف إبراهيم سعيد");
    assert.deepEqual(
      [vRow.mark.members[1].name, vRow.mark.members[1].code],
      ["", ""],
      "non-leader teammate identity is stripped from viewer.data marks",
    );
    assert.match(
      vRow.mark.members[1].key,
      /^m_[0-9a-f]{12}$/,
      "opaque salted key issued for hidden code",
    );
    assert.equal(JSON.stringify(view).includes("سارة خالد حسن علي"), false);
    assert.equal(JSON.stringify(view).includes("4230099"), false);

    // Restricted viewer saves marks using the opaque key without knowing teammate code.
    const saved = w.api({
      action: "viewer.marks.save",
      token: c.token,
      slug: w.form.slug,
      submissionId: teamRow.id,
      baseAt: "",
      team: { team: 15 },
      members: {
        4230010: { individual: 3 },
        [vRow.mark.members[1].key]: { individual: 4 },
      },
    });
    assert.equal(saved.ok, true);
    assert.deepEqual(
      [saved.marks.members[1].name, saved.marks.members[1].code, saved.marks.members[1].total],
      ["", "", 19],
      "viewer.marks.save resolves opaque key and redacts non-leader identity",
    );

    // Stale baseAt returns marks_changed with redacted details.marks (zero PII leak!).
    w.advanceDays(0.001);
    const conflict = w.api({
      action: "viewer.marks.save",
      token: c.token,
      slug: w.form.slug,
      submissionId: teamRow.id,
      baseAt: "",
      team: { team: 18 },
    });
    assert.equal(conflict.ok, false);
    assert.equal(conflict.error.code, "marks_changed");
    assert.equal(conflict.error.details.marks.team.team, 15);
    assert.deepEqual(
      [conflict.error.details.marks.members[1].name, conflict.error.details.marks.members[1].code],
      ["", ""],
      "marks_changed conflict payload redacts hidden non-leader identity",
    );
    assert.equal(JSON.stringify(conflict).includes("سارة خالد حسن علي"), false);
    assert.equal(JSON.stringify(conflict).includes("4230099"), false);
  },
);

test(
  "Booking marks: single-cell write leaves updated and REV_SLOTS untouched, " +
    "resolves parent outside lock, and notifies views after lock release",
  () => {
    const w = boot();
    // Warm public getForm slot cache and record initial updated timestamp & REV_SLOTS.
    assert.equal(w.api({ action: "getForm", slug: w.form.slug }).ok, true);
    const revSlotsBefore = w.props.get("rev_slots");
    const subBefore = w.admin({ action: "admin.submissions", slug: w.form.slug }).submissions[0];

    let bookingTeamsLockHeld = null;
    const origBookingTeams = w.ctx.KeyBookingService.bookingTeams;
    w.ctx.KeyBookingService.bookingTeams = (f) => {
      bookingTeamsLockHeld = w.lock.held;
      return origBookingTeams(f);
    };
    let notifyLockHeld = null;
    const origNotify = w.ctx.ResponsesNotify.afterChange;
    w.ctx.ResponsesNotify.afterChange = (f) => {
      notifyLockHeld = w.lock.held;
      return origNotify(f);
    };

    w.advanceDays(0.01);
    w.resetMetrics();
    const res = w.admin({
      action: "admin.marks.save",
      slug: w.form.slug,
      submissionId: w.id,
      baseAt: "",
      team: { team: 16 },
      members: { 4230001: { individual: 4 } },
    });
    assert.equal(res.ok, true);
    assert.equal(bookingTeamsLockHeld, false, "parent team resolution stays outside Lock.withLock");
    assert.equal(notifyLockHeld, false, "ResponsesNotify.afterChange runs after lock release");
    assert.equal(w.metrics.setValue, 1, "writes only the single mark cell");
    assert.equal(w.metrics.setValues, 0, "does not rewrite the entire row");
    assert.equal(w.props.get("rev_slots"), revSlotsBefore, "never bumps REV_SLOTS");
    assert.ok(w.props.get("dirty:" + w.form.id), "marks Bookings view dirty");

    const subAfter = w.admin({ action: "admin.submissions", slug: w.form.slug }).submissions[0];
    assert.equal(subAfter.updated, subBefore.updated, "booking updated timestamp stays untouched");
    assert.equal(subAfter.marks.members[0].total, 20);
  },
);
