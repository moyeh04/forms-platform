const test = require("node:test");
const assert = require("node:assert/strict");
const { settle } = require("../../../../../harness/dom.js");
const { boot, openAdmin, person } = require("../../../../../harness/admin-page.js");

const TIMES = ["12:30 - 13:00", "13:00 - 13:30", "13:30 - 14:00", "14:00 - 14:30"];

/**
 * Makes a reservation with one upcoming day of four 30-minute times and books
 * each time as often as `booked` says, under the default `capacity`.
 */
function seed(w, { capacity, booked, capacities, extraDays = [] }) {
  const f = w.make("reservation", "Task 1");
  const day = { id: "sun-1", label: "Sunday 12 Mar", date: "2028-03-12", times: TIMES };
  if (capacities) day.capacities = capacities;
  const book = Math.max(capacity, ...booked);
  w.admin({
    action: "admin.forms.update",
    id: f.id,
    patch: {
      status: "open",
      slots: {
        format: "24h",
        pattern: { start: "12:30", end: "14:30", length: 30, gap: 0 },
        days: [day, ...extraDays],
        capacity: book,
      },
    },
  });
  let n = 0;
  booked.forEach((count, k) => {
    for (let i = 0; i < count; i++) {
      n++;
      const code = "42300" + String(n).padStart(2, "0");
      const ok = w.api({
        action: "submit",
        slug: f.slug,
        data: person({
          leader_code: code,
          title: "Task " + n,
          slot: { day: "sun-1", time: TIMES[k] },
        }),
      }).ok;
      assert.equal(ok, true);
    }
  });
  if (book !== capacity) {
    const slots = w.admin({ action: "admin.forms.get", id: f.id }).form.slots;
    w.admin({ action: "admin.forms.update", id: f.id, patch: { slots: { ...slots, capacity } } });
  }
  return f;
}

/** The count label on each chip of the open day, in order. */
const chipCounts = (p) =>
  p.$$(".tt-row.is-open .tt-slot").map((c) => c.querySelector(".tt-slot-n")?.textContent || "");

/** Clicks a chip with Shift held. */
function shiftClick(p, sel) {
  p.$(sel).dispatchEvent(
    new p.win.MouseEvent("click", { bubbles: true, cancelable: true, shiftKey: true }),
  );
}

