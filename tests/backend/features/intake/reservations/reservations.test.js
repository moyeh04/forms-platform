const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld } = require("../../../../harness/appsscript-mock.js");

function boot(slotsPatch, formPatch = {}) {
  const w = createWorld();
  w.call("setup");
  w.call("setAdminPin", "4321");
  w.admin = (b) => w.api({ ...b, admin: { pin: "4321" } });
  const form = w.admin({
    action: "admin.forms.create",
    type: "reservation",
    title: "Seminar Booking",
    term: "Fall 2027",
  }).form;
  const slots = slotsPatch || {
    days: [
      {
        label: "Week 11 - Sunday",
        date: "2027-11-14",
        times: w.ctx.Rules.generateSlots({
          start: "12:30",
          end: "14:00",
          length: 20,
          gap: 5,
        }),
      },
      {
        label: "Week 11 - Tuesday",
        date: "2027-11-16",
        times: ["12:30 - 12:50", "12:55 - 13:15"],
      },
    ],
    capacity: 1,
  };
  w.admin({
    action: "admin.forms.update",
    id: form.id,
    patch: { status: "open", slots, ...formPatch },
  });
  w.form = form;
  w.book = (code, slot, extra = {}) =>
    w.api({
      action: "submit",
      slug: form.slug,
      data: {
        email: "a@b.com",
        leader_name: "أحمد محمد محمود أحمد",
        leader_code: code,
        phone: "01012345678",
        major: "حاسبات",
        level: "صفر / الأولى",
        section: "4C-TH1",
        curriculum: "2020",
        title: "Library System",
        slot,
        ...extra,
      },
    });
  return w;
}

const sun = (i) => ({
  day: "week-11-sunday",
  time: ["12:30 - 12:50", "12:55 - 13:15", "13:20 - 13:40"][i],
});

test("Slots: cleans configuration with stable day ids and rejects bad timetables", () => {
  const w = boot({
    days: [
      {
        label: "Week 11 - Sunday",
        date: "2027-11-14",
        times: ["1:00 - 1:10", " 1:00 - 1:10 ", "1:15 - 1:25"],
      },
      { label: "Week 11 - Sunday", date: "2027-11-16", times: ["2:00 - 2:10"] },
    ],
    capacity: 0,
  });
  const f = w.admin({ action: "admin.forms.get", id: w.form.id }).form;
  assert.deepEqual(
    f.slots.days.map((d) => d.id),
    ["week-11-sunday", "week-11-sunday-2"],
  );
  assert.deepEqual(f.slots.days[0].times, ["1:00 - 1:10", "1:15 - 1:25"]);
  assert.equal(f.slots.capacity, 1);

  const patch = (slots) =>
    w.admin({ action: "admin.forms.update", id: w.form.id, patch: { slots } });
  assert.equal(
    patch({ days: [{ label: "", date: "2027-11-18", times: ["1:00 - 1:10"] }] }).error.code,
    "bad_slots",
  );
  assert.equal(
    patch({ days: [{ label: "D", date: "2027-11-20", times: [] }] }).error.code,
    "bad_slots",
  );
  assert.equal(
    patch({ days: [{ label: "D", date: "14/11/2027", times: ["1:00 - 1:10"] }] }).error.code,
    "bad_slots",
  );
  assert.equal(
    patch({ days: [{ label: "D", times: ["1:00 - 1:10"] }] }).error.code,
    "bad_slots",
    "a day without a date is refused",
  );
});

