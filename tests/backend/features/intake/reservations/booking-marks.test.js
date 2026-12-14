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
    const revSlotsBefore = w.props.get("REV_SLOTS");
    assert.ok(revSlotsBefore, "REV_SLOTS should be initialized before mark save");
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
    assert.equal(w.props.get("REV_SLOTS"), revSlotsBefore, "never bumps REV_SLOTS");
    assert.ok(w.props.get("dirty:" + w.form.id), "marks Bookings view dirty");

    const subAfter = w.admin({ action: "admin.submissions", slug: w.form.slug }).submissions[0];
    assert.equal(subAfter.updated, subBefore.updated, "booking updated timestamp stays untouched");
    assert.equal(subAfter.marks.members[0].total, 20);
  },
);

test(
  "Booking marks security: restricted viewer code oracle closed, tokens scoped " +
    "per booking/link, hidden mark omits config, and bad ids/types rejected",
  () => {
    const w = boot();
    w.admin({
      action: "admin.forms.update",
      id: w.form.id,
      patch: { rules: { uniqueBy: "" } },
    });
    // Add a second booking containing the same student code (4230001) to test per-booking scoping.
    const sub2 = w.api({
      action: "submit",
      slug: w.form.slug,
      data: {
        email: "b@b.com",
        leader_name: "أحمد محمد محمود أحمد",
        leader_code: "4230001",
        phone: "01012345679",
        major: "حاسبات",
        level: "صفر / الأولى",
        section: "4C-TH1",
        curriculum: "2020",
        title: "Project 2",
        slot: { day: w.day, time: "12:30 - 12:50" },
      },
    });
    assert.equal(sub2.ok, true, JSON.stringify(sub2));
    const subs = w.admin({ action: "admin.submissions", slug: w.form.slug }).submissions;
    assert.equal(subs.length, 2);

    // M3: hiddenColumns: ["mark"] omits marks, markScale, and row.mark on viewer.data and open.
    const noMark = w.client({ canReview: true, hiddenColumns: ["mark"] });
    const nmData = w.api({
      action: "viewer.data",
      token: noMark.token,
      slug: w.form.slug,
      mode: "all",
    });
    assert.equal("marks" in nmData, false, "viewer.data omits marks when mark hidden");
    assert.equal("markScale" in nmData, false, "viewer.data omits markScale when mark hidden");
    assert.equal("mark" in nmData.rows[0], false, "viewer.data omits row.mark when mark hidden");
    const nmOpen = w.api({ action: "viewer.open", token: noMark.token, slug: w.form.slug });
    assert.equal("marks" in nmOpen.data, false, "viewer.open omits marks when mark hidden");
    assert.equal("markScale" in nmOpen.data, false, "viewer.open omits markScale when mark hidden");

    // H1 & M2: hiddenColumns: ["code"] scopes opaque keys per booking AND per viewer link.
    const c1 = w.client({ name: "Reviewer 1", canReview: true, hiddenColumns: ["code"] });
    const c2 = w.client({ name: "Reviewer 2", canReview: true, hiddenColumns: ["code"] });
    const d1 = w.api({ action: "viewer.data", token: c1.token, slug: w.form.slug, mode: "all" });
    const d2 = w.api({ action: "viewer.data", token: c2.token, slug: w.form.slug, mode: "all" });
    const r1KeyA = d1.rows.find((r) => r.id === subs[0].id).mark.members[0].key;
    const r1KeyB = d1.rows.find((r) => r.id === subs[1].id).mark.members[0].key;
    const r2KeyA = d2.rows.find((r) => r.id === subs[0].id).mark.members[0].key;
    assert.match(r1KeyA, /^m_[0-9a-f]{12}$/);
    assert.notEqual(r1KeyA, r1KeyB, "same student gets distinct tokens across 2 bookings");
    assert.notEqual(r1KeyA, r2KeyA, "same student gets distinct tokens across 2 viewer links");

    // H1 oracle check: raw real student code with -1 behaves identically to nonexistent code.
    const probeReal = w.api({
      action: "viewer.marks.save",
      token: c1.token,
      slug: w.form.slug,
      submissionId: subs[0].id,
      members: { 4230001: { individual: -1 } },
    });
    const probeFake = w.api({
      action: "viewer.marks.save",
      token: c1.token,
      slug: w.form.slug,
      submissionId: subs[0].id,
      members: { 9999999: { individual: -1 } },
    });
    assert.equal(probeReal.ok, true, "raw redacted code with -1 yields zero oracle error");
    assert.equal(probeFake.ok, true, "nonexistent code with -1 matches real code response");
    assert.equal(probeReal.marks.members[0].values.individual, null);

    // Cross-link and cross-booking tokens are ignored; own opaque token saves and round-trips.
    const crossLink = w.api({
      action: "viewer.marks.save",
      token: c1.token,
      slug: w.form.slug,
      submissionId: subs[0].id,
      members: { [r2KeyA]: { individual: 4 }, [r1KeyB]: { individual: 4 } },
    });
    assert.equal(crossLink.ok, true);
    assert.equal(crossLink.marks.members[0].values.individual, null, "foreign tokens ignored");

    const okSave = w.api({
      action: "viewer.marks.save",
      token: c1.token,
      slug: w.form.slug,
      submissionId: subs[0].id,
      baseAt: crossLink.marks.updatedAt,
      team: { team: 15 },
      members: { [r1KeyA]: { individual: 4 } },
    });
    assert.equal(okSave.ok, true);
    assert.equal(okSave.marks.members[0].values.individual, 4);
    assert.equal(okSave.marks.members[0].key, r1KeyA, "saved view preserves scoped key");
    assert.equal(okSave.marks.members[0].code, "", "saved view keeps code redacted");

    w.advanceDays(0.001);
    const conflict = w.api({
      action: "viewer.marks.save",
      token: c1.token,
      slug: w.form.slug,
      submissionId: subs[0].id,
      baseAt: "",
      team: { team: 12 },
    });
    assert.equal(conflict.error.code, "marks_changed");
    assert.equal(conflict.error.details.marks.members[0].key, r1KeyA);
    assert.equal(conflict.error.details.marks.members[0].code, "");

    // M1 & L1: prototype/oversize ids and boolean/array marks rejected by backend API.
    const badProto = w.admin({
      action: "admin.forms.update",
      id: w.form.id,
      patch: {
        marks: {
          enabled: true,
          criteria: [{ id: "toString", name: "Proto", scope: "team", max: 10 }],
        },
      },
    });
    assert.equal(badProto.error.code, "bad_scale", "toString criterion id rejected");
    const badLong = w.admin({
      action: "admin.forms.update",
      id: w.form.id,
      patch: {
        marks: {
          enabled: true,
          criteria: [{ id: "a".repeat(50), name: "Long", scope: "team", max: 10 }],
        },
      },
    });
    assert.equal(badLong.error.code, "bad_scale", "50-char criterion id rejected");
    const slugGuard = w.admin({
      action: "admin.forms.update",
      id: w.form.id,
      patch: {
        marks: {
          enabled: true,
          criteria: [{ name: "constructor", scope: "team", max: 10 }],
        },
      },
    });
    assert.equal(slugGuard.ok, true);
    assert.equal(slugGuard.form.marks.criteria[0].id, "crit", "constructor name mints safe id");
    const badBool = w.admin({
      action: "admin.marks.save",
      slug: w.form.slug,
      submissionId: subs[0].id,
      team: { crit: true },
    });
    assert.equal(badBool.error.code, "bad_mark", "boolean mark rejected");
    const badArr = w.admin({
      action: "admin.marks.save",
      slug: w.form.slug,
      submissionId: subs[0].id,
      team: { crit: [5] },
    });
    assert.equal(badArr.error.code, "bad_mark", "array mark rejected");
  },
);