test("Timetable Bookings mode: select times, set their limit, use the default, save", async () => {
  const w = boot();
  const f = seed(w, { capacity: 2, booked: [2, 0, 0, 0] });
  const p = await openAdmin(w, `#/f/${f.slug}/settings`);

  // The editor opens in On / off; Bookings shows every chip as booked/limit.
  assert.equal(p.$('[name="limit-mode-onoff"]').getAttribute("aria-pressed"), "true");
  assert.equal(p.$('[name="limit-select-all"]'), null);
  assert.deepEqual(chipCounts(p), ["2", "", "", ""]);
  p.click('[name="limit-mode-bookings"]');
  assert.equal(p.$('[name="limit-mode-bookings"]').getAttribute("aria-pressed"), "true");
  assert.deepEqual(chipCounts(p), ["2/2", "0/2", "0/2", "0/2"]);
  assert.equal(p.$(".tt-limit-bar"), null);

  // Click, then Shift+click, selects a range; the bar steps all of them and keeps focus.
  p.click('[name="slot-0-1"]');
  assert.equal(p.$('[name="slot-0-1"]').getAttribute("aria-pressed"), "true");
  assert.ok(p.$('[name="slot-0-1"]').textContent.includes("selected"));
  shiftClick(p, '[name="slot-0-3"]');
  assert.ok(p.$(".tt-limit-bar").textContent.includes("3 times selected"));
  assert.equal(p.$('output[name="limit"]').textContent, "2");
  assert.equal(p.$('[name="limit-default"]'), null);
  const up = p.$('[name="limit-up"]');
  up.focus();
  p.click(up);
  assert.equal(p.dom.window.document.activeElement, up);
  assert.deepEqual(chipCounts(p), ["2/2", "0/3", "0/3", "0/3"]);
  assert.ok(p.$('[name="slot-0-2"]').classList.contains("has-limit"));

  // Use default puts the selected times back on the default.
  p.click('[name="limit-default"]');
  assert.deepEqual(chipCounts(p), ["2/2", "0/2", "0/2", "0/2"]);
  assert.equal(p.$('[name="slot-0-2"]').classList.contains("has-limit"), false);

  // Mixed limits: the first step sets all of them. A booked time sets the floor, with its reason.
  p.click('[name="limit-up"]');
  p.click('[name="limit-up"]');
  p.$('[name="slot-0-1"]').dispatchEvent(
    new p.win.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
  );
  assert.equal(p.$(".tt-limit-bar"), null);
  p.click('[name="slot-0-0"]');
  p.click('[name="slot-0-1"]');
  assert.equal(p.$('output[name="limit"]').textContent, "Mixed");
  assert.equal(
    p.$(".tt-limit-floor").textContent,
    "2 teams already booked 12:30 PM, so the limit can't go below 2.",
  );
  p.click('[name="limit-down"]');
  assert.deepEqual(chipCounts(p), ["2/3", "0/3", "0/4", "0/4"]);
  p.click('[name="limit-down"]');
  assert.equal(p.$('[name="limit-down"]').disabled, true);
  assert.deepEqual(chipCounts(p), ["2/2", "0/2", "0/4", "0/4"]);

  // Select all takes every time; On / off clears the selection and keeps own limits on the chips.
  p.click('[name="limit-select-all"]');
  assert.ok(p.$(".tt-limit-bar").textContent.includes("4 times selected"));
  p.click('[name="limit-mode-onoff"]');
  assert.equal(p.$(".tt-limit-bar"), null);
  assert.deepEqual(chipCounts(p), ["2/2", "0/2", "0/4", "0/4"]);
  assert.equal(p.$('[name="slot-0-0"]').classList.contains("has-limit"), true);

  p.click('[name="save"]');
  await settle(12);
  const saved = w.admin({ action: "admin.forms.get", id: f.id }).form.slots;
  assert.deepEqual(saved.days[0].capacities, {
    "12:30 - 13:00": 2,
    "13:00 - 13:30": 2,
    "13:30 - 14:00": 4,
    "14:00 - 14:30": 4,
  });

  // A reload opens in On / off again and shows the saved limits.
  const q = await openAdmin(w, `#/f/${f.slug}/settings`);
  assert.equal(q.$('[name="limit-mode-onoff"]').getAttribute("aria-pressed"), "true");
  assert.deepEqual(chipCounts(q), ["2/2", "0/2", "0/4", "0/4"]);
});

test("Timetable default: lowering pins booked times, raising clears the pins", async () => {
  const w = boot();
  const f = seed(w, { capacity: 4, booked: [2, 2, 3, 4], capacities: { "12:30 - 13:00": 5 } });
  const p = await openAdmin(w, `#/f/${f.slug}/settings`);
  p.click('[name="edit-rules"]');
  assert.deepEqual(chipCounts(p), ["2/5", "2", "3", "4"]);

  // A limit set by hand is never pinned, even with bookings above the new default.
  for (let i = 0; i < 3; i++) p.click('[name="capacity-down"]');
  assert.equal(p.$('output[name="capacity"]').textContent, "1");
  assert.equal(p.$('[name="capacity-down"]').disabled, true);
  assert.equal(
    p.$(".tt-pin-note").textContent,
    "3 times keep a higher limit because they already have more bookings.",
  );
  assert.deepEqual(chipCounts(p), ["2/5", "2/2", "3/3", "4/4"]);

  for (let i = 0; i < 3; i++) p.click('[name="capacity-up"]');
  assert.equal(p.$(".tt-pin-note"), null);
  assert.deepEqual(chipCounts(p), ["2/5", "2", "3", "4"]);

  // Saved pins are ordinary limits. Use default shows only where the default holds the bookings.
  for (let i = 0; i < 3; i++) p.click('[name="capacity-down"]');
  p.click('[name="save"]');
  await settle(12);
  const saved = w.admin({ action: "admin.forms.get", id: f.id }).form.slots;
  assert.equal(saved.capacity, 1);
  assert.deepEqual(saved.days[0].capacities, {
    "12:30 - 13:00": 5,
    "13:00 - 13:30": 2,
    "13:30 - 14:00": 3,
    "14:00 - 14:30": 4,
  });
  const q = await openAdmin(w, `#/f/${f.slug}/settings`);
  q.click('[name="edit-rules"]');
  q.click('[name="capacity-up"]');
  q.click('[name="limit-mode-bookings"]');
  q.click('[name="slot-0-2"]');
  assert.equal(q.$('[name="limit-default"]'), null);
  q.click('[name="slot-0-0"]');
  q.click('[name="limit-default"]');
  assert.deepEqual(chipCounts(q), ["2/2", "2/2", "3/3", "4/4"]);
});

