const test = require("node:test");
const assert = require("node:assert/strict");
const { settle } = require("../harness/dom.js");
const { boot, openAdmin, person } = require("../harness/admin-page.js");

/**
 * Moves the timetable calendar to a month, written as it is shown: "March
 * 2028".
 */
function showMonth(p, month) {
  for (let i = 0; i < 240 && p.$(".tt-cal-month").textContent !== month; i++)
    p.click('[name="cal-next"]');
  assert.equal(p.$(".tt-cal-month").textContent, month);
}

/** Picks an HH:MM value on a paired Hour/Minute timePicker. */
function pickTime(p, prefix, hhmm) {
  const [h, m] = hhmm.split(":");
  p.pick(`${prefix}-h`, h);
  p.pick(`${prefix}-m`, m);
}

/** Reads the combined HH:MM value of a paired Hour/Minute timePicker. */
function readTime(p, prefix) {
  return `${p.$(`[name="${prefix}-h"]`).value}:${p.$(`[name="${prefix}-m"]`).value}`;
}

/** Lists slot text labels inside the currently expanded day card. */
const openSlotTexts = (p) =>
  [...p.$$(".tt-row.is-open .tt-slot .tt-slot-txt")].map((c) => c.textContent);

/** Lists all upcoming day dates shown (expanded or collapsed). */
const dayDates = (p) => p.$$(".tt-row.is-open, .tt-row-collapsed").map((r) => r.dataset.day);

test(
  "Timetable: a day needs a name, gets the general " + "hours, and bookings appear grouped by day",
  async () => {
    const w = boot();
    const f = w.make("reservation", "Seminar");
    const p = await openAdmin(w, `#/f/${f.slug}/settings`);
    assert.ok(p.text().includes("No days yet."));
    showMonth(p, "March 2028");
    p.click('[name="cal-2028-03-12"]');
    p.click('[name="rename-day-0"]');
    p.type('[name="day-name-0"]', " ");
    p.click('[name="save"]');
    await settle(8);
    assert.ok(p.text().includes("Give every day a name."), "a day without a name is refused");
    p.type('[name="day-name-0"]', "Week 11 - Sunday");
    assert.deepEqual(
      openSlotTexts(p).slice(0, 2),
      ["12:30 PM - 12:50 PM", "12:55 PM - 1:15 PM"],
      "a new day starts with the general hours shown in AM/PM",
    );
    p.click('[name="save"]');
    await settle(12);
    const days = w.admin({ action: "admin.forms.get", id: f.id }).form.slots.days;
    assert.equal(days[0].id, "week-11-sunday");
    assert.equal(days[0].times.length, 7);

    w.api({
      action: "submit",
      slug: f.slug,
      data: person({
        title: "Library",
        slot: { day: "week-11-sunday", time: "12:55 - 13:15" },
      }),
    });
    const q = await openAdmin(w, `#/f/${f.slug}`);
    const day = q.$('.block.single[data-day="week-11-sunday"]');
    assert.ok(day.textContent.includes("1 booked"));
    assert.ok(day.querySelector("tbody td.mono").textContent.includes("12:55 PM - 1:15 PM"));
  },
);

