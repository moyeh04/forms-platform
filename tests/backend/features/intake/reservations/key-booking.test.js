const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld } = require("../../../../harness/appsscript-mock.js");

const slot = (i) => ({
  day: "sunday",
  time: ["12:30 - 12:50", "12:55 - 13:15"][i],
});
const member = (name, code) => ({
  name,
  code,
  phone: "01112345678",
  level: "الثاني / الثالثة",
  curriculum: "2020",
  section: "4C-TH2",
});

/**
 * A team form with two registered teams and a reservation that is booked with
 * their keys.
 */
function boot(patch = {}) {
  const w = createWorld();
  w.call("setup");
  w.call("setAdminPin", "4321");
  w.admin = (b) => w.api({ ...b, admin: { pin: "4321" } });
  w.teams = w.admin({
    action: "admin.forms.create",
    type: "team_registration",
    title: "Database Teams",
    term: "Fall 2027",
  }).form;
  w.admin({
    action: "admin.forms.update",
    id: w.teams.id,
    patch: { status: "open" },
  });
  w.register = (code, extra = {}) =>
    w.api({
      action: "submit",
      slug: w.teams.slug,
      data: {
        email: "lead@example.com",
        leader_name: "أحمد محمد محمود علي",
        leader_code: code,
        phone: "01012345678",
        major: "حاسبات",
        level: "الثاني / الثالثة",
        section: "4C-TH2",
        curriculum: "2020",
        team_size: "2",
        members: [member("سارة خالد حسن علي", String(Number(code) + 500))],
        title: "Library System",
        ...extra,
      },
    });
  w.keyA = w.register("4230001").key;
  w.keyB = w.register("4230002", { title: "Clinic Booking" }).key;
  w.form = w.admin({
    action: "admin.forms.create",
    type: "reservation",
    title: "Discussion",
    term: "Fall 2027",
  }).form;
  w.update = (p) => w.admin({ action: "admin.forms.update", id: w.form.id, patch: p });
  w.update({
    status: "open",
    slots: {
      days: [
        {
          label: "Sunday",
          date: "2027-11-14",
          times: ["12:30 - 12:50", "12:55 - 13:15"],
        },
      ],
      capacity: 1,
    },
    keyBooking: { enabled: true, source: w.teams.id },
    ...patch,
  });
  w.book = (key, s) =>
    w.api({
      action: "submit",
      slug: w.form.slug,
      sourceKey: key,
      data: { slot: s },
    });
  w.rows = () => w.admin({ action: "admin.submissions", slug: w.form.slug }).submissions;
  return w;
}

test(
  "Key booking: validates source settings, exposes minimal public metadata, " +
    "and previews team without PII",
  () => {
    const w = boot();
    assert.deepEqual(
      w.admin({ action: "admin.forms.get", id: w.form.id }).keySources.map((s) => s.title),
      ["Database Teams"],
    );
    assert.equal(
      w.update({ keyBooking: { enabled: true, source: "nope" } }).error.code,
      "bad_key_booking",
    );
    assert.equal(
      w.update({ keyBooking: { enabled: true, source: w.form.id } }).error.code,
      "bad_key_booking",
    );
    assert.equal(
      w.admin({
        action: "admin.forms.update",
        id: w.teams.id,
        patch: { keyBooking: { enabled: true, source: w.form.id } },
      }).error.code,
      "bad_key_booking",
    );

    const pub = w.api({ action: "getForm", slug: w.form.slug }).form;
    assert.deepEqual(pub.keyBooking, { title: "Database Teams" });

    const preview = w.api({ action: "bookingTeam", slug: w.form.slug, key: w.keyA });
    assert.deepEqual(preview.team, {
      ref: preview.team.ref,
      leader: "أحمد محمد محمود علي",
      code: "4230001",
      title: "Library System",
      size: 2,
      teammates: ["سارة خالد حسن علي"],
    });
    assert.equal(preview.booked, false);
    assert.equal(JSON.stringify(preview).includes("0101"), false);
    assert.equal(JSON.stringify(preview).includes("example.com"), false);
    assert.equal(
      w.api({ action: "bookingTeam", slug: w.form.slug, key: "00000" }).error.code,
      "bad_key",
    );

    assert.equal(w.update({ keyBooking: { enabled: false } }).ok, true);
    assert.equal(w.api({ action: "getForm", slug: w.form.slug }).form.keyBooking, undefined);
  },
);