test(
  "Booking: enforces availability privacy, capacity, duplicates, and valid " + "timetable slots",
  () => {
    const w = boot();
    assert.deepEqual(w.api({ action: "getForm", slug: w.form.slug }).taken, {});
    assert.equal(w.book("4230001", sun(0)).ok, true);

    const pub = w.api({ action: "getForm", slug: w.form.slug });
    assert.deepEqual(pub.taken, { "week-11-sunday|12:30 - 12:50": 1 });
    assert.equal(JSON.stringify(pub).includes("4230001"), false, "no PII in public availability");

    assert.equal(w.book("4230002", sun(0)).error.code, "slot_taken");
    assert.equal(w.book("4230001", sun(1)).error.code, "duplicate");
    const badSlot = w.book("4230002", { day: "week-11-sunday", time: "9:00 - 9:20" });
    assert.equal(badSlot.error.code, "invalid");
    assert.equal(badSlot.error.details.slot.error, "invalid_slot");
    assert.equal(w.book("4230002", undefined).error.details.slot.error, "required");
    assert.equal(w.book("4230002", sun(1)).ok, true);

    // Capacity > 1 allows that many teams per slot.
    const cap = boot({
      days: [{ label: "Lab day", date: "2027-11-22", times: ["1:00 - 1:10"] }],
      capacity: 2,
    });
    const s = { day: "lab-day", time: "1:00 - 1:10" };
    assert.equal(cap.book("4230001", s).ok, true);
    assert.equal(cap.book("4230002", s).ok, true);
    assert.equal(cap.book("4230003", s).error.code, "slot_taken");
  },
);

test("Booking: a time with its own limit takes that many teams, others take the default", () => {
  const w = boot({
    days: [
      {
        label: "Lab day",
        date: "2027-11-22",
        times: ["10:00 - 10:20", "11:00 - 11:20"],
        capacities: { "10:00 - 10:20": 3, "11:00 - 11:20": 2 },
      },
    ],
    capacity: 2,
  });
  const at = (time) => ({ day: "lab-day", time });
  for (const code of ["4230001", "4230002", "4230003"]) {
    assert.equal(w.book(code, at("10:00 - 10:20")).ok, true, code + " at 10:00");
  }
  assert.equal(w.book("4230004", at("11:00 - 11:20")).ok, true);
  assert.equal(w.book("4230005", at("11:00 - 11:20")).ok, true);
  assert.equal(w.book("4230006", at("11:00 - 11:20")).error.code, "slot_taken");
  assert.equal(w.book("4230006", at("10:00 - 10:20")).error.code, "slot_taken");
});

test("Booking: a holder keeps its time when the limit drops below the bookings", () => {
  const w = boot({
    days: [
      {
        label: "Lab day",
        date: "2027-11-22",
        times: ["10:00 - 10:20", "11:00 - 11:20"],
        capacities: { "10:00 - 10:20": 2 },
      },
    ],
    capacity: 1,
  });
  const at = { day: "lab-day", time: "10:00 - 10:20" };
  const a = w.book("4230001", at);
  assert.equal(w.book("4230002", at).ok, true);
  const slots = w.admin({ action: "admin.forms.get", id: w.form.id }).form.slots;
  slots.days[0].capacities = { "10:00 - 10:20": 1 };
  assert.equal(w.admin({ action: "admin.forms.update", id: w.form.id, patch: { slots } }).ok, true);

  const kept = w.api({ action: "update", slug: w.form.slug, key: a.key, data: { slot: at } });
  assert.equal(kept.ok, true, "the holder's unchanged booking saves");
  const row = w
    .admin({ action: "admin.submissions", slug: w.form.slug })
    .submissions.find((r) => r.ref === a.ref);
  const byAdmin = w.admin({
    action: "admin.submission.update",
    slug: w.form.slug,
    submissionId: row.id,
    patch: { data: { slot: at } },
  });
  assert.equal(byAdmin.ok, true, "the admin's save of that booking passes too");
  assert.equal(w.book("4230003", at).error.code, "slot_taken", "a new booking is still refused");
});

/**
 * A lab day and an exam day, with one booking held at 10:00 on the lab day,
 * and `w.edit(fn)` to save the timetable the way the admin does.
 */
