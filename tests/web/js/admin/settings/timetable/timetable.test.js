const test = require("node:test");
const assert = require("node:assert/strict");
const { settle } = require("../../../../../harness/dom.js");
const { boot, openAdmin, person } = require("../../../../../harness/admin-page.js");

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
  "Timetable: calendar selection, general hours, day naming, slot toggles, " +
    "capacity, and grouped bookings",
  async () => {
    const w = boot();
    const f = w.make("reservation", "Seminar");
    const p = await openAdmin(w, `#/f/${f.slug}/settings`);
    assert.ok(p.text().includes("No days yet."));
    pickTime(p, "hours-start", "10:00");
    pickTime(p, "hours-end", "11:00");
    p.type('[name="hours-length"]', "15");
    p.type('[name="hours-gap"]', "0");
    showMonth(p, "March 2028");
    p.click('[name="cal-2028-03-19"]');
    p.click('[name="cal-2028-03-12"]');
    p.click('[name="cal-2028-03-14"]');
    assert.deepEqual(dayDates(p), ["2028-03-12", "2028-03-14", "2028-03-19"]);

    // Blank day name is refused cleanly.
    p.click('[name="cal-2028-03-12"]');
    p.click('[name="rename-day-0"]');
    p.type('[name="day-name-0"]', " ");
    p.click('[name="save"]');
    await settle(8);
    assert.ok(p.text().includes("Give every day a name."));
    p.type('[name="day-name-0"]', "Week 11 - Sunday");

    // Clicking offered calendar date focuses it; Remove unmarks it; slot toggle + capacity persist.
    p.click('[name="cal-2028-03-14"]');
    assert.equal(p.$(".tt-row.is-open").dataset.day, "2028-03-14");
    p.click('[name="remove-day-1"]');
    assert.equal(p.$('[name="cal-2028-03-14"]').getAttribute("aria-pressed"), "false");
    p.click('[name="cal-2028-03-12"]');
    p.click('[name="slot-0-3"]');
    assert.equal(p.$('[name="slot-0-3"]').getAttribute("aria-pressed"), "false");
    p.click('[name="capacity-up"]');
    p.click('[name="save"]');
    await settle(12);

    const slots = w.admin({ action: "admin.forms.get", id: f.id }).form.slots;
    assert.equal(slots.capacity, 2);
    assert.deepEqual(slots.pattern, { start: "10:00", end: "11:00", length: 15, gap: 0 });
    assert.deepEqual(slots.days[0].times, ["10:00 - 10:15", "10:15 - 10:30", "10:30 - 10:45"]);

    // Reload opens saved month with rules collapsed and toggled-off slot preserved.
    const q = await openAdmin(w, `#/f/${f.slug}/settings`);
    assert.equal(q.$(".tt-cal-month").textContent, "March 2028");
    assert.ok(q.$('[name="edit-rules"]'));
    assert.equal(q.$('[name="slot-0-3"]').getAttribute("aria-pressed"), "false");

    // Bookings render grouped under their day with AM/PM labels.
    w.api({
      action: "submit",
      slug: f.slug,
      data: person({ title: "Library", slot: { day: "week-11-sunday", time: "10:15 - 10:30" } }),
    });
    const res = await openAdmin(w, `#/f/${f.slug}`);
    const day = res.$('.block.single[data-day="week-11-sunday"]');
    assert.ok(day.textContent.includes("1 booked"));
    assert.ok(day.querySelector("tbody td.mono").textContent.includes("10:15 AM - 10:30 AM"));
  },
);

