const test = require("node:test");
const assert = require("node:assert/strict");
const { settle } = require("../harness/dom.js");
const { boot: bootWorld, openAdmin } = require("../harness/admin-page.js");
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