function bootRemoval() {
  const w = boot({
    days: [
      { label: "Lab day", date: "2027-11-22", times: ["10:00 - 10:20", "11:00 - 11:20"] },
      { label: "Exam day", date: "2027-11-23", times: ["10:00 - 10:20"] },
    ],
    capacity: 2,
  });
  w.edit = (fn) => {
    const slots = w.admin({ action: "admin.forms.get", id: w.form.id }).form.slots;
    fn(slots);
    assert.equal(
      w.admin({ action: "admin.forms.update", id: w.form.id, patch: { slots } }).ok,
      true,
    );
  };
  w.holder = w.book("4230001", { day: "lab-day", time: "10:00 - 10:20" });
  w.update = (slot) =>
    w.api({ action: "update", slug: w.form.slug, key: w.holder.key, data: { slot } });
  return w;
}

test("Booking: a day removed while the booking waits for the lock is refused", () => {
  const w = bootRemoval();
  const kept = w.admin({ action: "admin.forms.get", id: w.form.id }).form.slots.days;
  const dropLab = () => w.edit((s) => (s.days = s.days.filter((d) => d.id !== "lab-day")));
  w.beforeLock = dropLab;
  const late = w.book("4230002", { day: "lab-day", time: "11:00 - 11:20" });
  assert.equal(late.error?.code, "slot_past", "a new booking on the removed day");

  w.edit((s) => (s.days = kept));
  w.beforeLock = dropLab;
  const held = w.update({ day: "lab-day", time: "10:00 - 10:20" });
  assert.equal(held.ok, true, "the holder's unchanged booking still saves");
});

test("Booking: a time removed from a kept day while the booking waits is refused", () => {
  const w = bootRemoval();
  const dropTen = () => w.edit((s) => (s.days[0].times = ["11:00 - 11:20"]));
  w.beforeLock = dropTen;
  const late = w.book("4230002", { day: "lab-day", time: "10:00 - 10:20" });
  assert.equal(late.error?.code, "slot_past", "a new booking on the removed time");

  w.edit((s) => (s.days[0].times = ["10:00 - 10:20", "11:00 - 11:20"]));
  w.beforeLock = dropTen;
  const held = w.update({ day: "lab-day", time: "10:00 - 10:20" });
  assert.equal(held.ok, true, "the holder's unchanged booking still saves");
});

test("Slots: cleans per-time limits, drops unknown times and refuses bad values", () => {
  const w = boot();
  const patch = (capacities) =>
    w.admin({
      action: "admin.forms.update",
      id: w.form.id,
      patch: {
        slots: {
          days: [
            {
              label: "Day 1",
              date: "2027-11-22",
              times: ["10:00 - 10:20", "11:00 - 11:20"],
              capacities,
            },
          ],
          capacity: 2,
        },
      },
    });
  const saved = patch({ "11:00 - 11:20": 50, "10:00 - 10:20": 1, "9:00 - 9:20": 4 });
  assert.equal(saved.ok, true);
  assert.deepEqual(
    { ...saved.form.slots.days[0].capacities },
    { "10:00 - 10:20": 1, "11:00 - 11:20": 50 },
    "the bounds are kept and a time the day does not offer is dropped",
  );
  assert.equal(patch({}).form.slots.days[0].capacities, undefined, "an empty map is not stored");
  for (const bad of [0, 51, 2.5, "3", null]) {
    assert.equal(patch({ "10:00 - 10:20": bad }).error.code, "bad_slots", String(bad));
  }
  assert.equal(patch(["10:00 - 10:20"]).error.code, "bad_slots", "a list is not a map");
});