test(
  "Key booking: copies registration data and optional teammates while " + "ignoring forged input",
  () => {
    const w = boot();
    const forged = w.api({
      action: "submit",
      slug: w.form.slug,
      sourceKey: w.keyA,
      data: {
        slot: slot(0),
        leader_name: "شخص آخر تماما هنا",
        leader_code: "9999999",
      },
    });
    assert.equal(forged.ok, true);
    const row = w.rows()[0];
    assert.equal(row.data.leader_name, "أحمد محمد محمود علي");
    assert.equal(row.data.leader_code, "4230001");
    assert.equal(row.data.title, "Library System");
    assert.equal(row.data.section, "4C-TH2");
    assert.deepEqual(row.data.slot, slot(0));
    assert.equal(row.data._source.form, w.teams.id);
    assert.equal(row.slot, "sunday|12:30 - 12:50");
    assert.deepEqual(
      row.data.members || [],
      [],
      "teammates stay out while the form does not ask for them",
    );
    assert.equal(
      w.api({ action: "submit", slug: w.form.slug, data: { slot: slot(1) } }).error.code,
      "bad_key",
    );
    assert.equal(w.book("00000", slot(1)).error.code, "bad_key");
    assert.equal(w.book(w.keyB, { day: "sunday", time: "9:00 - 9:10" }).error.code, "invalid");
    assert.equal(w.book(w.keyB, slot(0)).error.code, "slot_taken");

    // Enabling teammates copies member rows on new bookings.
    const form = w.admin({ action: "admin.forms.get", id: w.form.id }).form;
    form.fields.find((f) => f.role === "members").enabled = true;
    w.update({ fields: form.fields });
    assert.equal(w.book(w.keyB, slot(1)).ok, true);
    const rowB = w.rows().find((r) => r.code === "4230002");
    assert.deepEqual(
      rowB.data.members.map((m) => m.code),
      ["4230502"],
    );
  },
);

test(
  "Key booking: enforces one booking per team, slot-only moves, " +
    "cancel/rebook, and permission flags",
  () => {
    const w = boot();
    const first = w.book(w.keyA, slot(0));
    assert.equal(first.key, w.keyA, "the booking answers to the registration key");
    assert.equal(w.book(w.keyA, slot(1)).error.code, "already_booked");

    const teamA = w.api({ action: "bookingTeam", slug: w.form.slug, key: w.keyA });
    assert.deepEqual([teamA.booked, teamA.slot.time, teamA.canMove], [true, slot(0).time, true]);
    assert.equal(
      w.api({ action: "bookingTeam", slug: w.form.slug, key: w.keyB }).slot,
      undefined,
      "a team with no booking has no time",
    );
    const looked = w.api({ action: "lookup", slug: w.form.slug, key: w.keyA });
    assert.equal(looked.submission.data.title, "Library System");
    assert.equal(looked.slotOnly, true);

    // Moving changes only the slot and ignores forged team fields.
    const before = w.rows()[0];
    const moved = w.api({
      action: "update",
      slug: w.form.slug,
      key: w.keyA,
      data: {
        slot: slot(1),
        leader_name: "شخص اخر تماما هنا",
        leader_code: "9999999",
        title: "Not Their Project",
      },
    });
    assert.equal(moved.ok, true);
    const after = w.rows()[0];
    assert.deepEqual(
      [after.name, after.code, after.title],
      [before.name, before.code, before.title],
      "the team is still the one the key belongs to",
    );
    assert.equal(after.data.slot.time, slot(1).time);
    assert.deepEqual(after.data._source, before.data._source);
    assert.equal(
      w.api({
        action: "update",
        slug: w.form.slug,
        key: w.keyA,
        data: { slot: { day: "sunday", time: "never" } },
      }).error.code,
      "invalid",
    );
    assert.equal(w.book(w.keyB, slot(1)).error.code, "slot_taken", "moved-to slot is taken");
    assert.equal(w.book(w.keyB, slot(0)).ok, true, "vacated slot is free");

    // Disabling both edit and delete locks moves; cancelling frees the team to rebook.
    w.update({ editKey: { enabled: true, days: 7, allowEdit: false, allowDelete: false } });
    assert.equal(w.api({ action: "bookingTeam", slug: w.form.slug, key: w.keyA }).canMove, false);
    assert.equal(
      w.api({ action: "update", slug: w.form.slug, key: w.keyA, data: { slot: slot(0) } }).error
        .code,
      "edit_disabled",
    );
    w.update({ editKey: { enabled: true, days: 7, allowEdit: true, allowDelete: true } });
    assert.equal(w.api({ action: "remove", slug: w.form.slug, key: w.keyA }).removed, true);
    assert.equal(w.book(w.keyA, slot(1)).ok, true, "a cancelled team can book again");
  },
);

test(
  "Key booking: expired editing keys still book, and switching keyBooking off " +
    "restores manual mode",
  () => {
    const w = boot();
    w.advanceDays(9);
    assert.equal(
      w.api({ action: "lookup", slug: w.teams.slug, key: w.keyA }).error.code,
      "key_expired",
    );
    assert.equal(w.book(w.keyA, slot(0)).ok, true);

    w.update({ keyBooking: { enabled: false } });
    assert.equal(w.book(w.keyB, slot(1)).error.code, "invalid");
    assert.equal(
      w.api({ action: "bookingTeam", slug: w.form.slug, key: w.keyB }).error.code,
      "key_booking_off",
    );
  },
);

