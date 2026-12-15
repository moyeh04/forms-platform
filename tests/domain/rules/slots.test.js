const test = require("node:test");
const assert = require("node:assert/strict");
const R = require("../../../domain/rules/index.js");

test(
  "Slots: 24h generation, overnight/midnight ranges, impossible dates, and " + "cutoff checks",
  () => {
    const slots = R.generateSlots({ start: "12:30", end: "15:30", length: 20, gap: 5 });
    assert.deepEqual(slots.slice(0, 3), ["12:30 - 12:50", "12:55 - 13:15", "13:20 - 13:40"]);
    assert.equal(R.generateSlots({ start: "10:00", end: "09:00", length: 10 }).length, 0);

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
      R.generateSlots({ start: "22:00", end: "01:00", length: 30, gap: 0, dayCutoff: 0 }).length,
      0,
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

    for (const bad of ["2026-02-31", "2026-04-31", "2027-02-29"]) {
      assert.equal(R.shiftDate(bad, 0), "", bad);
    }
    assert.equal(R.shiftDate("2028-02-29", 1), "2028-03-01");
    const base = { length: 30, gap: 0, dayCutoff: 2 };
    for (const [start, end] of [
      ["00:00", "00:00"],
      ["01:00", "01:00"],
      ["02:00", "01:00"],
    ]) {
      assert.deepEqual(R.generateSlots({ ...base, start, end }), []);
    }
  },
);