test("Slots: a past day keeps its per-time limits read-only", () => {
  const w = boot();
  const patch = (slots) =>
    w.admin({ action: "admin.forms.update", id: w.form.id, patch: { slots } });
  const day = {
    id: "day-a",
    label: "Day A",
    date: "2027-11-14",
    times: ["12:30 - 12:50", "13:00 - 13:20", "13:30 - 13:50"],
    capacities: { "12:30 - 12:50": 3, "13:00 - 13:20": 2 },
  };
  assert.equal(patch({ days: [day], capacity: 1 }).ok, true);
  const cur = w.admin({ action: "admin.forms.get", id: w.form.id }).form.slots;
  w.setNow("2027-11-17T10:00:00Z");
  assert.equal(patch(cur).ok, true, "the untouched past day saves again");
  const withLimits = (capacities) => {
    const next = JSON.parse(JSON.stringify(cur));
    if (capacities) next.days[0].capacities = capacities;
    else delete next.days[0].capacities;
    return patch(next);
  };
  assert.equal(
    withLimits({ "13:00 - 13:20": 2, "12:30 - 12:50": 3 }).ok,
    true,
    "the same limits in another key order still match",
  );
  for (const { limits, why } of [
    { limits: { "12:30 - 12:50": 4, "13:00 - 13:20": 2 }, why: "a changed limit" },
    { limits: null, why: "removed limits" },
    {
      limits: { "12:30 - 12:50": 3, "13:00 - 13:20": 2, "13:30 - 13:50": 2 },
      why: "an added limit",
    },
  ]) {
    assert.equal(withLimits(limits).error.code, "bad_slots", why + " is refused");
  }
});

test("Booking: key moves, cancels, respects edit permissions, and tracks removed slots", () => {
  const w = boot();
  const a = w.book("4230001", sun(0));
  const opened = w.api({ action: "lookup", slug: w.form.slug, key: a.key });
  assert.deepEqual([opened.canEdit, opened.slotOnly, opened.canDelete], [true, true, true]);

  // Default key moves only the slot and ignores forged project title.
  assert.equal(
    w.api({
      action: "update",
      slug: w.form.slug,
      key: a.key,
      data: { slot: sun(2), title: "Not Their Project" },
    }).ok,
    true,
  );
  const row = w.admin({ action: "admin.submissions", slug: w.form.slug }).submissions[0];
  assert.deepEqual([row.data.slot.time, row.title], [sun(2).time, "Library System"]);
  assert.equal(w.book("4230002", sun(0)).ok, true, "vacated slot is free");

  // Cancelling frees the slot immediately.
  assert.equal(w.api({ action: "remove", slug: w.form.slug, key: a.key }).removed, true);
  assert.equal(w.book("4230003", sun(2)).ok, true);

  // With edit and delete both disabled, lookup is read-only and update is rejected.
  w.admin({
    action: "admin.forms.update",
    id: w.form.id,
    patch: { editKey: { enabled: true, days: 7, allowEdit: false, allowDelete: false } },
  });
  const locked = w.book("4230004", sun(1));
  const seen = w.api({ action: "lookup", slug: w.form.slug, key: locked.key });
  assert.deepEqual([seen.canEdit, seen.slotOnly, seen.canDelete], [false, false, false]);
  assert.equal(
    w.api({ action: "update", slug: w.form.slug, key: locked.key, data: { slot: sun(2) } }).error
      .code,
    "edit_disabled",
  );

  // With full editing enabled, moving respects taken slots and frees the vacated slot.
  w.admin({
    action: "admin.forms.update",
    id: w.form.id,
    patch: { editKey: { enabled: true, days: 7, allowEdit: true, allowDelete: true } },
  });
  const fullData = (slot) => ({
    email: "a@b.com",
    leader_name: "أحمد محمد محمود أحمد",
    leader_code: "4230004",
    phone: "01012345678",
    major: "حاسبات",
    level: "صفر / الأولى",
    section: "4C-TH1",
    curriculum: "2020",
    title: "Library System",
    slot,
  });
  assert.equal(
    w.api({ action: "update", slug: w.form.slug, key: locked.key, data: fullData(sun(2)) }).error
      .code,
    "slot_taken",
  );
  const tue = { day: "week-11-tuesday", time: "12:30 - 12:50" };
  assert.equal(
    w.api({ action: "update", slug: w.form.slug, key: locked.key, data: fullData(tue) }).ok,
    true,
  );
  const taken = w.api({ action: "getForm", slug: w.form.slug }).taken;
  assert.equal(taken["week-11-sunday|12:55 - 13:15"], undefined);
  assert.equal(taken["week-11-tuesday|12:30 - 12:50"], 1);

  // Removing a slot from the timetable still counts bookings left on it.
  w.admin({
    action: "admin.forms.update",
    id: w.form.id,
    patch: {
      slots: {
        days: [{ label: "Week 11 - Sunday", date: "2027-11-24", times: ["12:55 - 13:15"] }],
        capacity: 1,
      },
    },
  });
  assert.equal(
    w.admin({ action: "admin.forms.get", id: w.form.id }).taken["week-11-sunday|12:30 - 12:50"],
    1,
  );
});