test(
  "Booking series: advances timetable week-by-week, jumps past weeks, and " +
    "preserves 24h/cutoff",
  () => {
    const w = boot();
    const next = (extra = {}) =>
      w.admin({ action: "admin.bookings.next", source: w.teams.id, ...extra });
    w.update({
      status: "open",
      slots: {
        days: [
          {
            label: "Sunday 14 Nov",
            date: "2027-11-14",
            times: ["12:30 - 12:50", "12:55 - 13:15"],
          },
          {
            label: "Week 11 - Tuesday",
            date: "2027-11-16",
            times: ["12:30 - 12:50"],
            capacities: { "12:30 - 12:50": 4 },
          },
        ],
        capacity: 2,
      },
    });
    assert.equal(w.book(w.keyA, { day: "sunday-14-nov", time: "12:30 - 12:50" }).ok, true);

    const second = next();
    assert.equal(second.copied, true);
    assert.equal(second.form.title, w.form.title + " 2", "a title with no number gets one");
    assert.equal(second.form.status, "draft");
    assert.notEqual(second.form.sheetId, w.form.sheetId, "the copy has its own sheet");
    assert.deepEqual(JSON.parse(JSON.stringify(second.form.keyBooking)), {
      enabled: true,
      source: w.teams.id,
    });
    assert.deepEqual(
      second.form.slots.days.map((d) => [d.label, d.date]),
      [
        ["Sunday 21 Nov", "2027-11-21"],
        ["Week 12 - Tuesday", "2027-11-23"],
      ],
    );
    assert.equal(second.form.slots.capacity, 2);
    assert.deepEqual(
      { ...second.form.slots.days[1].capacities },
      { "12:30 - 12:50": 4 },
      "a time with its own limit keeps it in the next week",
    );
    assert.equal(
      w.admin({ action: "admin.submissions", slug: second.form.slug }).submissions.length,
      0,
      "bookings are not copied",
    );

    w.admin({
      action: "admin.forms.update",
      id: second.form.id,
      patch: { title: "Discussion - Week 2" },
    });
    assert.equal(next().form.title, "Discussion - Week 3", "the number in the title goes up");
    assert.equal(next({ title: "Final discussion" }).form.title, "Final discussion");
    assert.equal(
      next({ source: w.form.id }).error.code,
      "bad_key_booking",
      "a reservation has no keys of its own to book with",
    );

    // Older 24h overnight timetable jumps forward to upcoming weeks while preserving config.
    const w2 = boot();
    w2.update({
      status: "open",
      slots: {
        format: "24h",
        dayCutoff: 2,
        pattern: { start: "22:00", end: "01:00", length: 30, gap: 0 },
        days: [
          {
            label: "Week 1 - Sunday",
            date: "2027-11-14",
            hours: { start: "22:00", end: "01:00", length: 30, gap: 0 },
            times: ["23:30 - 00:00", "00:00 - 00:30"],
            overnightTimes: ["00:00 - 00:30"],
          },
        ],
        capacity: 2,
      },
    });
    w2.setNow("2027-12-01T10:00:00Z");
    const jumped = w2.admin({ action: "admin.bookings.next", source: w2.teams.id });
    assert.equal(jumped.ok, true);
    assert.equal(jumped.form.slots.format, "24h");
    assert.equal(jumped.form.slots.dayCutoff, 2);
    assert.equal(jumped.form.slots.days[0].date, "2027-12-05", "jumped 3 weeks to next Sunday");
    assert.equal(jumped.form.slots.days[0].label, "Week 4 - Sunday");
    assert.deepEqual(jumped.form.slots.days[0].overnightTimes, ["00:00 - 00:30"]);
    assert.deepEqual(jumped.form.slots.days[0].hours, {
      start: "22:00",
      end: "01:00",
      length: 30,
      gap: 0,
    });
  },
);

test("Key booking: marks list the team of the registration behind the booking", () => {
  const w = boot();
  assert.equal(w.book(w.keyA, slot(0)).ok, true);
  const [row] = w.rows();
  assert.deepEqual(
    row.marks.members.map((m) => [m.code, m.leader]),
    [
      ["4230001", true],
      ["4230501", false],
    ],
  );
  const saved = w.admin({
    action: "admin.marks.save",
    slug: w.form.slug,
    submissionId: row.id,
    team: { team: 8 },
    members: { 4230001: { individual: 1 }, 4230501: { individual: 2 } },
  }).marks;
  assert.deepEqual(
    saved.members.map((m) => m.total),
    [9, 10],
  );
});