test("Timetable: dates picked on the calendar become days that follow the hours", async () => {
  const w = boot();
  const f = w.make("reservation", "Seminar");
  const p = await openAdmin(w, `#/f/${f.slug}/settings`);
  pickTime(p, "hours-start", "10:00");
  pickTime(p, "hours-end", "11:00");
  p.type('[name="hours-length"]', "15");
  p.type('[name="hours-gap"]', "0");
  assert.ok(
    p.text().includes("4 slots a day: 10:00 AM - 10:15 AM to 10:45 AM - 11:00 AM"),
    "the hours say what they give",
  );
  showMonth(p, "March 2028");
  p.click('[name="cal-2028-03-19"]');
  p.click('[name="cal-2028-03-12"]');
  p.click('[name="cal-2028-03-14"]');
  assert.equal(p.$('[name="cal-2028-03-12"]').getAttribute("aria-pressed"), "true");
  assert.deepEqual(
    dayDates(p),
    ["2028-03-12", "2028-03-14", "2028-03-19"],
    "days are kept in date order",
  );
  assert.ok(p.text().includes("3 days · 12 slots · 12 bookings at most"));

  // Clicking an offered calendar date focuses it non-destructively; Remove deletes it.
  p.click('[name="cal-2028-03-14"]');
  assert.equal(p.$(".tt-row.is-open").dataset.day, "2028-03-14");
  p.click('[name="remove-day-1"]');
  assert.equal(
    p.$('[name="cal-2028-03-14"]').getAttribute("aria-pressed"),
    "false",
    "removing a day unmarks it on the calendar",
  );
  assert.equal(dayDates(p).length, 2);

  p.click('[name="cal-2028-03-12"]');
  p.click('[name="slot-0-3"]');
  assert.equal(p.$('[name="slot-0-3"]').getAttribute("aria-pressed"), "false");
  assert.ok(p.$(".tt-row.is-open").textContent.includes("3 slots"));
  p.click('[name="capacity-up"]');
  assert.ok(p.text().includes("2 days · 7 slots · 14 bookings at most"));
  p.click('[name="save"]');
  await settle(12);
  const slots = w.admin({ action: "admin.forms.get", id: f.id }).form.slots;
  assert.equal(slots.capacity, 2);
  assert.deepEqual(slots.pattern, {
    start: "10:00",
    end: "11:00",
    length: 15,
    gap: 0,
  });
  assert.deepEqual(
    slots.days.map((d) => [d.date, d.label]),
    [
      ["2028-03-12", "Sunday 12 Mar"],
      ["2028-03-19", "Sunday 19 Mar"],
    ],
  );
  assert.deepEqual(slots.days[0].times, ["10:00 - 10:15", "10:15 - 10:30", "10:30 - 10:45"]);
  assert.equal(slots.days[1].times.length, 4);

  const q = await openAdmin(w, `#/f/${f.slug}/settings`);
  assert.equal(
    q.$(".tt-cal-month").textContent,
    "March 2028",
    "the calendar opens on the month of the saved days",
  );
  assert.ok(q.$('[name="edit-rules"]'), "rules strip collapses to 1 line when days exist");
  assert.equal(
    q.$('[name="slot-0-3"]').getAttribute("aria-pressed"),
    "false",
    "a slot switched off is still shown, switched off",
  );
  q.click('[name="slot-0-3"]');
  assert.equal(q.$('[name="slot-0-3"]').getAttribute("aria-pressed"), "true");
});

test(
  "Timetable: one day can have its own hours, go back to the general " +
    "ones, and take another name",
  async () => {
    const w = boot();
    const f = w.make("reservation", "Seminar");
    const p = await openAdmin(w, `#/f/${f.slug}/settings`);
    showMonth(p, "March 2028");
    p.click('[name="cal-2028-03-12"]');
    p.click('[name="cal-2028-03-14"]');
    assert.equal(p.$('[name="day-start-1-h"]'), null, "own hours stay closed until asked for");
    p.click('[name="own-hours-1"]');
    assert.equal(readTime(p, "day-start-1"), "12:30", "own hours start from the general ones");
    assert.equal(p.$('[name="own-hours-1"]'), null);
    pickTime(p, "day-end-1", "13:20");
    assert.deepEqual(openSlotTexts(p), ["12:30 PM - 12:50 PM", "12:55 PM - 1:15 PM"]);

    // Focus stays on day-length-1 while typing because patchDayCard only updates slots.
    const lenInput = p.$('[name="day-length-1"]');
    lenInput.focus();
    p.type(lenInput, "25");
    assert.equal(
      p.dom.window.document.activeElement,
      lenInput,
      "editing custom slot length preserves input focus",
    );
    p.type(lenInput, "20");

    pickTime(p, "hours-end", "14:10");
    assert.equal(openSlotTexts(p).length, 2, "general hours leave a day with custom hours alone");
    p.click('[name="expand-day-0"]');
    assert.equal(openSlotTexts(p).length, 4, "general hours move days that follow them");

    p.click('[name="expand-day-1"]');
    pickTime(p, "day-end-1", "12:35");
    assert.ok(p.$(".tt-row.is-open").textContent.includes("No slots fit these hours"));
    p.click('[name="save"]');
    await settle(8);
    assert.ok(p.text().includes('"Tuesday 14 Mar" has no time slots.'));
    p.click('[name="general-hours-1"]');
    assert.equal(openSlotTexts(p).length, 4);

    p.click('[name="expand-day-0"]');
    p.click('[name="rename-day-0"]');
    p.type('[name="day-name-0"]', "Week 11 - Sunday");
    p.click('[name="expand-day-1"]');
    p.click('[name="remove-day-1"]');
    assert.equal(
      p.$('[name="cal-2028-03-14"]').getAttribute("aria-pressed"),
      "false",
      "the calendar follows a day removed from the list",
    );
    p.click('[name="save"]');
    await settle(12);
    const days = w.admin({ action: "admin.forms.get", id: f.id }).form.slots.days;
    assert.deepEqual(
      days.map((d) => [d.label, d.date, d.times.length]),
      [["Week 11 - Sunday", "2028-03-12", 4]],
    );
  },
);

