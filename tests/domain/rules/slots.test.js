const test = require("node:test");
const assert = require("node:assert/strict");
const R = require("../../../domain/rules/index.js");

test("Slots: generator outputs canonical 24-hour slots and explicit overnight markers", () => {
  const slots = R.generateSlots({
    start: "12:30",
    end: "15:30",
    length: 20,
    gap: 5,
  });
  assert.deepEqual(slots.slice(0, 3), ["12:30 - 12:50", "12:55 - 13:15", "13:20 - 13:40"]);
  assert.equal(R.generateSlots({ start: "10:00", end: "09:00", length: 10 }).length, 0);
  const late = R.generateDaySlots({
    start: "23:00",
    end: "01:00",
    length: 30,
    gap: 0,
    dayCutoff: 2,
  });
  assert.deepEqual(late.times, [
    "23:00 - 23:30",
    "23:30 - 00:00",
    "00:00 - 00:30",
    "00:30 - 01:00",
  ]);
  assert.deepEqual(late.overnightTimes, ["00:00 - 00:30", "00:30 - 01:00"]);
});

test("Slots: the room left is the capacity less the other bookings", () => {
  const form = { slots: { capacity: 3 } };
  assert.equal(R.slotRoom(form, { "d|1": 2 }, "d|1"), 1);
  assert.equal(R.slotRoom(form, { "d|1": 5 }, "d|1"), 0, "never below none");
  assert.equal(
    R.slotRoom({ slots: {} }, {}, "d|1"),
    1,
    "one booking a slot when no capacity is set",
  );
});

test("Slots: a day before today is over; today and later are not", () => {
  assert.equal(R.isPastDate("2026-11-04", "2026-11-05"), true);
  assert.equal(R.isPastDate("2026-11-05", "2026-11-05"), false);
  assert.equal(R.isPastDate("2026-11-06", "2026-11-05"), false);
  assert.equal(R.isPastDate("", "2026-11-05"), false, "no date is not over");
  assert.equal(R.weeksForward("2026-11-01", "2026-11-18"), 3, "jumps to first Sunday >= today");
  assert.equal(R.weeksForward("2026-11-20", "2026-11-18"), 1, "future date advances by 1 week");
});

test("Slots: a time of today is past once it starts", () => {
  const day = {
    date: "2026-11-07",
    times: ["12:30 - 12:50", "12:55 - 13:15", "13:20 - 13:40"],
  };
  assert.deepEqual(R.slotStarts(day.times), [750, 775, 800], "afternoon");
  assert.deepEqual(
    R.slotStarts(["09:00 - 09:20", "11:40 - 12:00", "12:00 - 12:20"]),
    [540, 700, 720],
    "a morning that runs past noon",
  );
  const at = (time) => ({ date: "2026-11-07", time });
  assert.equal(R.isPastSlot(day, "12:30 - 12:50", at("12:30")), true);
  assert.equal(R.isPastSlot(day, "12:55 - 13:15", at("12:30")), false);
  assert.equal(R.isPastSlot(day, "13:20 - 13:40", at("13:19")), false);
  assert.equal(R.isPastDay(day, at("13:19")), false);
  assert.equal(R.isPastDay(day, at("13:20")), true);
  assert.equal(
    R.isPastSlot(day, "12:30 - 12:50", { date: "2026-11-06", time: "23:00" }),
    false,
    "a later day is open",
  );
});

test(
  "Slots: overnight and midnight-ending 24h ranges include " +
    "23:30 - 00:00 and post-midnight slots",
  () => {
    const midnight = R.generateDaySlots({
      start: "22:00",
      end: "00:00",
      length: 30,
      gap: 0,
      dayCutoff: 2,
    });
    assert.deepEqual(midnight.times, [
      "22:00 - 22:30",
      "22:30 - 23:00",
      "23:00 - 23:30",
      "23:30 - 00:00",
    ]);
    assert.deepEqual(midnight.overnightTimes, []);
    const overnight = R.generateDaySlots({
      start: "22:00",
      end: "01:00",
      length: 30,
      gap: 0,
      dayCutoff: 2,
    });
    assert.deepEqual(overnight.times, [
      "22:00 - 22:30",
      "22:30 - 23:00",
      "23:00 - 23:30",
      "23:30 - 00:00",
      "00:00 - 00:30",
      "00:30 - 01:00",
    ]);
    assert.deepEqual(overnight.overnightTimes, ["00:00 - 00:30", "00:30 - 01:00"]);
    assert.deepEqual(R.generateSlots({ start: "21:59", end: "23:59", length: 30, gap: 0 }), [
      "21:59 - 22:29",
      "22:29 - 22:59",
      "22:59 - 23:29",
      "23:29 - 23:59",
    ]);
    assert.equal(
      R.generateSlots({
        start: "22:00",
        end: "01:00",
        length: 30,
        gap: 0,
        dayCutoff: 0,
      }).length,
      0,
      "dayCutoff 0 refuses slots past midnight",
    );
    assert.deepEqual(R.analyzeRange("22:00", "03:00", 2), {
      valid: false,
      start: 1320,
      end: NaN,
      overnight: false,
      overCutoff: true,
      neededCutoff: 3,
    });
    assert.equal(R.analyzeRange("02:00", "01:00", 2).overCutoff, false);
  },
);