test(
  "Key booking: parent registration Drive link and leader handover flow to " +
    "every booking consumer and prevent handover double-booking",
  () => {
    const w = boot();
    const teamForm = w.admin({ action: "admin.forms.get", id: w.teams.id }).form;
    let linkField = teamForm.fields.find((f) => f.type === "drive_link");
    if (!linkField) {
      linkField = {
        id: "project_link",
        type: "drive_link",
        role: "link",
        label: { en: "Project link", ar: "رابط المشروع" },
        required: false,
        enabled: true,
      };
      teamForm.fields.push(linkField);
    } else {
      linkField.enabled = true;
    }
    w.admin({
      action: "admin.forms.update",
      id: w.teams.id,
      patch: { fields: teamForm.fields },
    });
    const bookForm = w.admin({ action: "admin.forms.get", id: w.form.id }).form;
    bookForm.fields.find((f) => f.role === "members").enabled = true;
    w.update({ fields: bookForm.fields });

    assert.equal(w.book(w.keyA, slot(0)).ok, true);
    const parentSub = w.admin({ action: "admin.submissions", slug: w.teams.slug }).submissions[0];
    const driveUrl = "https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz0123";
    const nextData = {
      ...parentSub.data,
      leader_name: "سارة خالد حسن علي",
      leader_code: "4230501",
      title: "Updated Library System",
      members: [member("أحمد محمد محمود علي", "4230001")],
      [linkField.id]: driveUrl,
    };
    const edited = w.admin({
      action: "admin.submission.update",
      slug: w.teams.slug,
      submissionId: parentSub.id,
      patch: { data: nextData },
    });
    assert.equal(edited.ok, true, JSON.stringify(edited));

    // Same team cannot double-book after leader handover, and bookingTeam finds it
    assert.equal(w.book(w.keyA, slot(1)).error.code, "already_booked");
    const teamCheck = w.api({ action: "bookingTeam", slug: w.form.slug, key: w.keyA });
    assert.equal(teamCheck.booked, true);
    assert.equal(teamCheck.slot.time, slot(0).time);

    // Admin, Viewer, PrintReservations, PrintMarks, and SheetViewsBookings inherit live data
    const [adminRow] = w.rows();
    assert.equal(adminRow.name, "سارة خالد حسن علي");
    assert.equal(adminRow.code, "4230501");
    assert.equal(adminRow.title, "Updated Library System");
    assert.equal(adminRow.parentRef, parentSub.ref);
    assert.equal(adminRow.link, driveUrl);

    const link = w.admin({
      action: "admin.clients.create",
      name: "Instructor",
      forms: [w.form.slug],
      withKey: false,
    });
    const viewer = w.api({
      action: "viewer.data",
      token: link.token,
      slug: w.form.slug,
      mode: "all",
    });
    assert.equal(viewer.ok, true, JSON.stringify(viewer));
    assert.equal(viewer.rows[0].name, "سارة خالد حسن علي");
    assert.equal(viewer.rows[0].title, "Updated Library System");
    assert.equal(viewer.rows[0].titleLink, driveUrl);

    const printedDay = w.admin({
      action: "admin.print.reservations",
      slug: w.form.slug,
      dayId: "sunday",
      includeEmpty: false,
    });
    assert.equal(printedDay.ok, true);
    const ss = w.ctx.SpreadsheetApp.openById(w.form.sheetId);
    const daySh = ss.getSheetByName(printedDay.sheetName);
    const dayVals = daySh.getRange(4, 1, 1, 7).getValues()[0];
    assert.equal(dayVals[2], "سارة خالد حسن علي");
    assert.ok(String(dayVals[4]).includes(driveUrl));

    const printedMarks = w.admin({ action: "admin.print.marks", slug: w.form.slug });
    assert.equal(printedMarks.ok, true);
    const marksSh = ss.getSheetByName(printedMarks.sheetName);
    const marksRow = marksSh.getRange(4, 1, 1, 7).getValues()[0];
    assert.ok(String(marksRow[6]).includes("Updated Library System"));
    assert.ok(String(marksRow[6]).includes(driveUrl));

    // SheetViewsBookings rebuilds with live parent fields & frames all 8 columns (incl. Marks)
    w.ctx.SheetViewsScheduler.rebuildViews(
      w.admin({ action: "admin.forms.get", id: w.form.id }).form,
    );
    const bookingsSh = ss.getSheetByName("Bookings");
    const bVals = bookingsSh.getRange(2, 1, 1, 8).getValues()[0];
    assert.equal(bVals[2], "سارة خالد حسن علي");
    assert.equal(bVals[6], "أحمد محمد محمود علي");
    assert.ok(String(bVals[5]).includes(driveUrl));
    const bBorders = w.sheet(w.form.sheetId, "Bookings").borders;
    assert.ok(
      bBorders.some((b) => b.r === 2 && b.c === 1 && b.nc === 8),
      "Bookings sheet borders cover all 8 columns including Teammates and Marks",
    );
  },
);