test(
  "Timetable: a booked slot shows its count, " + "and switching it off warns before saving",
  async () => {
    const w = boot();
    const f = w.make("reservation", "Seminar");
    w.admin({
      action: "admin.forms.update",
      id: f.id,
      patch: {
        status: "open",
        slots: {
          days: [
            {
              id: "one",
              label: "Sunday",
              date: "2027-11-14",
              times: ["12:30 - 12:50", "12:55 - 13:15"],
            },
          ],
          capacity: 1,
        },
      },
    });
    const form = w.api({ action: "getForm", slug: f.slug }).form;
    const data = {
      email: "a@example.com",
      leader_name: "أحمد محمد محمود علي",
      leader_code: "4230459",
      phone: "01012345678",
      title: "Library",
      slot: { day: "one", time: "12:55 - 13:15" },
    };
    for (const field of form.fields)
      if (field.type === "select" && field.enabled !== false)
        data[field.id] = String(field.options[0].value);
    assert.equal(w.api({ action: "submit", slug: f.slug, data }).ok, true);
    const p = await openAdmin(w, `#/f/${f.slug}/settings`);
    assert.equal(
      p.$$(".tt-slot").length,
      7,
      "times that are off are offered next to the two that are on",
    );
    assert.equal(p.$$('.tt-slot[aria-pressed="true"]').length, 2);
    const slot = () => p.$(".tt-slot.booked");
    assert.equal(slot().querySelector(".tt-slot-n").textContent, "1");
    assert.ok(p.$(".tt-row.is-open").textContent.includes("1 booked"));
    assert.equal(p.$('[name="orphans"]'), null);
    p.click(".tt-slot.booked");
    assert.equal(slot().getAttribute("aria-pressed"), "false");
    assert.ok(
      p
        .$('[name="orphans"]')
        .textContent.includes("1 booking is on a day or a time that is no longer here"),
    );
    p.click(".tt-slot.booked");
    assert.equal(p.$('[name="orphans"]'), null, "putting the slot back clears the warning");

    // Removing a booked day asks for confirmation first instead of deleting outright.
    p.click('[name="remove-day-0"]');
    assert.ok(p.$('[name="confirm-remove-0"]'), "booked day removal requires explicit confirm");
    p.click('[name="cancel-remove-0"]');
    assert.equal(dayDates(p).length, 1);
  },
);