test(
  "Booking: refuses past days and started slots today while letting existing " + "bookings stay",
  () => {
    const w = boot();
    w.setNow("2027-11-13T10:00:00Z");
    const a = w.book("4230001", sun(0));

    // Today at 12:40 local (10:40Z): 12:30 has started, 12:55 is still open.
    w.setNow("2027-11-14T10:40:00Z");
    assert.equal(w.book("4230002", sun(0)).error.code, "slot_past", "12:30");
    assert.equal(w.book("4230002", sun(1)).ok, true, "12:55 is still open");

    // Next day: past day refuses new bookings and moves, while keeping the slot already held.
    w.setNow("2027-11-15T10:00:00Z");
    assert.equal(w.book("4230003", sun(2)).error.code, "slot_past");
    const edit = (slot) =>
      w.api({ action: "update", slug: w.form.slug, key: a.key, data: { slot } });
    assert.equal(edit(sun(0)).ok, true, "the slot it holds is kept");
    assert.equal(edit(sun(2)).error.code, "slot_past");
  },
);

test("Slots: 24h format, dayCutoff, and per-day custom hours persist across saves", () => {
  const w = boot({
    format: "24h",
    dayCutoff: 3,
    pattern: { start: "22:00", end: "01:00", length: 30, gap: 0 },
    days: [
      {
        label: "Sunday 14 Nov",
        date: "2027-11-14",
        hours: { start: "22:00", end: "01:00", length: 30, gap: 0 },
        times: ["22:00 - 22:30", "23:30 - 00:00", "00:00 - 00:30", "00:30 - 01:00"],
      },
    ],
    capacity: 2,
  });
  const saved = w.admin({ action: "admin.forms.get", id: w.form.id }).form.slots;
  assert.equal(saved.format, "24h");
  assert.equal(saved.dayCutoff, 3);
  assert.deepEqual(saved.days[0].hours, { start: "22:00", end: "01:00", length: 30, gap: 0 });
  assert.equal(
    w.book("4230001", { day: "sunday-14-nov", time: "00:30 - 01:00" }).ok,
    true,
    "post-midnight slot is bookable",
  );
});