test("Slots: AM/PM and 24h display formatting, overnight labels, clockText, and hasToday", () => {
  assert.equal(R.formatSlot("10:00 - 11:00"), "10:00 AM - 11:00 AM");
  assert.equal(R.formatSlot("22:00 - 22:30"), "10:00 PM - 10:30 PM");
  assert.equal(R.formatSlot("23:30 - 00:00"), "11:30 PM - 12:00 AM");
  assert.equal(R.formatSlot("00:00 - 00:30"), "12:00 AM - 12:30 AM");
  assert.equal(R.formatSlot("22:00 - 22:30", { display: "24h" }), "22:00 - 22:30");

  const onlyAfter = {
    date: "2026-11-08",
    times: ["00:00 - 00:30", "00:30 - 01:00"],
    overnightTimes: ["00:00 - 00:30", "00:30 - 01:00"],
  };
  assert.equal(R.formatSlotLabel(onlyAfter, "00:30 - 01:00"), "12:30 AM - 1:00 AM (2026-11-09)");
  assert.deepEqual(
    [R.clockText(0), R.clockText(1798), R.clockText(3661)],
    ["00:00:00", "00:29:58", "01:01:01"],
  );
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

test("Slots: capacity, weeksForward, daytime and overnight post-midnight past checks", () => {
  assert.equal(R.slotRoom({ slots: { capacity: 3 } }, { "d|1": 2 }, "d|1"), 1);
  assert.equal(R.slotRoom({ slots: { capacity: 3 } }, { "d|1": 5 }, "d|1"), 0);
  assert.equal(R.slotRoom({ slots: {} }, {}, "d|1"), 1);

  assert.equal(R.isPastDate("2026-11-04", "2026-11-05"), true);
  assert.equal(R.isPastDate("2026-11-05", "2026-11-05"), false);
  assert.equal(R.isPastDate("2026-11-06", "2026-11-05"), false);
  assert.equal(R.isPastDate("", "2026-11-05"), false);
  assert.equal(R.weeksForward("2026-11-01", "2026-11-18"), 3);
  assert.equal(R.weeksForward("2026-11-20", "2026-11-18"), 1);

  const day = {
    date: "2026-11-07",
    times: ["12:30 - 12:50", "12:55 - 13:15", "13:20 - 13:40"],
  };
  assert.deepEqual(R.slotStarts(day.times), [750, 775, 800]);
  assert.deepEqual(
    R.slotStarts(["09:00 - 09:20", "11:40 - 12:00", "12:00 - 12:20"]),
    [540, 700, 720],
  );
  const at = (time) => ({ date: "2026-11-07", time });
  assert.equal(R.isPastSlot(day, "12:30 - 12:50", at("12:30")), true);
  assert.equal(R.isPastSlot(day, "12:55 - 13:15", at("12:30")), false);
  assert.equal(R.isPastDay(day, at("13:19")), false);
  assert.equal(R.isPastDay(day, at("13:20")), true);
  assert.equal(R.isPastSlot(day, "12:30 - 12:50", { date: "2026-11-06", time: "23:00" }), false);

  const late = {
    date: "2026-11-08",
    times: ["23:00 - 23:30", "23:30 - 00:00", "00:00 - 00:30", "00:30 - 01:00"],
    overnightTimes: ["00:00 - 00:30", "00:30 - 01:00"],
  };
  assert.deepEqual(R.slotStarts(late.times, late.overnightTimes), [1380, 1410, 1440, 1470]);
  assert.equal(R.isOvernightSlot(late, "23:30 - 00:00"), false);
  assert.equal(R.isOvernightSlot(late, "00:00 - 00:30"), true);
  assert.equal(R.isPastSlot(late, "00:30 - 01:00", { date: "2026-11-09", time: "00:15" }), false);
  assert.equal(R.isPastDay(late, { date: "2026-11-09", time: "00:15" }), false);
  assert.equal(R.isPastSlot(late, "00:00 - 00:30", { date: "2026-11-09", time: "00:15" }), true);
  assert.equal(R.isPastDay(late, { date: "2026-11-09", time: "00:30" }), true);

  // Post-midnight-only day with neither hours nor pattern relies solely on overnightTimes.
  const onlyAfter = {
    date: "2026-11-08",
    times: ["00:00 - 00:30", "00:30 - 01:00"],
    overnightTimes: ["00:00 - 00:30", "00:30 - 01:00"],
  };
  assert.deepEqual(R.slotStarts(onlyAfter.times, onlyAfter.overnightTimes), [1440, 1470]);
  assert.equal(R.isOvernightSlot(onlyAfter, "00:30 - 01:00"), true);
  assert.equal(
    R.isPastSlot(onlyAfter, "00:30 - 01:00", { date: "2026-11-09", time: "00:15" }),
    false,
  );
  assert.equal(
    R.isPastSlot(onlyAfter, "99:99 - 99:99", { date: "2026-11-08", time: "22:00" }),
    true,
  );
});

test("Slots: a time with its own limit overrides the form default, others keep it", () => {
  const form = {
    slots: {
      capacity: 2,
      days: [
        { id: "d", times: ["10:00 - 10:20", "11:00 - 11:20"], capacities: { "10:00 - 10:20": 3 } },
      ],
    },
  };
  assert.equal(R.slotCapacity(form, "d", "10:00 - 10:20"), 3);
  assert.equal(R.slotCapacity(form, "d", "11:00 - 11:20"), 2);
  assert.equal(R.slotCapacity(form, "gone", "10:00 - 10:20"), 2, "an unknown day uses the default");
  assert.equal(R.slotCapacity({ slots: {} }, "d", "10:00 - 10:20"), 1);
  const newDay = { times: ["10:00 - 10:20"], capacities: { "10:00 - 10:20": 4 } };
  assert.equal(R.capacityOf(newDay, 2, "10:00 - 10:20"), 4, "a day with no id yet");
  assert.equal(R.capacityOf(newDay, 2, "12:00 - 12:20"), 2);

  const counts = { "d|10:00 - 10:20": 2, "d|11:00 - 11:20": 2 };
  assert.equal(R.slotRoom(form, counts, "d|10:00 - 10:20"), 1);
  assert.equal(R.slotRoom(form, counts, "d|11:00 - 11:20"), 0);
});

test("Slots: a stored limit that is not a whole number from 1 up falls back to the default", () => {
  const at = "10:00 - 10:20";
  for (const bad of ["99", "x", 0, -1, 2.5]) {
    assert.equal(R.capacityOf({ capacities: { [at]: bad } }, 2, at), 2, JSON.stringify(bad));
  }
  const inherited = { capacities: Object.create({ [at]: 9 }) };
  assert.equal(R.capacityOf(inherited, 2, at), 2, "an inherited key");
  assert.equal(R.capacityOf({ capacities: { [at]: 7 } }, 2, at), 7, "an own whole number is used");
});

test("Slots: validateSlot handles optional empty, required empty, and valid choice", () => {
  const ctx = { form: { slots: { days: [{ id: "sun", times: ["10:00 - 10:30"] }] } } };
  assert.deepEqual(R.validateSlot({ required: false }, null, ctx), { ok: true, value: null });
  assert.deepEqual(R.validateSlot({ required: true }, null, ctx), { ok: false, error: "required" });
  assert.deepEqual(R.validateSlot({ required: true }, { day: "sun", time: "10:00 - 10:30" }, ctx), {
    ok: true,
    value: { day: "sun", time: "10:00 - 10:30" },
  });
});