test("Timetable: times saved by hand are kept as they are until the day gets hours", async () => {
  const w = boot();
  const f = w.make("reservation", "Seminar");
  w.admin({
    action: "admin.forms.update",
    id: f.id,
    patch: {
      slots: {
        days: [
          {
            id: "one",
            label: "Sunday",
            date: "2027-11-16",
            times: ["9:00 - 9:30", "11:30 - 11:45"],
          },
        ],
        capacity: 1,
      },
    },
  });
  const p = await openAdmin(w, `#/f/${f.slug}/settings`);
  assert.deepEqual(openSlotTexts(p), ["9:00 AM - 9:30 AM", "11:30 AM - 11:45 AM"]);
  p.click('[name="edit-rules"]');
  pickTime(p, "hours-end", "14:10");
  assert.deepEqual(
    openSlotTexts(p),
    ["9:00 AM - 9:30 AM", "11:30 AM - 11:45 AM"],
    "the general hours do not replace them",
  );
  assert.equal(p.$('[name="own-hours-0"]').textContent, "Set hours for this day");
  p.click('[name="own-hours-0"]');
  assert.equal(openSlotTexts(p).length, 4);
});

test(
  "Timetable: overnight hours (22:00 to 01:00), midnight divider, cutoff " +
    "auto-fix, and 24h preview toggle",
  async () => {
    const w = boot();
    const f = w.make("reservation", "Late Seminar");
    const p = await openAdmin(w, `#/f/${f.slug}/settings`);
    pickTime(p, "hours-start", "22:00");
    pickTime(p, "hours-end", "03:00");
    assert.ok(
      p.$('[name="raise-cutoff"]'),
      "end time past default 2:00 AM limit offers 1-click cutoff auto-fix",
    );
    p.click('[name="raise-cutoff"]');
    assert.equal(p.$('[name="day-cutoff"]').value, "3", "auto-fix raised cutoff to 3");

    pickTime(p, "hours-end", "01:00");
    p.pick("day-cutoff", "2");
    p.click('[name="preset-len-30"]');
    p.type('[name="hours-gap"]', "0");
    showMonth(p, "March 2028");
    p.click('[name="cal-2028-03-12"]');
    assert.deepEqual(openSlotTexts(p), [
      "10:00 PM - 10:30 PM",
      "10:30 PM - 11:00 PM",
      "11:00 PM - 11:30 PM",
      "11:30 PM - 12:00 AM",
      "12:00 AM - 12:30 AM",
      "12:30 AM - 1:00 AM",
    ]);
    assert.ok(
      p.$(".tt-divider.is-midnight").textContent.includes("Monday 13 Mar"),
      "midnight divider names the actual next calendar date",
    );
    p.click('[name="display-24h"]');
    assert.deepEqual(openSlotTexts(p).slice(3), [
      "23:30 - 00:00",
      "00:00 - 00:30",
      "00:30 - 01:00",
    ]);
    p.click('[name="save"]');
    await settle(12);
    const saved = w.admin({ action: "admin.forms.get", id: f.id }).form.slots;
    assert.equal(saved.format, "24h");
    assert.equal(saved.dayCutoff, 2);
    assert.deepEqual(saved.days[0].times.slice(3), [
      "23:30 - 00:00",
      "00:00 - 00:30",
      "00:30 - 01:00",
    ]);
  },
);

test(
  "Timetable: custom per-day hours survive save and reload without " + "turning into manual slots",
  async () => {
    const w = boot();
    const f = w.make("reservation", "Seminar");
    const p = await openAdmin(w, `#/f/${f.slug}/settings`);
    showMonth(p, "March 2028");
    p.click('[name="cal-2028-03-12"]');
    p.click('[name="own-hours-0"]');
    pickTime(p, "day-start-0", "21:59");
    pickTime(p, "day-end-0", "23:59");
    p.type('[name="day-length-0"]', "30");
    p.type('[name="day-gap-0"]', "0");
    p.click('[name="slot-0-1"]');
    p.click('[name="save"]');
    await settle(12);
    const q = await openAdmin(w, `#/f/${f.slug}/settings`);
    assert.equal(readTime(q, "day-start-0"), "21:59");
    assert.equal(readTime(q, "day-end-0"), "23:59");
    assert.equal(q.$('[name="slot-0-1"]').getAttribute("aria-pressed"), "false");
  },
);