test(
  "Timetable: per-day custom hours preserve focus/reload, revert to general, " +
    "and protect manual legacy slots",
  async () => {
    const w = boot();
    const f = w.make("reservation", "Seminar");
    const p = await openAdmin(w, `#/f/${f.slug}/settings`);
    showMonth(p, "March 2028");
    p.click('[name="cal-2028-03-12"]');
    p.click('[name="cal-2028-03-14"]');
    assert.equal(p.$('[name="day-start-1-h"]'), null);
    p.click('[name="own-hours-1"]');
    assert.equal(readTime(p, "day-start-1"), "12:30");
    pickTime(p, "day-end-1", "13:20");
    assert.deepEqual(openSlotTexts(p), ["12:30 PM - 12:50 PM", "12:55 PM - 1:15 PM"]);

    const lenInput = p.$('[name="day-length-1"]');
    lenInput.focus();
    p.type(lenInput, "25");
    assert.equal(p.dom.window.document.activeElement, lenInput);
    p.type(lenInput, "20");

    // General hours change moves day 0 without touching custom day 1.
    pickTime(p, "hours-end", "14:10");
    assert.equal(openSlotTexts(p).length, 2);
    p.click('[name="expand-day-0"]');
    assert.equal(openSlotTexts(p).length, 4);

    // Impossible custom hours refuse save; reverting to general restores slots.
    p.click('[name="expand-day-1"]');
    pickTime(p, "day-end-1", "12:35");
    p.click('[name="save"]');
    await settle(8);
    assert.ok(p.text().includes("has no time slots"));
    p.click('[name="general-hours-1"]');
    assert.equal(openSlotTexts(p).length, 4);

    // Custom per-day hours and toggled-off slot survive save and reload intact.
    p.click('[name="expand-day-0"]');
    p.click('[name="own-hours-0"]');
    pickTime(p, "day-start-0", "21:59");
    pickTime(p, "day-end-0", "23:59");
    p.type('[name="day-length-0"]', "30");
    p.type('[name="day-gap-0"]', "0");
    p.click('[name="slot-0-1"]');
    p.click('[name="save"]');
    await settle(12);
    const reloaded = await openAdmin(w, `#/f/${f.slug}/settings`);
    assert.deepEqual(
      [readTime(reloaded, "day-start-0"), readTime(reloaded, "day-end-0")],
      ["21:59", "23:59"],
    );
    assert.equal(reloaded.$('[name="slot-0-1"]').getAttribute("aria-pressed"), "false");

    // Legacy hand-saved manual slots stay untouched when general hours change until own-hours is
    // clicked.
    const manual = w.make("reservation", "Manual");
    w.admin({
      action: "admin.forms.update",
      id: manual.id,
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
    const mp = await openAdmin(w, `#/f/${manual.slug}/settings`);
    assert.deepEqual(openSlotTexts(mp), ["9:00 AM - 9:30 AM", "11:30 AM - 11:45 AM"]);
    mp.click('[name="edit-rules"]');
    pickTime(mp, "hours-end", "14:10");
    assert.deepEqual(openSlotTexts(mp), ["9:00 AM - 9:30 AM", "11:30 AM - 11:45 AM"]);
    mp.click('[name="own-hours-0"]');
    assert.equal(openSlotTexts(mp).length, 4);
  },
);

test(
  "Timetable: warns on orphaned bookings, confirms booked-day removal, and " +
    "protects booked slots during copy",
  async () => {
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

    // Copy day 0 (with 12:30 turned off) onto booked day 1 -> Keep booked slots checked by default.
    p.click('[name="slot-0-0"]');
    p.click('[name="copy-day-0"]');
    p.click('[name="copy-weeks-0-1"]');
    assert.equal(p.$('[name="copy-keep-booked-0"]').checked, true);
    p.click('[name="copy-apply-0"]');
    assert.equal(p.$('[name="orphans"]'), null);
    p.click('[name="expand-day-1"]');
    assert.equal(p.$('[name="slot-1-0"]').getAttribute("aria-pressed"), "true");

    // Toggling off the booked slot directly shows orphan warning; toggling back clears it.
    assert.equal(p.$(".tt-slot.booked .tt-slot-n").textContent, "1");
    p.click(".tt-slot.booked");
    assert.ok(p.$('[name="orphans"]').textContent.includes("1 booking"));
    p.click(".tt-slot.booked");
    assert.equal(p.$('[name="orphans"]'), null);

    // Removing a booked day asks for confirmation first.
    p.click('[name="remove-day-1"]');
    assert.ok(p.$('[name="confirm-remove-1"]'));
    p.click('[name="cancel-remove-1"]');
    assert.equal(dayDates(p).length, 2);
  },
);

test(
  "Timetable: overnight hours, cutoff auto-fix, midnight divider, 24h toggle, " +
    "and legacy format-less days",
  async () => {
    const w = boot();
    const f = w.make("reservation", "Late Seminar");
    const p = await openAdmin(w, `#/f/${f.slug}/settings`);
    pickTime(p, "hours-start", "22:00");
    pickTime(p, "hours-end", "03:00");
    assert.ok(p.$('[name="raise-cutoff"]'));
    p.click('[name="raise-cutoff"]');
    assert.equal(p.$('[name="day-cutoff"]').value, "3");

    pickTime(p, "hours-end", "01:00");
    p.pick("day-cutoff", "2");
    p.click('[name="preset-len-30"]');
    p.type('[name="hours-gap"]', "0");
    showMonth(p, "March 2028");
    p.click('[name="cal-2028-03-12"]');
    assert.ok(p.$(".tt-divider.is-midnight").textContent.includes("Monday 13 Mar"));
    p.click('[name="display-24h"]');
    assert.deepEqual(openSlotTexts(p).slice(3), [
      "23:30 - 00:00",
      "00:00 - 00:30",
      "00:30 - 01:00",
    ]);
    p.click('[name="save"]');
    await settle(12);
    const saved = w.admin({ action: "admin.forms.get", id: f.id }).form.slots;
    assert.deepEqual([saved.format, saved.dayCutoff], ["24h", 2]);

    // Legacy form without format/dayCutoff still uses server today and generates 21:59-23:59 &
    // overnight slots.
    const leg = w.make("reservation", "Late Form");
    w.admin({
      action: "admin.forms.update",
      id: leg.id,
      patch: {
        status: "open",
        slots: {
          days: [{ label: "Sunday 12 Mar", date: "2028-03-12", times: ["10:00 - 10:30"] }],
          capacity: 1,
        },
      },
    });
    const formsSheet = w.registry.getSheetByName("Forms");
    const rowIdx = formsSheet.rows().findIndex((r) => r[0] === leg.id) + 1;
    const cfg = JSON.parse(formsSheet.rows()[rowIdx - 1][10]);
    delete cfg.slots.format;
    delete cfg.slots.dayCutoff;
    formsSheet.getRange(rowIdx, 11).setValue(JSON.stringify(cfg));

    w.setNow("2028-03-12T10:00:00Z");
    const lp = await openAdmin(w, `#/f/${leg.slug}/settings`);
    assert.equal(lp.$('button[name="cal-2028-03-11"]'), null);
    lp.click('[name="edit-rules"]');
    pickTime(lp, "hours-start", "22:00");
    pickTime(lp, "hours-end", "01:00");
    lp.click('[name="preset-len-30"]');
    lp.type('[name="hours-gap"]', "0");
    lp.click('[name="own-hours-0"]');
    pickTime(lp, "day-start-0", "21:59");
    pickTime(lp, "day-end-0", "23:59");
    lp.type('[name="day-length-0"]', "30");
    lp.type('[name="day-gap-0"]', "0");
    lp.click('[name="cal-2028-03-13"]');
    lp.click('[name="save"]');
    await settle(12);
    const lSaved = w.admin({ action: "admin.forms.get", id: leg.id }).form.slots;
    assert.deepEqual(lSaved.days[0].times, [
      "21:59 - 22:29",
      "22:29 - 22:59",
      "22:59 - 23:29",
      "23:29 - 23:59",
    ]);
    assert.deepEqual(lSaved.days[1].overnightTimes, ["00:00 - 00:30", "00:30 - 01:00"]);
    assert.equal(
      w.api({
        action: "submit",
        slug: leg.slug,
        data: person({
          leader_code: "4230702",
          title: "After Midnight",
          slot: { day: lSaved.days[1].id, time: "00:30 - 01:00" },
        }),
      }).ok,
      true,
    );
  },
);

test(
  "Timetable: copy day across weeks, local Undo, Repeat week, and filter " + "pills at 6+ days",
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
    p.click('[name="copy-weeks-0-2"]');
    p.click('[name="copy-apply-0"]');
    assert.deepEqual(dayDates(p), ["2028-03-12", "2028-03-19", "2028-03-26"]);
    assert.ok(p.$('[name="tt-undo"]'));
    p.click('[name="expand-day-2"]');
    assert.equal(p.$('[name="slot-2-0"]').getAttribute("aria-pressed"), "false");
    assert.equal(readTime(p, "day-start-2"), "22:00");

    p.click('[name="tt-undo"]');
    assert.deepEqual(dayDates(p), ["2028-03-12"]);

    p.click('[name="cal-2028-03-14"]');
    p.click('[name="repeat-week-open"]');
    p.click('[name="rw-weeks-2"]');
    p.click('[name="rw-apply"]');
    assert.deepEqual(dayDates(p), [
      "2028-03-12",
      "2028-03-14",
      "2028-03-19",
      "2028-03-21",
      "2028-03-26",
      "2028-03-28",
    ]);
    assert.ok(p.$('[name="filter-custom"]'));
  },
);

test(
  "Timetable: locks past dates, archives historical/live-overnight days " +
    "read-only, and keeps scroll on day 9",
  async () => {
    const w = boot();
    const f = w.make("reservation", "Archive Test");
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
    assert.ok(p.$$("span.tt-cal-day.is-past").length > 0);
    assert.equal(p.$('button[name="cal-2026-12-01"]'), null);
    assert.ok(p.$(".tt-past-drawer").textContent.includes("Past days · 2"));
    p.click('[name="clear-empty-past"]');
    assert.ok(p.$(".tt-past-drawer").textContent.includes("Past days · 1"));
    p.click('[name="save"]');
    await settle(12);
    assert.equal(w.admin({ action: "admin.forms.get", id: f.id }).form.slots.days.length, 1);

    // Live overnight past day stays read-only, and expanding day 9 preserves scroll and sibling
    // nodes.
    const f2 = w.make("reservation", "Scroll And Overnight");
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
      id: f2.id,
      patch: { status: "open", slots: { dayCutoff: 2, days, capacity: 1 } },
    });
    w.setNow("2028-03-12T22:15:00Z");
    const q = await openAdmin(w, `#/f/${f2.slug}/settings`);
    assert.ok(q.$(".tt-past-drawer").textContent.includes("Overnight (read only)"));
    assert.equal(q.$('[name="clear-empty-past"]'), null);

    let scrollY = 640;
    Object.defineProperty(q.win, "scrollY", { configurable: true, get: () => scrollY });
    q.win.scrollTo = (_x, y) => {
      scrollY = y;
    };
    q.win.scrollBy = (_x, dy) => {
      scrollY += dy;
    };
    const siblingRow = q.$('[name="expand-day-3"]');
    q.click('[name="expand-day-9"]');
    assert.equal(scrollY, 640);
    assert.equal(q.$('[name="expand-day-3"]'), siblingRow);
    assert.equal(
      q.dom.window.document.activeElement,
      q.$('.tt-row.is-open[data-day="2028-03-21"]'),
    );
  },
);