test(
  "Booking marks security: key-booked reservation hides disabled parent member " +
    "PII in viewer.data, viewer.marks.save, and marks_changed when !canReadParent",
  () => {
    const w = boot();
    const teams = w.admin({
      action: "admin.forms.create",
      type: "team_registration",
      title: "Parent Teams",
      term: "Fall 2027",
    }).form;
    w.admin({ action: "admin.forms.update", id: teams.id, patch: { status: "open" } });
    const reg = w.api({
      action: "submit",
      slug: teams.slug,
      data: {
        email: "lead@example.com",
        leader_name: "أحمد محمد محمود أحمد",
        leader_code: "4230501",
        phone: "01012345678",
        major: "حاسبات",
        level: "صفر / الأولى",
        section: "4C-TH1",
        curriculum: "2020",
        team_size: "2",
        title: "Team Alpha",
        members: [
          {
            name: "سارة خالد حسن علي",
            phone: "01112345678",
            code: "4230502",
            level: "صفر / الأولى",
            curriculum: "2020",
            section: "4C-TH1",
          },
        ],
      },
    });
    const book = w.admin({
      action: "admin.forms.create",
      type: "reservation",
      title: "Defense Slots",
      term: "Fall 2027",
    }).form;
    const bFull = w.admin({ action: "admin.forms.get", id: book.id }).form;
    const bFields = bFull.fields.map((fd) =>
      fd.role === "members" ? { ...fd, enabled: false, required: false } : fd,
    );
    w.admin({
      action: "admin.forms.update",
      id: book.id,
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
    const booked = w.api({
      action: "submit",
      slug: book.slug,
      sourceKey: reg.key,
      data: { slot: { day: "sunday", time: "12:30 - 12:50" } },
    });
    assert.equal(booked.ok, true);

    // Link with access ONLY to book (not parent teams): non-leader PII must stay redacted.
    const restricted = w.client({ forms: [book.slug], canReview: true });
    const vData = w.api({
      action: "viewer.data",
      token: restricted.token,
      slug: book.slug,
      mode: "all",
    });
    const mate = vData.rows[0].mark.members[1];
    assert.deepEqual(
      [mate.name, mate.code, mate.section, mate.level, mate.phone, mate.email],
      ["", "", "", "", "", ""],
      "viewer.data redacts parent teammate PII",
    );
    assert.match(mate.key, /^m_[0-9a-f]{12}$/, "opaque key issued for redacted parent teammate");
    assert.equal(JSON.stringify(vData).includes("سارة خالد حسن علي"), false);
    assert.equal(JSON.stringify(vData).includes("4230502"), false);

    // Raw parent teammate code is dropped; opaque key saves cleanly and keeps response redacted.
    const probeMate = w.api({
      action: "viewer.marks.save",
      token: restricted.token,
      slug: book.slug,
      submissionId: booked.id,
      members: { 4230502: { individual: -1 } },
    });
    assert.equal(probeMate.ok, true, "raw parent teammate code cannot oracle-probe");
    const saved = w.api({
      action: "viewer.marks.save",
      token: restricted.token,
      slug: book.slug,
      submissionId: booked.id,
      team: { team: 8 },
      members: { 4230501: { individual: 9 }, [mate.key]: { individual: 7 } },
    });
    assert.equal(saved.ok, true);
    assert.deepEqual([saved.marks.members[1].name, saved.marks.members[1].code], ["", ""]);
    assert.equal(saved.marks.members[1].values.individual, 7);
    assert.equal(JSON.stringify(saved).includes("سارة خالد حسن علي"), false);
    assert.equal(JSON.stringify(saved).includes("4230502"), false);

    // Conflict payload also keeps parent teammate redacted.
    w.advanceDays(0.001);
    const conflict = w.api({
      action: "viewer.marks.save",
      token: restricted.token,
      slug: book.slug,
      submissionId: booked.id,
      baseAt: "",
      team: { team: 9 },
    });
    assert.equal(conflict.error.code, "marks_changed");
    assert.equal(JSON.stringify(conflict).includes("سارة خالد حسن علي"), false);
    assert.equal(JSON.stringify(conflict).includes("4230502"), false);

    // Link WITH access to parent teams still sees parent teammate names/codes.
    const fullLink = w.client({ forms: [book.slug, teams.slug], canReview: true });
    const fullData = w.api({
      action: "viewer.data",
      token: fullLink.token,
      slug: book.slug,
      mode: "all",
    });
    assert.equal(fullData.rows[0].mark.members[1].name, "سارة خالد حسن علي");
    assert.equal(fullData.rows[0].mark.members[1].code, "4230502");
  },
);

test(
  "Booking marks redaction: per-member section, level, phone, and email honor " +
    "hiddenColumns, hideMembers, and !canReadParent",
  () => {
    const w = boot();
    const full = w.admin({ action: "admin.forms.get", id: w.form.id }).form;
    full.fields.find((f) => f.role === "members").enabled = true;
    w.admin({
      action: "admin.forms.update",
      id: w.form.id,
      patch: { fields: full.fields },
    });
    const booked = w.api({
      action: "submit",
      slug: w.form.slug,
      data: {
        email: "lead@example.com",
        leader_name: "عمر يوسف إبراهيم سعيد",
        leader_code: "4230601",
        phone: "01012345679",
        major: "حاسبات",
        level: "صفر / الأولى",
        section: "4C-TH1",
        curriculum: "2020",
        title: "Team Profile",
        slot: { day: w.day, time: "12:30 - 12:50" },
        members: [
          {
            name: "سارة خالد حسن علي",
            phone: "01112345678",
            code: "4230602",
            level: "الأول / الثانية",
            curriculum: "2020",
            section: "4C-TH8",
          },
        ],
      },
    });
    assert.equal(booked.ok, true);

    // Admin submissions expose per-member section, level, phone, and leader email.
    const adminSub = w
      .admin({ action: "admin.submissions", slug: w.form.slug })
      .submissions.find((s) => s.id === booked.id);
    assert.equal(adminSub.marks.members[0].section, "4C-TH1");
    assert.equal(adminSub.marks.members[0].email, "lead@example.com");
    assert.equal(adminSub.marks.members[1].section, "4C-TH8");
    assert.equal(adminSub.marks.members[1].level, "الأول / الثانية");
    assert.equal(adminSub.marks.members[1].phone, "01112345678");

    // Viewer hiding section, level, phone, email strips all four from viewer.data, save & conflict.
    const c = w.client({
      canReview: true,
      hiddenColumns: ["section", "level", "phone", "email"],
    });
    const vd = w.api({ action: "viewer.data", token: c.token, slug: w.form.slug, mode: "all" });
    const vRow = vd.rows.find((r) => r.id === booked.id);
    for (const m of vRow.mark.members) {
      assert.deepEqual([m.section, m.level, m.phone, m.email], ["", "", "", ""]);
    }
    const rawVd = JSON.stringify(vd);
    for (const secret of ["4C-TH1", "4C-TH8", "01012345679", "01112345678", "lead@example.com"]) {
      assert.equal(rawVd.includes(secret), false, `hidden value ${secret} stripped`);
    }

    const saved = w.api({
      action: "viewer.marks.save",
      token: c.token,
      slug: w.form.slug,
      submissionId: booked.id,
      team: { team: 12 },
    });
    assert.equal(saved.ok, true);
    assert.equal(JSON.stringify(saved).includes("4C-TH8"), false);
    assert.equal(JSON.stringify(saved).includes("01112345678"), false);

    // Viewer hiding `members` redacts non-leader section/level/phone/email while keeping leader's.
    const hm = w.client({ canReview: true, hiddenColumns: ["members"] });
    const hmData = w.api({
      action: "viewer.data",
      token: hm.token,
      slug: w.form.slug,
      mode: "all",
    });
    const hmRow = hmData.rows.find((r) => r.id === booked.id);
    assert.equal(hmRow.mark.members[0].section, "4C-TH1");
    assert.deepEqual(
      [
        hmRow.mark.members[1].name,
        hmRow.mark.members[1].section,
        hmRow.mark.members[1].level,
        hmRow.mark.members[1].phone,
        hmRow.mark.members[1].email,
      ],
      ["", "", "", "", ""],
    );
    assert.equal(JSON.stringify(hmData).includes("4C-TH8"), false);
  },
);