test(
  "Timetable: copy a day across weeks with booked-slot guard, Repeat " +
    "week, weekday batch add, and local Undo",
  async () => {
    const w = boot();
    const f = w.make("reservation", "Weekly Labs");
    const p = await openAdmin(w, `#/f/${f.slug}/settings`);
    showMonth(p, "March 2028");
    p.click('[name="cal-2028-03-12"]');
    p.click('[name="own-hours-0"]');
    pickTime(p, "day-start-0", "22:00");
    pickTime(p, "day-end-0", "00:00");
    p.type('[name="day-length-0"]', "30");
    p.type('[name="day-gap-0"]', "0");
    p.click('[name="slot-0-0"]');
    p.click('[name="copy-day-0"]');
    assert.ok(
      p.$('[name="copy-apply-0"]').classList.contains("tt-apply") &&
        !p.$('[name="copy-apply-0"]').classList.contains("btn-primary"),
      "Apply button uses the teal accent, not alert red",
    );
    p.click('[name="copy-weeks-0-2"]');
    p.click('[name="copy-apply-0"]');
    assert.deepEqual(
      dayDates(p),
      ["2028-03-12", "2028-03-19", "2028-03-26"],
      "two upcoming Sundays created",
    );
    assert.ok(p.$('[name="tt-undo"]'), "bulk copy offers 1-click Undo");
    p.click('[name="expand-day-2"]');
    assert.equal(p.$('[name="slot-2-0"]').getAttribute("aria-pressed"), "false");
    assert.equal(readTime(p, "day-start-2"), "22:00");

    // Undo restores the single Sunday cleanly.
    p.click('[name="tt-undo"]');
    assert.deepEqual(dayDates(p), ["2028-03-12"]);

    // Add Tuesday too, then Repeat the whole 2-day week across 2 more weeks.
    p.click('[name="cal-2028-03-14"]');
    p.click('[name="repeat-week-open"]');
    p.click('[name="rw-weeks-2"]');
    p.click('[name="rw-apply"]');
    assert.deepEqual(
      dayDates(p),
      ["2028-03-12", "2028-03-14", "2028-03-19", "2028-03-21", "2028-03-26", "2028-03-28"],
      "entire 2-day teaching week repeated across 2 upcoming weeks",
    );
    assert.ok(p.$('[name="filter-custom"]'), "filter pills appear at 6+ upcoming days");
  },
);

test(
  "Timetable: past dates are locked on the calendar, month floor blocks " +
    "empty past months, and saved past days live read-only in archive",
  async () => {
    const w = boot();
    const f = w.make("reservation", "Archive Test");
    // Seed a form in 2020 so its days become historical once we open in real today.
    w.setNow("2020-01-01T09:00:00Z");
    w.admin({
      action: "admin.forms.update",
      id: f.id,
      patch: {
        status: "open",
        slots: {
          format: "24h",
          dayCutoff: 2,
          days: [
            { label: "Sunday 5 Jan", date: "2020-01-05", times: ["12:30 - 12:50"] },
            { label: "Sunday 12 Jan", date: "2020-01-12", times: ["12:30 - 12:50"] },
          ],
          capacity: 1,
        },
      },
    });
    w.api({
      action: "submit",
      slug: f.slug,
      data: person({
        title: "Old Booking",
        slot: { day: "sunday-5-jan", time: "12:30 - 12:50" },
      }),
    });
    w.setNow("2026-12-11T10:00:00Z");
    const p = await openAdmin(w, `#/f/${f.slug}/settings`);

    // Empty past dates in current month are inert spans, not clickable buttons.
    const pastSpans = p.$$("span.tt-cal-day.is-past");
    assert.ok(pastSpans.length > 0, "past dates in current month render as locked spans");
    assert.equal(p.$('button[name="cal-2026-12-01"]'), null, "empty past date has no button");

    // Historical days sit in the Past days drawer, separate from upcoming days.
    const drawer = p.$(".tt-past-drawer");
    assert.ok(drawer, "saved past days appear in Past days archive");
    assert.ok(drawer.textContent.includes("Past days · 2"));
    assert.ok(drawer.textContent.includes("1 with bookings, 1 empty"));
    p.click('[name="clear-empty-past"]');
    assert.ok(
      p.$(".tt-past-drawer").textContent.includes("Past days · 1"),
      "Remove empty past days drops only unbooked past days",
    );
    p.click('[name="save"]');
    await settle(12);
    const saved = w.admin({ action: "admin.forms.get", id: f.id }).form.slots;
    assert.equal(saved.days.length, 1, "booked historical day survived save untouched");
  },
);

