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

test("Slots: configuration is cleaned and gets stable day ids", () => {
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
});

test("Slots: bad configuration is rejected with a clear message", () => {
  const w = boot();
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
    patch({
      days: [{ label: "D", date: "14/11/2027", times: ["1:00 - 1:10"] }],
    }).error.code,
    "bad_slots",
  );
  assert.equal(
    patch({ days: [{ label: "D", times: ["1:00 - 1:10"] }] }).error.code,
    "bad_slots",
    "a day without a date is refused",
  );
});

test("Availability: public form reports counts only, never names", () => {
  const w = boot();
  assert.deepEqual(w.api({ action: "getForm", slug: w.form.slug }).taken, {});
  w.book("4230001", sun(0));
  const res = w.api({ action: "getForm", slug: w.form.slug });
  assert.deepEqual(res.taken, { "week-11-sunday|12:30 - 12:50": 1 });
  assert.equal(JSON.stringify(res).includes("4230001"), false);
});

test("Booking: a slot can be taken once, then it is refused", () => {
  const w = boot();
  assert.equal(w.book("4230001", sun(0)).ok, true);
  const second = w.book("4230002", sun(0));
  assert.equal(second.error.code, "slot_taken");
  assert.equal(w.book("4230002", sun(1)).ok, true);
});

test("Booking: the same leader cannot hold two slots", () => {
  const w = boot();
  w.book("4230001", sun(0));
  assert.equal(w.book("4230001", sun(1)).error.code, "duplicate");
});

test("Booking: a slot that is not on the timetable is refused", () => {
  const w = boot();
  const r = w.book("4230001", { day: "week-11-sunday", time: "9:00 - 9:20" });
  assert.equal(r.error.code, "invalid");
  assert.equal(r.error.details.slot.error, "invalid_slot");
  assert.equal(w.book("4230001", undefined).error.details.slot.error, "required");
});

test("Booking: capacity above one allows that many teams per slot", () => {
  const w = boot({
    days: [{ label: "Lab day", date: "2027-11-22", times: ["1:00 - 1:10"] }],
    capacity: 2,
  });
  const s = { day: "lab-day", time: "1:00 - 1:10" };
  assert.equal(w.book("4230001", s).ok, true);
  assert.equal(w.book("4230002", s).ok, true);
  assert.equal(w.book("4230003", s).error.code, "slot_taken");
});

test("Booking: cancelling with the key frees the slot for someone else", () => {
  const w = boot();
  const a = w.book("4230001", sun(0));
  assert.equal(w.book("4230002", sun(0)).error.code, "slot_taken");
  assert.equal(w.api({ action: "remove", slug: w.form.slug, key: a.key }).removed, true);
  assert.deepEqual(w.api({ action: "getForm", slug: w.form.slug }).taken, {});
  assert.equal(w.book("4230002", sun(0)).ok, true);
});

test("Booking: by default a key moves a booking to another time and changes nothing else", () => {
  const w = boot();
  const a = w.book("4230001", sun(0));
  const opened = w.api({ action: "lookup", slug: w.form.slug, key: a.key });
  assert.deepEqual([opened.canEdit, opened.slotOnly, opened.canDelete], [true, true, true]);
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
  assert.equal(w.book("4230002", sun(0)).ok, true, "the time it left is free");
});

test("Booking: with editing and cancelling both off, a key only shows the booking", () => {
  const w = boot(null, {
    editKey: { enabled: true, days: 7, allowEdit: false, allowDelete: false },
  });
  const a = w.book("4230001", sun(0));
  const opened = w.api({ action: "lookup", slug: w.form.slug, key: a.key });
  assert.deepEqual([opened.canEdit, opened.slotOnly, opened.canDelete], [false, false, false]);
  assert.equal(
    w.api({
      action: "update",
      slug: w.form.slug,
      key: a.key,
      data: { slot: sun(2) },
    }).error.code,
    "edit_disabled",
  );
});

test("Booking: when editing is allowed, moving frees the old slot and respects taken ones", () => {
  const w = boot(null, {
    editKey: { enabled: true, days: 7, allowEdit: true, allowDelete: true },
  });
  const a = w.book("4230001", sun(0));
  w.book("4230002", sun(1));
  const data = (slot) => ({
    email: "a@b.com",
    leader_name: "أحمد محمد محمود أحمد",
    leader_code: "4230001",
    phone: "01012345678",
    major: "حاسبات",
    level: "صفر / الأولى",
    section: "4C-TH1",
    curriculum: "2020",
    title: "Library System",
    slot,
  });
  assert.equal(
    w.api({
      action: "update",
      slug: w.form.slug,
      key: a.key,
      data: data(sun(1)),
    }).error.code,
    "slot_taken",
  );
  assert.equal(
    w.api({
      action: "update",
      slug: w.form.slug,
      key: a.key,
      data: data(sun(2)),
    }).ok,
    true,
  );
  const taken = w.api({ action: "getForm", slug: w.form.slug }).taken;
  assert.equal(taken["week-11-sunday|12:30 - 12:50"], undefined);
  assert.equal(taken["week-11-sunday|13:20 - 13:40"], 1);
});

test(
  "Slots: a booking on a removed slot is still counted, so the " +
    "timetable can say it is left without a time",
  () => {
    const w = boot();
    w.book("4230001", sun(0));
    w.admin({
      action: "admin.forms.update",
      id: w.form.id,
      patch: {
        slots: {
          days: [
            {
              label: "Week 11 - Sunday",
              date: "2027-11-24",
              times: ["12:55 - 13:15"],
            },
          ],
          capacity: 1,
        },
      },
    });
    assert.deepEqual(
      { ...w.admin({ action: "admin.forms.get", id: w.form.id }).taken },
      { "week-11-sunday|12:30 - 12:50": 1 },
    );
  },
);

test("Booking: a day that is over is refused; a booking on it stays", () => {
  const w = boot();
  w.setNow("2027-11-13T10:00:00Z");
  const a = w.book("4230001", sun(0));
  w.setNow("2027-11-15T10:00:00Z");
  assert.equal(w.book("4230002", sun(1)).error.code, "slot_past");
  const edit = (slot) => w.api({ action: "update", slug: w.form.slug, key: a.key, data: { slot } });
  assert.equal(edit(sun(0)).ok, true, "the slot it holds is kept");
  assert.equal(edit(sun(2)).error.code, "slot_past");
});

test("Booking: a time of today is refused once it has started", () => {
  const w = boot();
  w.setNow("2027-11-14T10:40:00Z");
  assert.equal(w.book("4230001", sun(0)).error.code, "slot_past", "12:30");
  assert.equal(w.book("4230001", sun(1)).ok, true, "12:55 is still open");
});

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
