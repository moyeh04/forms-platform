const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld } = require("../../../harness/appsscript-mock.js");

const slot = (i) => ({
  day: "sunday",
  time: ["12:30 - 12:50", "12:55 - 13:15"][i],
});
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
  const w = createWorld();
  w.call("setup");
  w.call("setAdminPin", "4321");
  w.admin = (b) => w.api({ ...b, admin: { pin: "4321" } });
  w.teams = w.admin({
    action: "admin.forms.create",
    type: "team_registration",
    title: "Database Teams",
    term: "Fall 2027",
  }).form;
  w.admin({
    action: "admin.forms.update",
    id: w.teams.id,
    patch: { status: "open" },
  });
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
  w.form = w.admin({
    action: "admin.forms.create",
    type: "reservation",
    title: "Discussion",
    term: "Fall 2027",
  }).form;
  w.update = (p) => w.admin({ action: "admin.forms.update", id: w.form.id, patch: p });
  w.update({
    status: "open",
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

const { openPage, helpers, settle } = require("../../../harness/dom.js");

async function openForm(w) {
  const dom = await openPage("index.html", w, { query: `?f=${w.form.slug}` });
  dom.window.App.form.init();
  await settle();
  return { dom, win: dom.window, ...helpers(dom.window) };
}

test(
  "Key booking page: single key box confirms team without PII, books a slot, " +
    "and draws a time ticket",
  async () => {
    const w = boot();
    const p = await openForm(w);
    assert.equal(p.$$(".key-input").length, 1);
    assert.equal(p.text().includes("Already registered"), false);
    assert.equal(p.$(".step-title").textContent, "Your team");
    assert.ok(p.text().includes('registered in "Database Teams"'));
    assert.equal(p.$('[name="leader_name"]'), null);

    p.submitForm();
    await settle();
    assert.ok(p.text().includes("That key is not right"));
    p.type("#team-key", "00000");
    p.submitForm();
    await settle();
    assert.equal(p.$("#team-key").value, "00000");

    p.type("#team-key", w.keyA);
    p.submitForm();
    await settle();
    assert.ok(p.text().includes("Library System") && p.text().includes("سارة خالد حسن علي"));
    assert.equal(p.text().includes("01012345678"), false, "no phone number is shown");

    p.submitForm();
    await settle();
    assert.equal(p.$(".step-title").textContent, "Time slot");
    p.submitForm();
    await settle();
    assert.ok(p.$(".field.has-error"));
    p.click(p.$(".cal-date.is-day:not([disabled])"));
    await settle();
    p.click(p.$(".slot-chip.time"));
    await settle();
    p.submitForm();
    await settle();
    p.submitForm();
    await settle(12);
    assert.ok(p.$('#ticket [name="when"]').textContent.includes("12:30 PM - 12:50 PM"));
    assert.equal(p.$$(".key-digit").length, 0);
    assert.ok(p.$('[name="team-key-note"]'));
    assert.equal(w.rows()[0].data.leader_code, "4230001");
  },
);

test(
  "Key booking page: booked team opens, moves, or closes its booking, and " +
    "respects read-only / other-key switch",
  async () => {
    const w = boot();
    w.book(w.keyA, slot(0));
    const p = await openForm(w);
    p.type("#team-key", w.keyA);
    p.submitForm();
    await settle();
    assert.ok(p.$('[name="team-booked"]').textContent.includes("Sunday - 12:30 PM - 12:50 PM"));
    assert.equal(p.$('button[type="submit"]'), null);
    assert.equal(p.$('[name="open-booking"]').textContent.trim(), "Change the time");

    p.click('[name="open-booking"]');
    await settle();
    assert.equal(p.$(".step-title").textContent, "Time slot");
    assert.equal(p.$('[name="slot-move"]'), null);
    // Close without changing returns cleanly to empty key box.
    p.submitForm();
    await settle();
    assert.ok(p.text().includes("Cancel registration"));
    p.click('[name="close-edit"]');
    await settle();
    assert.equal(p.$("#team-key").value, "");

    // Reopen and move to slot 1.
    p.type("#team-key", w.keyA);
    p.submitForm();
    await settle();
    p.click('[name="open-booking"]');
    await settle();
    p.click(p.$$(".slot-chip.time")[1]);
    await settle();
    assert.ok(p.$('[name="slot-move"]').textContent.includes("12:30 PM - 12:50 PM"));
    p.submitForm();
    await settle();
    assert.equal(p.$$(".review-group .link-btn").length, 1);
    p.submitForm();
    await settle(12);
    assert.equal(w.rows()[0].data.slot.time, slot(1).time);
    assert.ok(p.$('#ticket [name="when"]').textContent.includes("12:55 PM - 1:15 PM"));

    // Read-only booking shows "Open my registration" and "Try another key" resets to keyB.
    w.update({ editKey: { enabled: true, days: 7, allowEdit: false, allowDelete: false } });
    const q = await openForm(w);
    q.type("#team-key", w.keyA);
    q.submitForm();
    await settle();
    assert.equal(q.$('[name="open-booking"]').textContent.trim(), "Open my registration");
    q.click('[name="other-key"]');
    await settle();
    assert.equal(q.$("#team-key").value, "");
    q.type("#team-key", w.keyB);
    q.submitForm();
    await settle();
    assert.equal(q.$('button[type="submit"]').textContent.trim(), "Next");
  },
);

test(
  "Key booking page: team-key lockout countdown ticks, expires cleanly, " +
    "and clears on bad format",
  async (t) => {
    const w = boot();
    for (let i = 0; i < 10; i++) {
      w.api({ action: "bookingTeam", slug: w.form.slug, key: "00000" });
    }
    const p = await openForm(w);
    t.after(() => p.dom.window.close());
    let now = Date.parse("2027-10-15T10:00:00Z");
    const timers = new Map();
    let nextId = 1;
    p.win.Date.now = () => now;
    p.win.setTimeout = (fn) => {
      const id = nextId++;
      timers.set(id, fn);
      return id;
    };
    p.win.clearTimeout = (id) => timers.delete(id);
    const flushOneTick = () => {
      const first = [...timers.entries()][0];
      assert.ok(first, "a countdown timer is scheduled");
      timers.delete(first[0]);
      first[1]();
    };

    p.type("#team-key", "00000");
    p.submitForm();
    await settle(4);
    assert.ok(p.$(".error").textContent.includes("00:01:00"), "initial lockout clock shown");

    now += 1000;
    flushOneTick();
    assert.ok(p.$(".error").textContent.includes("00:00:59"), "team-key countdown ticks by 1s");

    p.type("#team-key", "123");
    p.submitForm();
    await settle(4);
    assert.equal(p.$(".error").textContent, "That key is not right.");
    assert.equal(timers.size, 0, "short-key validation clears active lockout timer");

    p.type("#team-key", "00000");
    p.submitForm();
    await settle(4);
    assert.ok(p.$(".error").textContent.includes("00:01:00"));
    now += 61 * 1000;
    flushOneTick();
    assert.equal(p.$(".error").textContent.includes("00:00:00"), false);
    assert.equal(p.$(".error").textContent, "Too many tries. Try again later.");
    assert.equal(timers.size, 0);
  },
);