test("Timetable limits: an off time's limit is dropped; a past day's limits stay", async () => {
  const w = boot();
  w.setNow("2028-03-01T09:00:00Z");
  const f = seed(w, {
    capacity: 1,
    booked: [0, 0, 0, 0],
    capacities: { "12:30 - 13:00": 3 },
    extraDays: [
      {
        id: "old-1",
        label: "Sunday 5 Mar",
        date: "2028-03-05",
        times: ["12:30 - 13:00"],
        capacities: { "12:30 - 13:00": 2 },
      },
    ],
  });
  w.setNow("2028-03-08T09:00:00Z");
  const p = await openAdmin(w, `#/f/${f.slug}/settings`);
  assert.equal(p.$('[name="stale-limits"]'), null);
  p.click('[name="slot-1-0"]');
  assert.equal(
    p.$('[name="stale-limits"]').textContent,
    "1 slot limit on a switched-off time is not saved. Switch the time back on to keep it.",
  );
  p.click('[name="save"]');
  await settle(12);
  assert.equal(p.text().includes("cannot be set to a past date"), false);
  const days = w.admin({ action: "admin.forms.get", id: f.id }).form.slots.days;
  const byId = Object.fromEntries(days.map((d) => [d.id, d]));
  assert.equal(byId["sun-1"].capacities, undefined);
  assert.deepEqual(byId["old-1"].capacities, { "12:30 - 13:00": 2 });
});

test("Timetable totals add up each limit; Copy keeps booked times at their bookings", async () => {
  const w = boot();
  const f = seed(w, {
    capacity: 2,
    booked: [0, 3, 0, 0],
    capacities: { "13:00 - 13:30": 3 },
    extraDays: [
      {
        id: "sun-0",
        label: "Sunday 5 Mar",
        date: "2028-03-05",
        times: TIMES,
        capacities: { "12:30 - 13:00": 3, "13:00 - 13:30": 2 },
      },
    ],
  });
  const p = await openAdmin(w, `#/f/${f.slug}/settings`);
  assert.ok(p.$(".tt-result-title").textContent.includes("2 days · 8 slots · 18 bookings at most"));
  assert.ok(p.text().includes("2 days · 8 slots · 2 bookings per slot · 2 times differ"));
  assert.ok(p.$(".tt-rules-bar").textContent.includes("2 bookings/slot · 2 times differ"));

  // Copy brings the source's limits; 1:00 PM keeps 3, its bookings, over the source's 2.
  p.click('[name="copy-day-0"]');
  p.click('[name="copy-weeks-0-1"]');
  assert.ok(p.$(".tt-copy-targets").textContent.includes("1 limit raised"));
  p.click('[name="copy-apply-0"]');
  p.click('[name="expand-day-1"]');
  assert.deepEqual(chipCounts(p), ["0/3", "3/3", "", ""]);

  // Undo puts the target's limits back.
  p.click('[name="tt-undo"]');
  p.click('[name="expand-day-1"]');
  assert.deepEqual(chipCounts(p), ["", "3/3", "", ""]);
});

test("Timetable Rules bar: the folded count of times that differ follows day edits", async () => {
  const w = boot();
  const f = seed(w, { capacity: 2, booked: [0, 0, 0, 0] });
  const p = await openAdmin(w, `#/f/${f.slug}/settings`);
  const bar = () => p.$(".tt-rules-bar").textContent;
  assert.equal(bar().includes("differ"), false);
  p.click('[name="limit-mode-bookings"]');
  p.click('[name="slot-0-1"]');
  p.click('[name="limit-up"]');
  assert.ok(bar().includes("1 time differs"), "a limit set in Bookings mode");
  p.click('[name="limit-mode-onoff"]');
  p.click('[name="slot-0-1"]');
  assert.equal(bar().includes("differ"), false, "that time switched off");
});