test(
  "Key booking: submit validates parent key inside the lock against cancel " +
    "or key-reset TOCTOU races",
  () => {
    const w = boot();
    w.beforeLock = () => {
      assert.equal(w.api({ action: "remove", slug: w.teams.slug, key: w.keyA }).removed, true);
    };
    const cancelledRace = w.book(w.keyA, slot(0));
    assert.equal(cancelledRace.error.code, "bad_key");
    assert.equal(w.rows().length, 0, "cancelled parent right before lock leaves zero ghost rows");

    const parentB = w
      .admin({ action: "admin.submissions", slug: w.teams.slug })
      .submissions.find((s) => s.code === "4230002");
    w.beforeLock = () => {
      assert.equal(
        w.admin({
          action: "admin.submission.resetKey",
          slug: w.teams.slug,
          submissionId: parentB.id,
        }).ok,
        true,
      );
    };
    const resetRace = w.book(w.keyB, slot(0));
    assert.equal(resetRace.error.code, "bad_key");
    assert.equal(w.rows().length, 0, "reset parent key right before lock leaves zero ghost rows");
  },
);

test("Key booking: a limit lowered while a booking waits for the lock is the one checked", () => {
  const w = boot();
  const limit = (n) => {
    const slots = w.admin({ action: "admin.forms.get", id: w.form.id }).form.slots;
    slots.days[0].capacities = { [slot(0).time]: n };
    assert.equal(w.update({ slots }).ok, true);
  };
  limit(5);
  assert.equal(w.book(w.keyA, slot(0)).ok, true);

  w.beforeLock = () => limit(1);
  assert.equal(w.book(w.keyB, slot(0)).error?.code, "slot_taken", "a student's key booking");

  limit(5);
  const teamB = w
    .admin({ action: "admin.submissions", slug: w.teams.slug })
    .submissions.find((s) => s.code === "4230002");
  // The PIN is checked under a lock first; the limit drops before the next one.
  w.beforeLock = () => (w.beforeLock = () => limit(1));
  const byAdmin = w.admin({
    action: "admin.bookings.bookForTeam",
    slug: w.form.slug,
    parentRef: teamB.ref,
    slot: slot(0),
  });
  assert.equal(byAdmin.error?.code, "slot_taken", "the admin's booking for a team");
  assert.equal(w.rows().length, 1);
});

test(
  "Key booking: parent cancel cascades into active and draft children even after " +
    "key toggles turn off, skips archived children, and marks views outside lock",
  () => {
    const w = boot();
    assert.equal(w.book(w.keyA, slot(0)).ok, true);
    const parentA = w
      .admin({ action: "admin.submissions", slug: w.teams.slug })
      .submissions.find((s) => s.code === "4230001");
    const curSlots = w.admin({ action: "admin.forms.get", id: w.form.id }).form.slots;
    const draftChild = w.admin({ action: "admin.bookings.next", source: w.teams.id }).form;
    assert.equal(draftChild.status, "draft");
    w.admin({ action: "admin.forms.update", id: draftChild.id, patch: { slots: curSlots } });
    assert.equal(
      w.admin({
        action: "admin.bookings.bookForTeam",
        slug: draftChild.slug,
        parentRef: parentA.ref,
        slot: slot(0),
      }).ok,
      true,
    );
    const archivedChild = w.admin({ action: "admin.bookings.next", source: w.teams.id }).form;
    w.admin({
      action: "admin.forms.update",
      id: archivedChild.id,
      patch: { status: "open", slots: curSlots },
    });
    assert.equal(
      w.admin({
        action: "admin.bookings.bookForTeam",
        slug: archivedChild.slug,
        parentRef: parentA.ref,
        slot: slot(0),
      }).ok,
      true,
    );
    w.admin({
      action: "admin.forms.update",
      id: archivedChild.id,
      patch: { status: "archived" },
    });

    // Disable keyBooking on the active child and editKey on the parent.
    w.update({ keyBooking: { enabled: false, source: w.teams.id } });
    w.admin({
      action: "admin.forms.update",
      id: w.teams.id,
      patch: { editKey: { enabled: false, days: 7, allowEdit: false, allowDelete: false } },
    });

    const lockStates = [];
    const origAfterChange = w.ctx.ResponsesNotify.afterChange;
    w.ctx.ResponsesNotify.afterChange = (f) => {
      lockStates.push({ id: f.id, held: w.lock.held });
      return origAfterChange(f);
    };

    assert.equal(
      w.admin({
        action: "admin.submission.delete",
        slug: w.teams.slug,
        submissionId: parentA.id,
      }).deleted,
      true,
    );
    assert.equal(w.rows().length, 0, "active child booking cancelled despite toggles turned off");
    assert.equal(
      w.admin({ action: "admin.submissions", slug: draftChild.slug }).submissions.length,
      0,
      "draft child booking is also cancelled on parent deletion",
    );
    assert.equal(
      w.admin({ action: "admin.submissions", slug: archivedChild.slug }).submissions.length,
      1,
      "archived child booking is preserved",
    );
    const childNotice = lockStates.find((x) => x.id === w.form.id);
    assert.ok(childNotice, "child view was marked dirty");
    assert.equal(childNotice.held, false, "child afterChange runs outside Lock.withLock");
    assert.equal(
      lockStates.some((x) => x.id === draftChild.id),
      true,
      "draft child view was marked dirty after cascade",
    );
    assert.equal(
      lockStates.some((x) => x.id === archivedChild.id),
      false,
      "archived child is skipped during cascade",
    );
  },
);

