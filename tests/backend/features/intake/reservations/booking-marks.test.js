const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld } = require("../../../../harness/appsscript-mock.js");

function boot() {
  const w = createWorld();
  w.call("setup");
  w.call("setAdminPin", "4321");
  w.admin = (b) => w.api({ ...b, admin: { pin: "4321" } });
  w.form = w.admin({
    action: "admin.forms.create",
    type: "reservation",
    title: "Booking Form 1",
    term: "Fall 2027",
  }).form;
  w.admin({
    action: "admin.forms.update",
    id: w.form.id,
    patch: {
      status: "open",
      slots: {
        days: [{ label: "Day 1", date: "2027-11-14", times: ["12:30 - 12:50"] }],
        capacity: 1,
      },
      marks: { team: 20, individual: 5 },
    },
  });
  const day = w.admin({ action: "admin.forms.get", id: w.form.id }).form.slots.days[0].id;
  w.api({
    action: "submit",
    slug: w.form.slug,
    data: {
      email: "a@b.com",
      leader_name: "أحمد محمد محمود أحمد",
      leader_code: "4230001",
      phone: "01012345678",
      major: "حاسبات",
      level: "صفر / الأولى",
      section: "4C-TH1",
      curriculum: "2020",
      title: "Project 1",
      slot: { day, time: "12:30 - 12:50" },
    },
  });
  w.id = w.admin({ action: "admin.submissions", slug: w.form.slug }).submissions[0].id;
  w.client = (o = {}) =>
    w.admin({
      action: "admin.clients.create",
      name: "Instructor 1",
      forms: [w.form.slug],
      withKey: false,
      ...o,
    });
  return w;
}

test("Booking marks: the admin saves within the maximums of the form", () => {
  const w = boot();
  const save = (o) =>
    w.admin({ action: "admin.marks.save", slug: w.form.slug, submissionId: w.id, ...o });
  assert.equal(save({ team: 21 }).error.code, "bad_mark", "over the team maximum");
  assert.equal(save({ members: [6] }).error.code, "bad_mark", "over the individual maximum");
  const out = save({ team: 18, members: [4.5] }).marks;
  assert.deepEqual([out.team, out.teamMax, out.individualMax], [18, 20, 5]);
  assert.equal(out.members[0].total, 22.5, "a member total is the team mark plus their own");
});

test("Booking marks: only a link with review rights and the Mark column may save", () => {
  const w = boot();
  const save = (token) =>
    w.api({ action: "viewer.marks.save", token, slug: w.form.slug, submissionId: w.id, team: 9 });
  assert.equal(save(w.client().token).error.code, "forbidden", "a read-only link");
  const hidden = w.client({ canReview: true, hiddenColumns: ["mark"] });
  assert.equal(save(hidden.token).error.code, "forbidden", "a link that hides marks");
  assert.equal(save(w.client({ canReview: true }).token).marks.team, 9);
});
