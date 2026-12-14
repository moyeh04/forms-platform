const test = require("node:test");
const assert = require("node:assert/strict");
const { settle } = require("../../../../../harness/dom.js");
const { boot: bootWorld, openAdmin } = require("../../../../../harness/admin-page.js");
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
  const w = bootWorld();
  w.teams = w.make("team_registration", "Database Teams");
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
  w.form = w.make("reservation", "Discussion", {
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
  w.update = (p) => w.admin({ action: "admin.forms.update", id: w.form.id, patch: p });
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

/* ── Pages ────────────────────────────────────────────────────── */

test(
  "Key booking setting: offered only with a form " + "that issues keys, and saved with its form",
  async () => {
    const w = boot({ keyBooking: { enabled: false } });
    const p = await openAdmin(w, `#/f/${w.form.slug}/settings`);
    assert.equal(p.$('[name="keySource"]'), null, "the form picker waits for the switch");
    p.click('[name="keyBooking"]');
    assert.equal(p.$('[name="keySource"]').value, w.teams.id);
    p.click('[name="save"]');
    await settle(12);
    assert.deepEqual(w.admin({ action: "admin.forms.get", id: w.form.id }).form.keyBooking, {
      enabled: true,
      source: w.teams.id,
    });

    const lone = bootWorld();
    const only = lone.make("reservation", "Seminar");
    const q = await openAdmin(lone, `#/f/${only.slug}/settings`);
    assert.equal(q.$('[name="keyBooking"]'), null);
    assert.ok(q.text().includes("No form gives its students a key yet"));
  },
);

test(
  "Booking series: the dashboard lists bookings under their form and " +
    "makes the next one in one click",
  async () => {
    const w = boot();
    const p = await openAdmin(w);
    assert.equal(p.$$(".card").length, 1, "the booking is not a card of its own");
    const card = p.$(`.card[data-slug="${w.teams.slug}"]`);
    const fold = card.querySelector("details.series");
    assert.equal(fold.open, false, "the bookings are folded until asked for");
    assert.ok(
      fold.querySelector(".series-latest").textContent.includes(w.form.title),
      "the fold names the newest booking",
    );
    fold.open = true;
    p.fire(fold, "toggle");
    assert.deepEqual(
      [...card.querySelectorAll(".series-title")].map((n) => n.textContent),
      [w.form.title],
    );
    p.click('[name="next-booking"]');
    await settle(12);
    assert.ok(p.win.location.hash.endsWith("/timetable"), "the new booking opens on its timetable");
    assert.equal(w.admin({ action: "admin.forms.list" }).forms.length, 3);
    const again = await openAdmin(w);
    assert.equal(again.$$(".series-title").length, 2);
    assert.equal(again.$(".series-count").textContent, "2");
    const reopened = await openAdmin(w);
    assert.equal(reopened.$("details.series").open, false, "a new window starts folded");
  },
);

test(
  "Linked booking setup: hides Questions tab, shows live-link banner, " + "and unlinks cleanly",
  async () => {
    const w = boot();
    const p = await openAdmin(w, `#/f/${w.form.slug}/timetable`);
    assert.equal(p.$('[name="tab-questions"]'), null, "Questions tab hidden for linked booking");
    const banner = p.$(".linked-banner");
    assert.ok(banner, "live-link banner shown on Timetable");
    assert.ok(banner.textContent.includes("Linked live to Database Teams"));
    assert.ok(
      banner.querySelector('[name="open-parent-form"]').getAttribute("href").includes(w.teams.slug),
    );
    p.click('[name="tab-settings"]');
    assert.ok(p.$(".linked-banner"), "live-link banner shown on Setup");

    // Clicking "Change link or switch to standalone" opens Booking with a key panel.
    p.click('[name="manage-link"]');
    assert.ok(p.$('[name="keyBooking"]'), "Booking with a key toggle revealed");
    p.click('[name="keyBooking"]');
    p.click('[name="save"]');
    await settle(12);
    assert.ok(p.$('[name="tab-questions"]'), "Questions tab restored once switched to standalone");
    assert.equal(p.$(".linked-banner"), null, "live-link banner gone on standalone booking");
  },
);

test(
  "Unbooked teams & Book/Move/Cancel: books unbooked team in place, moves slot, " +
    "and cancels back to Not booked",
  async () => {
    const w = boot();
    assert.equal(w.book(w.keyA, { day: "sunday", time: "12:30 - 12:50" }).ok, true);
    const p = await openAdmin(w, `#/f/${w.form.slug}`);
    assert.equal(p.$('[name="booking-view-booked"]').textContent, "Booked (1)");
    assert.equal(p.$('[name="booking-view-unbooked"]').textContent, "Not booked (1)");

    // Switch to Not booked, filter by search, and book the unbooked team via modal.
    p.click('[name="booking-view-unbooked"]');
    assert.equal(p.$$(".unbooked-card").length, 1);
    assert.ok(p.$(".unbooked-card").textContent.includes("Clinic Booking"));
    p.type('[name="search"]', "no-such-team");
    assert.equal(p.$$(".unbooked-card").length, 0);
    p.type('[name="search"]', "Clinic");
    assert.equal(p.$$(".unbooked-card").length, 1);
    p.type('[name="search"]', "");

    const mailBefore = w.mail.length;
    // Printing while on Not booked tab exports filtered unbooked teams instead of empty bookings.
    p.win.print = () => {};
    p.click('[name="print-menu-browser"]');
    const unbookedSheet = p.$(".print-sheet");
    assert.ok(
      unbookedSheet && unbookedSheet.textContent.includes("Not booked"),
      "Not booked tab prints Not booked sheet",
    );
    assert.ok(unbookedSheet.textContent.includes("Clinic Booking"));
    p.win.dispatchEvent(new p.win.Event("afterprint"));

    // Past days & past times are disabled with (Past) and skipped in Book slot.
    const origNow = w.nowMs;
    const origSlots = w.admin({ action: "admin.forms.get", id: w.form.id }).form.slots;
    const daysWithPast = [
      { label: "Past Day", date: "2027-09-02", times: ["12:30 - 12:50"] },
      { label: "Today", date: "2027-09-04", times: ["09:00 - 09:20", "16:00 - 16:20"] },
      ...origSlots.days,
    ];
    assert.equal(w.update({ slots: { days: daysWithPast, capacity: 1 } }).ok, true);
    w.nowMs = Date.parse("2027-09-04T10:00:00Z"); // 13:00 Africa/Cairo on 2027-09-04.
    const pPast = await openAdmin(w, `#/f/${w.form.slug}`);
    pPast.click('[name="booking-view-unbooked"]');
    pPast.click('[name="book-for-team"]');
    await settle(2);
    const dayOpts = [...pPast.$$('dialog[open] select[name="slot-day"] option')];
    assert.equal(dayOpts[0].disabled, true, "past day is disabled");
    assert.ok(dayOpts[0].textContent.includes("(Past)"));
    assert.equal(pPast.$('dialog[open] select[name="slot-day"]').value, "today");
    const timeOpts = [...pPast.$$('dialog[open] select[name="slot-time"] option')];
    assert.equal(timeOpts[0].disabled, true, "past time slot on today is disabled");
    assert.ok(timeOpts[0].textContent.includes("(Past)"));
    assert.equal(pPast.$('dialog[open] select[name="slot-time"]').value, "16:00 - 16:20");
    pPast.click("dialog[open] .dialog-close");
    w.nowMs = origNow;
    w.update({ slots: origSlots });

    // Hides send-email checkbox when team has no email, and warns when emailed === false.
    const noEmailTeam = {
      ref: "TR-NOEMAIL",
      number: 9,
      name: "No Mail",
      title: "Offline",
      email: "",
    };
    p.win.App.admin.responses.bookForTeam(w.form, noEmailTeam, { all: [], reload() {} });
    assert.equal(
      p.$('dialog[open] [name="send-email"]'),
      null,
      "send-email checkbox hidden when team has no email",
    );
    p.click("dialog[open] .dialog-close");

    p.click('[name="book-for-team"]');
    await settle(2);
    assert.ok(p.$("dialog[open]"), "Book slot dialog opened");
    const origMail = w.ctx.MailApp.sendEmail;
    w.ctx.MailApp.sendEmail = () => {
      throw new Error("quota");
    };
    p.click('dialog[open] [name="send-email"]');
    p.click('dialog[open] [name="confirm-book"]');
    await settle(12);
    w.ctx.MailApp.sendEmail = origMail;
    assert.ok(
      p.$(".toast")?.textContent.includes("confirmation email could not be sent"),
      "toast notes when requested confirmation email failed",
    );
    assert.equal(p.$('[name="booking-view-booked"]').textContent, "Booked (2)");
    assert.equal(p.$('[name="booking-view-unbooked"]').textContent, "Not booked (0)");
    assert.equal(w.mail.length, mailBefore, "no email recorded when MailApp threw");

    // Add a third slot so Move slot can move a booking in 2 clicks.
    const curForm = w.admin({ action: "admin.forms.get", id: w.form.id }).form;
    curForm.slots.days[0].times.push("13:20 - 13:40");
    w.update({ slots: curForm.slots });

    const p2 = await openAdmin(w, `#/f/${w.form.slug}`);
    p2.click('[name="move-slot"]');
    await settle(2);
    assert.ok(p2.$("dialog[open]").textContent.includes("Move slot"));
    p2.click('dialog[open] [name="confirm-move"]');
    await settle(12);
    assert.ok(p2.text().includes("1:20 PM"), "moved booking appears in its new time slot");

    // Direct row Cancel button uses Cancel booking copy and returns team to Not booked.
    p2.click('[name="cancel-submission"]');
    await settle(2);
    const dlgText = p2.$("dialog[open]").textContent;
    assert.ok(dlgText.includes("Cancel booking"));
    assert.ok(dlgText.includes("moves back to Not booked"));
    p2.click("dialog[open] .btn-danger");
    await settle(12);
    assert.equal(p2.$('[name="booking-view-booked"]').textContent, "Booked (1)");
    assert.equal(p2.$('[name="booking-view-unbooked"]').textContent, "Not booked (1)");
  },
);

test("Book slot dialog: each time counts its open places from its own limit", async () => {
  const w = boot({
    slots: {
      days: [
        {
          label: "Sunday",
          date: "2027-11-14",
          times: ["12:30 - 12:50", "12:55 - 13:15"],
          capacities: { "12:30 - 12:50": 3 },
        },
      ],
      capacity: 1,
    },
  });
  assert.equal(w.book(w.keyA, { day: "sunday", time: "12:30 - 12:50" }).ok, true);
  const p = await openAdmin(w, `#/f/${w.form.slug}`);
  p.click('[name="booking-view-unbooked"]');
  p.click('[name="book-for-team"]');
  await settle(2);
  const day = p.$('dialog[open] select[name="slot-day"] option');
  assert.ok(day.textContent.endsWith("3 open"), day.textContent);
  const times = [...p.$$('dialog[open] select[name="slot-time"] option')].map((o) => o.textContent);
  assert.ok(times[0].endsWith("2 of 3 open"), times[0]);
  assert.ok(times[1].endsWith("1 of 1 open"), times[1]);
});