test(
  "Key booking: legacy un-sourced cancel matches by unsealed parent key " +
    "after handover and survives trashed child spreadsheets",
  () => {
    const w = boot();
    assert.equal(w.book(w.keyA, slot(0)).ok, true);
    assert.equal(w.book(w.keyB, slot(1)).ok, true);

    // Simulate a legacy key booking row that has no _source metadata, and hand over Team A.
    const bookSh = w.sheet(w.form.sheetId, "Responses");
    const headers = bookSh.rows()[0];
    const dataCol = headers.indexOf("data") + 1;
    const rowAData = JSON.parse(bookSh.getRange(2, dataCol).getValue());
    delete rowAData._source;
    bookSh.getRange(2, dataCol).setValue(JSON.stringify(rowAData));

    const parentA = w
      .admin({ action: "admin.submissions", slug: w.teams.slug })
      .submissions.find((s) => s.code === "4230001");
    w.admin({
      action: "admin.submission.update",
      slug: w.teams.slug,
      submissionId: parentA.id,
      patch: {
        data: {
          ...parentA.data,
          leader_name: "سارة خالد حسن علي",
          leader_code: "4230501",
          members: [member("أحمد محمد محمود علي", "4230001")],
        },
      },
    });

    // Add a broken second booking form whose spreadsheet was trashed.
    const badChild = w.admin({ action: "admin.bookings.next", source: w.teams.id }).form;
    w.admin({ action: "admin.forms.update", id: badChild.id, patch: { status: "open" } });
    w.spreadsheets.delete(badChild.sheetId);

    assert.equal(
      w.admin({
        action: "admin.submission.delete",
        slug: w.teams.slug,
        submissionId: parentA.id,
      }).deleted,
      true,
    );
    assert.deepEqual(
      w.rows().map((r) => r.code),
      ["4230002"],
      "legacy row matched via keyHash cancels, Team B stays, trashed child skipped",
    );
  },
);

test(
  "Key booking: pre-toggle manual booking cannot hijack or block a team, " +
    "and admin edits preserve _source",
  () => {
    const w = boot({ keyBooking: { enabled: false, source: "" } });
    // Manual booking submitted before keyBooking is turned on, with victim's leader code.
    assert.equal(
      w.api({
        action: "submit",
        slug: w.form.slug,
        data: {
          email: "attacker@example.com",
          leader_name: "أحمد محمد محمود علي",
          leader_code: "4230001",
          phone: "01012345678",
          major: "حاسبات",
          level: "الثاني / الثالثة",
          section: "4C-TH2",
          curriculum: "2020",
          title: "Manual Squat",
          slot: slot(0),
        },
      }).ok,
      true,
    );
    w.update({ keyBooking: { enabled: true, source: w.teams.id } });
    assert.equal(
      w.api({ action: "bookingTeam", slug: w.form.slug, key: w.keyA }).booked,
      false,
      "manual booking is never treated as the victim team's key booking",
    );
    assert.equal(w.book(w.keyA, slot(1)).ok, true, "victim team can still book an open slot");

    const booked = w.rows().find((r) => r.data._source && r.data._source.form === w.teams.id);
    assert.equal(
      w.admin({
        action: "admin.submission.update",
        slug: w.form.slug,
        submissionId: booked.id,
        patch: { data: { ...booked.data, title: "Admin Note" } },
      }).ok,
      true,
    );
    const afterEdit = w.rows().find((r) => r.id === booked.id);
    assert.deepEqual(
      afterEdit.data._source,
      booked.data._source,
      "admin.submission.update preserves data._source",
    );
  },
);