test("Timetable Bookings bar: a custom-hours edit drops the times it removes", async () => {
  const w = boot();
  const f = seed(w, { capacity: 2, booked: [0, 0, 0, 0] });
  const p = await openAdmin(w, `#/f/${f.slug}/settings`);
  p.click('[name="limit-mode-bookings"]');
  p.click('[name="slot-0-0"]');
  shiftClick(p, '[name="slot-0-2"]');
  assert.ok(p.$(".tt-limit-bar").textContent.includes("3 times selected"));
  p.click('[name="own-hours-0"]');
  p.pick("day-start-0-h", "13");
  p.pick("day-start-0-m", "30");
  assert.ok(p.$(".tt-limit-bar").textContent.includes("1 time selected"));
  p.click('[name="limit-up"]');
  assert.deepEqual(chipCounts(p), ["0/3", "0/2"]);
  assert.equal(p.$('[name="stale-limits"]'), null, "no limit is written for a removed time");
});

test("Timetable Bookings bar: Escape clears it and focuses the Bookings switch", async () => {
  const w = boot();
  const f = seed(w, { capacity: 2, booked: [0, 0, 0, 0] });
  const p = await openAdmin(w, `#/f/${f.slug}/settings`);
  p.click('[name="limit-mode-bookings"]');
  p.click('[name="slot-0-1"]');
  const up = p.$('[name="limit-up"]');
  up.focus();
  up.dispatchEvent(new p.win.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  assert.equal(p.$(".tt-limit-bar"), null);
  assert.equal(p.dom.window.document.activeElement, p.$('[name="limit-mode-bookings"]'));
});

test("Timetable Bookings bar: Use default at the top limit keeps focus on a button", async () => {
  const w = boot();
  const f = seed(w, { capacity: 50, booked: [0, 0, 0, 0], capacities: { "13:00 - 13:30": 3 } });
  const p = await openAdmin(w, `#/f/${f.slug}/settings`);
  p.click('[name="limit-mode-bookings"]');
  p.click('[name="slot-0-1"]');
  const back = p.$('[name="limit-default"]');
  back.focus();
  p.click(back);
  assert.equal(p.$('output[name="limit"]').textContent, "50");
  assert.equal(p.$('[name="limit-up"]').disabled, true);
  assert.equal(p.dom.window.document.activeElement, p.$('[name="limit-down"]'));
});

test("Timetable limits: a limit on a removed time says to set the hours back", async () => {
  const w = boot();
  const f = seed(w, { capacity: 1, booked: [0, 0, 0, 0], capacities: { "12:30 - 13:00": 3 } });
  const p = await openAdmin(w, `#/f/${f.slug}/settings`);
  p.click('[name="own-hours-0"]');
  p.pick("day-start-0-h", "13");
  assert.equal(
    p.$('[name="stale-limits"]').textContent,
    "1 slot limit no longer matches a time and is not saved. Set the hours back to keep it.",
  );
});

test("Timetable default: a pin on a switched-off time is not counted in the note", async () => {
  const w = boot();
  const f = seed(w, { capacity: 4, booked: [0, 2, 3, 4] });
  const p = await openAdmin(w, `#/f/${f.slug}/settings`);
  p.click('[name="edit-rules"]');
  for (let i = 0; i < 3; i++) p.click('[name="capacity-down"]');
  assert.ok(p.$(".tt-pin-note").textContent.startsWith("3 times keep"));
  p.click('[name="slot-0-3"]');
  assert.ok(p.$(".tt-pin-note").textContent.startsWith("2 times keep"), "2:00 PM is off");
  p.click('[name="slot-0-3"]');
  assert.ok(p.$(".tt-pin-note").textContent.startsWith("3 times keep"), "back on, still pinned");
  assert.deepEqual(chipCounts(p), ["", "2/2", "3/3", "4/4"]);
});

test("Timetable Repeat week brings each limit, kept at the target's bookings", async () => {
  const w = boot();
  const f = seed(w, {
    capacity: 1,
    booked: [0, 3, 0, 0],
    extraDays: [
      {
        id: "sun-0",
        label: "Sunday 5 Mar",
        date: "2028-03-05",
        times: TIMES,
        capacities: { "12:30 - 13:00": 2, "13:00 - 13:30": 2 },
      },
    ],
  });
  const p = await openAdmin(w, `#/f/${f.slug}/settings`);
  p.click('[name="repeat-week-open"]');
  p.click('[name="rw-weeks-1"]');
  p.click('[name="rw-apply"]');
  p.click('[name="expand-day-1"]');
  assert.deepEqual(chipCounts(p), ["0/2", "3/3", "", ""]);
});