test("Timetable: copying onto a booked target keeps booked slots by default", async () => {
  const w = boot();
  const f = w.make("reservation", "Guard Test");
  w.admin({
    action: "admin.forms.update",
    id: f.id,
    patch: {
      status: "open",
      slots: {
        format: "24h",
        dayCutoff: 2,
        pattern: { start: "12:30", end: "14:00", length: 30, gap: 0 },
        days: [
          {
            id: "sun-1",
            label: "Sunday 12 Mar",
            date: "2028-03-12",
            times: ["12:30 - 13:00", "13:00 - 13:30", "13:30 - 14:00"],
          },
          {
            id: "sun-2",
            label: "Sunday 19 Mar",
            date: "2028-03-19",
            times: ["12:30 - 13:00", "13:00 - 13:30", "13:30 - 14:00"],
          },
        ],
        capacity: 1,
      },
    },
  });
  w.api({
    action: "submit",
    slug: f.slug,
    data: person({ title: "Protected", slot: { day: "sun-2", time: "12:30 - 13:00" } }),
  });
  const p = await openAdmin(w, `#/f/${f.slug}/settings`);
  // Turn off 12:30 - 13:00 on Sunday 12 Mar and copy to next week (Sunday 19 Mar).
  p.click('[name="slot-0-0"]');
  p.click('[name="copy-day-0"]');
  p.click('[name="copy-weeks-0-1"]');
  assert.ok(
    p.$('[name="copy-keep-booked-0"]').checked,
    "Keep booked slots is checked by default when target has a booking",
  );
  assert.ok(p.text().includes("1 booking kept"));
  p.click('[name="copy-apply-0"]');
  assert.equal(p.$('[name="orphans"]'), null, "protected booking was not orphaned");
  p.click('[name="expand-day-1"]');
  assert.equal(
    p.$('[name="slot-1-0"]').getAttribute("aria-pressed"),
    "true",
    "booked slot remained switched on on target day",
  );
});

test(
  "Timetable: existing days without format still generate 21:59-23:59 and " +
    "22:00-01:00 bookable slots with server today",
  async () => {
    const w = boot();
    const f = w.make("reservation", "Late Form");
    // Save an existing day without sending format (legacy-looking payload).
    w.admin({
      action: "admin.forms.update",
      id: f.id,
      patch: {
        status: "open",
        slots: {
          days: [{ label: "Sunday 12 Mar", date: "2028-03-12", times: ["10:00 - 10:30"] }],
          capacity: 1,
        },
      },
    });
    // Strip format directly in storage to simulate a pre-format form with days.
    const formsSheet = w.registry.getSheetByName("Forms");
    const cfg = JSON.parse(formsSheet.rows()[1][10]);
    delete cfg.slots.format;
    delete cfg.slots.dayCutoff;
    formsSheet.getRange(2, 11).setValue(JSON.stringify(cfg));

    // Server clock is 2028-03-12; editor must lock 2028-03-11 using server today.
    w.setNow("2028-03-12T10:00:00Z");
    const p = await openAdmin(w, `#/f/${f.slug}/settings`);
    assert.equal(
      p.$('button[name="cal-2028-03-11"]'),
      null,
      "editor locks dates before the server's today",
    );
    p.click('[name="edit-rules"]');
    assert.ok(p.$('[name="day-cutoff"]'), "late-night cutoff control is available");

    // Set day 0 to 21:59 - 23:59 (custom hours) and add day 1 with 22:00 - 01:00 default hours.
    pickTime(p, "hours-start", "22:00");
    pickTime(p, "hours-end", "01:00");
    p.click('[name="preset-len-30"]');
    p.type('[name="hours-gap"]', "0");
    p.click('[name="own-hours-0"]');
    pickTime(p, "day-start-0", "21:59");
    pickTime(p, "day-end-0", "23:59");
    p.type('[name="day-length-0"]', "30");
    p.type('[name="day-gap-0"]', "0");
    p.click('[name="cal-2028-03-13"]');
    p.click('[name="save"]');
    await settle(12);

    const saved = w.admin({ action: "admin.forms.get", id: f.id }).form.slots;
    assert.equal(saved.format, "24h");
    assert.deepEqual(saved.days[0].times, [
      "21:59 - 22:29",
      "22:29 - 22:59",
      "22:59 - 23:29",
      "23:29 - 23:59",
    ]);
    assert.deepEqual(saved.days[1].overnightTimes, ["00:00 - 00:30", "00:30 - 01:00"]);
    assert.equal(
      w.api({
        action: "submit",
        slug: f.slug,
        data: person({
          leader_code: "4230701",
          title: "Late Evening",
          slot: { day: saved.days[0].id, time: "21:59 - 22:29" },
        }),
      }).ok,
      true,
      "21:59 - 22:29 slot is bookable",
    );
    assert.equal(
      w.api({
        action: "submit",
        slug: f.slug,
        data: person({
          leader_code: "4230702",
          title: "After Midnight",
          slot: { day: saved.days[1].id, time: "00:30 - 01:00" },
        }),
      }).ok,
      true,
      "22:00 - 01:00 overnight slot is bookable",
    );
  },
);