test(
  "Key booking: after handover, former leader can book a new team and " +
    "original team can move its slot",
  () => {
    const w = boot();
    assert.equal(w.book(w.keyA, slot(0)).ok, true);
    const parentA = w
      .admin({ action: "admin.submissions", slug: w.teams.slug })
      .submissions.find((s) => s.code === "4230001");
    // Hand over Team A from 4230001 to 4230501; 4230001 leaves Team A and registers Team C.
    assert.equal(
      w.admin({
        action: "admin.submission.update",
        slug: w.teams.slug,
        submissionId: parentA.id,
        patch: {
          data: {
            ...parentA.data,
            leader_name: "سارة خالد حسن علي",
            leader_code: "4230501",
            team_size: "1",
            members: [],
          },
        },
      }).ok,
      true,
    );
    const teamC = w.register("4230001", {
      title: "Brand New Team",
      team_size: "1",
      members: [],
    });
    assert.equal(teamC.ok, true);
    assert.equal(
      w.book(teamC.key, slot(1)).ok,
      true,
      "former leader's new team is not blocked by old booking's stale leader_code",
    );
    assert.equal(
      w.api({
        action: "update",
        slug: w.form.slug,
        key: w.keyA,
        data: { slot: slot(0) },
      }).ok,
      true,
      "handed-over original team can still update its booking without duplicate collision",
    );
  },
);

test(
  "Key booking: live parent Drive link and fields flow into admin, lookup, " +
    "and dirty-view propagation",
  () => {
    const w = boot();
    const teamForm = w.admin({ action: "admin.forms.get", id: w.teams.id }).form;
    const linkField = {
      id: "project_link",
      type: "drive_link",
      role: "link",
      label: { en: "Project link", ar: "رابط المشروع" },
      required: false,
      enabled: true,
    };
    teamForm.fields.push(linkField);
    w.admin({
      action: "admin.forms.update",
      id: w.teams.id,
      patch: { fields: teamForm.fields },
    });
    const bookForm = w.admin({ action: "admin.forms.get", id: w.form.id }).form;
    bookForm.fields.push({ ...linkField });
    bookForm.fields.find((f) => f.role === "members").enabled = true;
    w.update({ fields: bookForm.fields });

    const oldLink = `https://drive.google.com/file/d/${"a".repeat(33)}/view`;
    const newLink = `https://drive.google.com/file/d/${"b".repeat(33)}/view`;
    const reg = w.register("4230009", {
      title: "Initial Title",
      project_link: oldLink,
      members: [member("منى سعيد فؤاد علي", "4230509")],
    });
    assert.equal(w.book(reg.key, slot(0)).ok, true);

    // Clear dirty flag before editing parent, then verify parent edit marks child dirty.
    w.props.delete("dirty:" + w.form.id);
    assert.equal(
      w.api({
        action: "update",
        slug: w.teams.slug,
        key: reg.key,
        data: {
          email: "lead@example.com",
          leader_name: "أحمد محمد محمود علي",
          leader_code: "4230009",
          phone: "01012345678",
          major: "حاسبات",
          level: "الثاني / الثالثة",
          section: "4C-TH2",
          curriculum: "2020",
          team_size: "2",
          title: "Live Renamed Title",
          project_link: newLink,
          members: [member("هدى سمير نبيل علي", "4230510")],
        },
      }).ok,
      true,
    );
    assert.ok(w.props.get("dirty:" + w.form.id), "parent edit marks child booking sheet dirty");

    // Admin submissions and student lookup both reflect live parent title, link, and members.
    const [adminRow] = w.rows();
    assert.equal(adminRow.link, newLink);
    assert.equal(adminRow.data.project_link, newLink, "admin row data link matches live parent");

    const looked = w.api({ action: "lookup", slug: w.form.slug, key: reg.key }).submission;
    assert.equal(looked.data.title, "Live Renamed Title");
    assert.equal(looked.data.project_link, newLink);
    assert.equal("_source" in looked.data, false, "lookup strips internal _source");
    assert.equal("_manual" in looked.data, false, "lookup strips internal _manual");
    assert.deepEqual(
      looked.data.members.map((m) => m.code),
      ["4230510"],
    );
  },
);