test(
  "Slots: past dates are blocked on save while untouched historical days " +
    "are grandfathered, and impossible/duplicate/malformed inputs fail",
  () => {
    const w = boot();
    const patch = (slots) =>
      w.admin({ action: "admin.forms.update", id: w.form.id, patch: { slots } });

    assert.equal(
      patch({
        days: [{ label: "Old", date: "2020-01-05", times: ["12:30 - 12:50"] }],
        capacity: 1,
      }).error.code,
      "bad_slots",
      "adding a past date is refused",
    );
    assert.equal(
      patch({
        days: [{ label: "Bad Cal", date: "2027-02-31", times: ["12:30 - 12:50"] }],
        capacity: 1,
      }).error.code,
      "bad_slots",
      "impossible calendar date is refused",
    );
    assert.equal(
      patch({
        days: [
          { label: "One", date: "2027-11-18", times: ["12:30 - 12:50"] },
          { label: "Two", date: "2027-11-18", times: ["13:00 - 13:20"] },
        ],
        capacity: 1,
      }).error.code,
      "bad_slots",
      "duplicate dates are refused",
    );
    assert.equal(
      patch({
        days: [{ label: "Pipe", date: "2027-11-18", times: ["12:30|12:50"] }],
        capacity: 1,
      }).error.code,
      "bad_slots",
      "pipe delimiter in time is refused",
    );
    assert.equal(
      patch({
        days: [{ label: "Bad Time No Format", date: "2027-11-18", times: ["25:00 - 26:00"] }],
        capacity: 1,
      }).error.code,
      "bad_slots",
      "malformed time string is refused even when patch omits format",
    );
    const noFmt = patch({
      days: [{ label: "Implicit 24h", date: "2027-11-18", times: ["10:00 - 11:00"] }],
      capacity: 1,
    });
    assert.equal(noFmt.ok, true);
    assert.equal(noFmt.form.slots.format, "24h", "server always persists 24h format");

    // Seed two saved days, then advance clock past both to test strict grandfathering.
    assert.equal(
      patch({
        days: [
          { id: "day-a", label: "Day A", date: "2027-11-14", times: ["12:30 - 12:50"] },
          { id: "day-b", label: "Day B", date: "2027-11-15", times: ["13:00 - 13:20"] },
        ],
        capacity: 1,
      }).ok,
      true,
    );
    const cur = w.admin({ action: "admin.forms.get", id: w.form.id }).form.slots;
    w.setNow("2027-11-17T10:00:00Z");
    assert.equal(
      patch({
        ...cur,
        days: [
          ...cur.days,
          { label: "Week 12 - Sunday", date: "2027-11-21", times: ["12:30 - 12:50"] },
        ],
      }).ok,
      true,
      "untouched historical past days survive adding a new upcoming day",
    );
    const mutated = JSON.parse(JSON.stringify(cur));
    mutated.days[0].times = ["14:00 - 14:20"];
    assert.equal(patch(mutated).error.code, "bad_slots", "editing a past day's slots is refused");

    // Security: saved past day id cannot unlock a different past date, nor vice versa.
    assert.equal(
      patch({
        days: [
          { id: "day-a", label: "Spoofed Date", date: "2027-11-10", times: ["12:30 - 12:50"] },
        ],
        capacity: 1,
      }).error.code,
      "bad_slots",
      "saved past id cannot unlock a different past date",
    );
    assert.equal(
      patch({
        days: [
          { id: "other-id", label: "Spoofed Id", date: "2027-11-14", times: ["12:30 - 12:50"] },
        ],
        capacity: 1,
      }).error.code,
      "bad_slots",
      "saved past date cannot pass under a different id",
    );
  },
);

test("Booking: overnight slots remain bookable past midnight without hours or pattern", () => {
  const w = boot({
    dayCutoff: 2,
    days: [
      {
        label: "Sunday 14 Nov",
        date: "2027-11-14",
        times: ["00:00 - 00:30", "00:30 - 01:00"],
        overnightTimes: ["00:00 - 00:30", "00:30 - 01:00"],
      },
    ],
    capacity: 1,
  });
  // Egypt is UTC+2 in November -> 22:15Z on Nov 14 is 00:15 local on Nov 15.
  w.setNow("2027-11-14T22:15:00Z");
  assert.equal(
    w.book("4230001", { day: "sunday-14-nov", time: "00:00 - 00:30" }).error.code,
    "slot_past",
  );
  assert.equal(
    w.book("4230001", { day: "sunday-14-nov", time: "00:30 - 01:00" }).ok,
    true,
    "00:30 slot is still open at 00:15 via stored overnightTimes alone",
  );
  // Server and admin share the same past-date rule: yesterday's live overnight day is read-only.
  const cur = w.admin({ action: "admin.forms.get", id: w.form.id }).form.slots;
  assert.equal(
    w.admin({
      action: "admin.forms.update",
      id: w.form.id,
      patch: {
        slots: {
          ...cur,
          days: [{ ...cur.days[0], times: ["00:30 - 01:00"], overnightTimes: ["00:30 - 01:00"] }],
        },
      },
    }).error.code,
    "bad_slots",
    "mutating yesterday's live overnight day is refused",
  );
});