test(
  "Timetable: yesterday's still-running overnight day is read-only in " +
    "archive, and clicking day 9 keeps scroll position",
  async () => {
    const w = boot();
    const f = w.make("reservation", "Scroll And Overnight");
    w.setNow("2028-03-12T10:00:00Z");
    const days = [
      {
        label: "Sunday 12 Mar",
        date: "2028-03-12",
        times: ["23:30 - 00:00", "00:00 - 00:30", "00:30 - 01:00"],
        overnightTimes: ["00:00 - 00:30", "00:30 - 01:00"],
      },
    ];
    for (let i = 1; i <= 10; i++) {
      const date = w.ctx.Rules.shiftDate("2028-03-12", i);
      days.push({
        label: w.ctx.Rules.dayLabel(date),
        date,
        times: ["12:30 - 12:50", "12:55 - 13:15"],
      });
    }
    w.admin({
      action: "admin.forms.update",
      id: f.id,
      patch: { status: "open", slots: { dayCutoff: 2, days, capacity: 1 } },
    });

    // Advance to 00:15 local on 2028-03-13 (22:15Z on Mar 12 in Cairo UTC+2).
    w.setNow("2028-03-12T22:15:00Z");
    const p = await openAdmin(w, `#/f/${f.slug}/settings`);
    const pastDrawer = p.$(".tt-past-drawer");
    assert.ok(pastDrawer, "yesterday's live overnight day sits in the read-only Past archive");
    assert.ok(
      pastDrawer.textContent.includes("Overnight (read only)"),
      "still-running overnight past day carries explicit read-only badge",
    );
    assert.equal(
      p.$('[name="clear-empty-past"]'),
      null,
      "still-running overnight day is not offered for empty-past removal",
    );

    // Clicking day 9 (index 9 in t.days, 9th upcoming day) must not rebuild list or jump scroll.
    let scrollY = 640;
    Object.defineProperty(p.win, "scrollY", {
      configurable: true,
      get: () => scrollY,
    });
    p.win.scrollTo = (_x, y) => {
      scrollY = y;
    };
    p.win.scrollBy = (_x, dy) => {
      scrollY += dy;
    };
    const siblingRow = p.$('[name="expand-day-3"]');
    p.click('[name="expand-day-9"]');
    assert.equal(scrollY, 640, "clicking a day far down the list keeps scroll position unchanged");
    assert.equal(
      p.$('[name="expand-day-3"]'),
      siblingRow,
      "untouched sibling day row DOM node is preserved in place",
    );
    assert.equal(
      p.dom.window.document.activeElement,
      p.$('.tt-row.is-open[data-day="2028-03-21"]'),
      "focus moves cleanly to the expanded clicked day card",
    );
  },
);