test(
  "Key booking: admin.submissions lists unbooked teams with zero extra RPCs " +
    "and admin.bookings.bookForTeam creates live _source bookings",
  () => {
    const w = boot();
    assert.equal(w.book(w.keyA, slot(0)).ok, true);

    // Warm caches, then measure RPC budget of admin.submissions with unbooked teams.
    const first = w.admin({ action: "admin.submissions", slug: w.form.slug });
    assert.equal(first.ok, true);
    w.resetMetrics();
    const res = w.admin({ action: "admin.submissions", slug: w.form.slug });
    assert.equal(res.ok, true);
    assert.ok(w.metrics.openById <= 2, `openById ${w.metrics.openById} <= 2`);
    assert.ok(w.metrics.getValues <= 2, `getValues ${w.metrics.getValues} <= 2`);
    assert.deepEqual(res.parentForm, {
      id: w.teams.id,
      slug: w.teams.slug,
      title: w.teams.title,
    });
    assert.equal(res.unbooked.length, 1);
    const u = res.unbooked[0];
    assert.equal(u.code, "4230002");
    assert.equal(u.title, "Clinic Booking");
    assert.equal(u.number, 2);
    assert.equal(u.members.length, 2);

    // Refuses empty/missing parent, duplicate team, and full slot.
    const parentA = w.admin({ action: "admin.submissions", slug: w.teams.slug }).submissions[0];
    for (const badRef of ["", "   ", "NOPE-999"]) {
      assert.equal(
        w.admin({
          action: "admin.bookings.bookForTeam",
          slug: w.form.slug,
          parentRef: badRef,
          slot: slot(1),
        }).error.code,
        "parent_not_found",
      );
    }
    assert.equal(
      w.admin({
        action: "admin.bookings.bookForTeam",
        slug: w.form.slug,
        parentRef: parentA.ref,
        slot: slot(1),
      }).error.code,
      "already_booked",
    );
    assert.equal(
      w.admin({
        action: "admin.bookings.bookForTeam",
        slug: w.form.slug,
        parentRef: u.ref,
        slot: slot(0),
      }).error.code,
      "slot_taken",
    );

    // Books unbooked team with live _source pointer, reuses parent key, and optionally emails.
    const mailBefore = w.mail.length;
    const booked = w.admin({
      action: "admin.bookings.bookForTeam",
      slug: w.form.slug,
      parentRef: u.ref,
      slot: slot(1),
      sendEmail: true,
    });
    assert.equal(booked.ok, true, JSON.stringify(booked));
    assert.equal(booked.emailed, true);
    assert.equal(w.mail.length, mailBefore + 1);
    assert.deepEqual(booked.submission.data._source, { form: w.teams.id, ref: u.ref });
    assert.equal(booked.submission.data._manual, undefined);
    assert.equal(
      w.api({ action: "lookup", slug: w.form.slug, key: w.keyB }).ok,
      true,
      "reuses parent registration key on admin booking",
    );
    const after = w.admin({ action: "admin.submissions", slug: w.form.slug });
    assert.equal(after.unbooked.length, 0);

    // Live parent edit flows through immediately onto the admin-booked row.
    const parentB = w
      .admin({ action: "admin.submissions", slug: w.teams.slug })
      .submissions.find((s) => s.ref === u.ref);
    w.admin({
      action: "admin.submission.update",
      slug: w.teams.slug,
      submissionId: parentB.id,
      patch: { data: { ...parentB.data, title: "Live Clinic V2" } },
    });
    const refreshed = w
      .admin({ action: "admin.submissions", slug: w.form.slug })
      .submissions.find((s) => s.id === booked.submission.id);
    assert.equal(refreshed.title, "Live Clinic V2");

    // Slot-only admin.submission.update moves booking while preserving _source.
    const day = w.admin({ action: "admin.forms.get", id: w.form.id }).form.slots.days[0];
    day.times.push("13:20 - 13:40");
    w.update({ slots: { days: [day], capacity: 1 } });
    const moved = w.admin({
      action: "admin.submission.update",
      slug: w.form.slug,
      submissionId: booked.submission.id,
      patch: { data: { slot: { day: "sunday", time: "13:20 - 13:40" } } },
    });
    assert.equal(moved.ok, true);
    const movedRow = w
      .admin({ action: "admin.submissions", slug: w.form.slug })
      .submissions.find((s) => s.id === booked.submission.id);
    assert.equal(movedRow.slot, "sunday|13:20 - 13:40");
    assert.deepEqual(movedRow.data._source, { form: w.teams.id, ref: u.ref });
  },
);

test("Key booking: admin.bookings.next always enables keyBooking and inherits category", () => {
  const w = boot();
  w.admin({ action: "admin.forms.update", id: w.teams.id, patch: { category: "Database" } });
  const freshParent = w.admin({
    action: "admin.forms.create",
    type: "team_registration",
    title: "SW Teams",
    term: "Fall 2027",
    category: "Software Eng",
  }).form;
  const first = w.admin({
    action: "admin.bookings.next",
    source: freshParent.id,
    title: "SW Discussion 1",
  }).form;
  assert.deepEqual(first.keyBooking, { enabled: true, source: freshParent.id });
  assert.equal(first.category, "Software Eng");

  const next = w.admin({ action: "admin.bookings.next", source: w.teams.id }).form;
  assert.deepEqual(next.keyBooking, { enabled: true, source: w.teams.id });
  assert.equal(next.category, "Database");
});