test("Slots: formatSlot always formats 24h input as AM/PM unless 24h display is asked", () => {
  assert.equal(R.formatSlot("10:00 - 11:00"), "10:00 AM - 11:00 AM");
  assert.equal(R.formatSlot("22:00 - 22:30"), "10:00 PM - 10:30 PM");
  assert.equal(R.formatSlot("23:30 - 00:00"), "11:30 PM - 12:00 AM");
  assert.equal(R.formatSlot("00:00 - 00:30"), "12:00 AM - 12:30 AM");
  assert.equal(R.formatSlot("22:00 - 22:30", { display: "24h" }), "22:00 - 22:30");
});

test("Slots: overnight slots stay open past midnight until their actual start time", () => {
  const day = {
    date: "2026-11-08",
    times: ["23:00 - 23:30", "23:30 - 00:00", "00:00 - 00:30", "00:30 - 01:00"],
    overnightTimes: ["00:00 - 00:30", "00:30 - 01:00"],
  };
  assert.deepEqual(R.slotStarts(day.times, day.overnightTimes), [1380, 1410, 1440, 1470]);
  assert.equal(R.isOvernightSlot(day, "23:30 - 00:00"), false);
  assert.equal(R.isOvernightSlot(day, "00:00 - 00:30"), true);
  assert.equal(R.isPastSlot(day, "00:30 - 01:00", { date: "2026-11-09", time: "00:15" }), false);
  assert.equal(R.isPastDay(day, { date: "2026-11-09", time: "00:15" }), false);
  assert.equal(R.isPastSlot(day, "00:00 - 00:30", { date: "2026-11-09", time: "00:15" }), true);
  assert.equal(R.isPastDay(day, { date: "2026-11-09", time: "00:30" }), true);
});

test(
  "Slots: rejects impossible dates, zero/inverted overnight ranges, and " +
    "handles post-midnight-only days with neither hours nor pattern",
  () => {
    assert.equal(R.shiftDate("2026-02-31", 0), "", "February 31 is rejected");
    assert.equal(R.shiftDate("2026-04-31", 0), "", "April 31 is rejected");
    assert.equal(R.shiftDate("2027-02-29", 0), "", "non-leap Feb 29 is rejected");
    assert.equal(R.shiftDate("2028-02-29", 1), "2028-03-01", "leap day shifts cleanly");

    const base = { length: 30, gap: 0, dayCutoff: 2 };
    assert.deepEqual(R.generateSlots({ ...base, start: "00:00", end: "00:00" }), []);
    assert.deepEqual(R.generateSlots({ ...base, start: "01:00", end: "01:00" }), []);
    assert.deepEqual(R.generateSlots({ ...base, start: "02:00", end: "01:00" }), []);

    // Neither hours nor pattern: overnight fact comes solely from stored overnightTimes.
    const onlyAfter = {
      date: "2026-11-08",
      times: ["00:00 - 00:30", "00:30 - 01:00"],
      overnightTimes: ["00:00 - 00:30", "00:30 - 01:00"],
    };
    assert.deepEqual(
      R.slotStarts(onlyAfter.times, onlyAfter.overnightTimes),
      [1440, 1470],
      "post-midnight-only slots roll into the next calendar day without hours or pattern",
    );
    assert.equal(R.isOvernightSlot(onlyAfter, "00:30 - 01:00"), true);
    assert.equal(
      R.isPastSlot(onlyAfter, "00:30 - 01:00", { date: "2026-11-09", time: "00:15" }),
      false,
    );
    assert.equal(
      R.isPastSlot(onlyAfter, "99:99 - 99:99", { date: "2026-11-08", time: "22:00" }),
      true,
      "unknown slot string is treated as unavailable",
    );
    assert.equal(
      R.formatSlotLabel(onlyAfter, "00:30 - 01:00"),
      "12:30 AM - 1:00 AM (2026-11-09)",
      "overnight label carries its effective calendar date",
    );
  },
);

test("Slots: optional empty slot validates as null while required empty fails", () => {
  const ctx = { form: { slots: { days: [{ id: "sun", times: ["10:00 - 10:30"] }] } } };
  assert.deepEqual(R.validateSlot({ required: false }, null, ctx), { ok: true, value: null });
  assert.deepEqual(R.validateSlot({ required: true }, null, ctx), { ok: false, error: "required" });
  assert.deepEqual(R.validateSlot({ required: true }, { day: "sun", time: "10:00 - 10:30" }, ctx), {
    ok: true,
    value: { day: "sun", time: "10:00 - 10:30" },
  });
});

test("Slots: clockText formats HH:MM:SS and hasToday detects today", () => {
  assert.equal(R.clockText(0), "00:00:00");
  assert.equal(R.clockText(1798), "00:29:58");
  assert.equal(R.clockText(3661), "01:01:01");
  assert.equal(
    R.hasToday({ kind: "reservation", today: "2026-11-08", days: [{ date: "2026-11-08" }] }),
    true,
  );
  assert.equal(
    R.hasToday({
      kind: "reservation",
      today: "2026-11-09",
      days: [{ date: "2026-11-08" }],
      rows: [{ effectiveDate: "2026-11-09" }],
    }),
    true,
  );
  assert.equal(
    R.hasToday({ kind: "team", today: "2026-11-08", days: [{ date: "2026-11-08" }] }),
    false,
  );
});
