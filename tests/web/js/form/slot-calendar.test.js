const test = require("node:test");
const assert = require("node:assert/strict");
const { settle } = require("../../../harness/dom.js");
const { boot, open, AR_NAME, fillAbout, fillStudy } = require("../../../harness/form-page.js");

/**
 * Opens a reservation at its time slot step.
 *
 * @param {!Object} w The world.
 * @return {!Promise<!Object>} The page.
 */
async function atSlots(w) {
  const p = await open(w);
  await fillAbout(p, "4230002");
  p.submitForm();
  await settle();
  await fillStudy(p);
  p.submitForm();
  await settle();
  p.type('[name="title"]', "Project 1");
  p.submitForm();
  await settle();
  return p;
}

/**
 * Finds the button of a booking day by its label.
 *
 * @param {!Object} p The page.
 * @param {string} label The label.
 * @return {?Element} The button.
 */
function dayButton(p, label) {
  return p.$$(".cal-date.is-day").find((b) => b.title === label) || null;
}

test(
  "Slot calendar: picks date before time across months and greys out full or " + "past days",
  async () => {
    const w = boot("reservation", {
      slots: {
        days: [
          { label: "Day 1", date: "2027-11-14", times: ["10:00 - 10:20"] },
          { label: "Day 2", date: "2027-12-05", times: ["11:00 - 11:20"] },
        ],
        capacity: 1,
      },
    });
    w.api({
      action: "submit",
      slug: w.form.slug,
      data: {
        email: "a@b.com",
        leader_name: AR_NAME,
        leader_code: "4230001",
        phone: "01012345678",
        major: "حاسبات",
        level: "صفر / الأولى",
        section: "4C-TH1",
        curriculum: "2020",
        title: "Taken",
        slot: { day: "day-1", time: "10:00 - 10:20" },
      },
    });
    const p = await atSlots(w);
    assert.equal(p.$$(".cal-wd").length, 7);
    assert.equal(p.$$(".slot-chip.time").length, 0);
    assert.ok(p.$(".cal-month").textContent.includes("November"));
    assert.equal(p.$$('.cal-date[aria-pressed="true"]').length, 0);
    assert.equal(dayButton(p, "Day 1").disabled, true);
    p.click(p.$('[name="month-next"]'));
    await settle();
    p.click(dayButton(p, "Day 2"));
    await settle();
    assert.equal(dayButton(p, "Day 2").getAttribute("aria-pressed"), "true");
    assert.ok(p.$$(".slot-chip.time")[0].textContent.includes("11:00 AM - 11:20 AM"));

    // Past timetable opens on its last month with past days disabled and marked is-past.
    const pastW = boot("reservation");
    pastW.setNow("2020-01-01T09:00:00Z");
    pastW.admin({
      action: "admin.forms.update",
      id: pastW.form.id,
      patch: {
        status: "open",
        slots: {
          days: [
            { label: "Day 1", date: "2020-01-05", times: ["10:00 - 10:20"] },
            { label: "Day 2", date: "2020-01-12", times: ["11:00 - 11:20"] },
          ],
          capacity: 1,
        },
      },
    });
    pastW.setNow("2026-06-01T09:00:00Z");
    const q = await atSlots(pastW);
    const past = dayButton(q, "Day 1");
    assert.equal(past.disabled, true);
    assert.ok(past.classList.contains("is-past"));
    assert.ok(past.getAttribute("aria-label").includes("The day has passed"));
    assert.ok(q.$(".cal-month").textContent.includes("January 2020"));
  },
);

test("Slot calendar: each time counts its own places left, from its own limit", async () => {
  const w = boot("reservation", {
    slots: {
      days: [
        {
          label: "Day 1",
          date: "2027-11-14",
          times: ["10:00 - 10:20", "11:00 - 11:20"],
          capacities: { "10:00 - 10:20": 3 },
        },
      ],
      capacity: 1,
    },
  });
  const p = await atSlots(w);
  assert.ok(dayButton(p, "Day 1").textContent.includes("4 left"));
  p.click(dayButton(p, "Day 1"));
  await settle();
  const [ten, eleven] = p.$$(".slot-chip.time");
  assert.equal(ten.querySelector(".slot-left")?.textContent, "3 left");
  assert.equal(eleven.querySelector(".slot-left"), null, "a time that takes one team has no count");
});
