const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld } = require("../../../../harness/appsscript-mock.js");

const milestones = [
  { id: "m_a", label: { en: "Task 1", ar: "المهمة 1" } },
  { id: "m_b", label: { en: "Task 2", ar: "Task 2" } },
];
const team = (code, title) => ({
  email: "a@b.com",
  leader_name: "أحمد محمد محمود أحمد",
  leader_code: code,
  phone: "01012345678",
  major: "حاسبات",
  level: "صفر / الأولى",
  section: "4C-TH1",
  curriculum: "2020",
  team_size: "1",
  title,
});

function boot() {
  const w = createWorld({ now: Date.parse("2027-10-01T09:00:00Z") });
  w.call("setup");
  w.call("setAdminPin", "4321");
  w.admin = (b) => w.api({ ...b, admin: { pin: "4321" } });
  w.form = w.admin({
    action: "admin.forms.create",
    type: "team_registration",
    title: "Projects",
    term: "Fall 2027",
  }).form;
  w.admin({
    action: "admin.forms.update",
    id: w.form.id,
    patch: { status: "open", progress: { from: "tasks", milestones, students: true } },
  });
  w.one = w.api({ action: "submit", slug: w.form.slug, data: team("4230001", "Library") });
  w.two = w.api({ action: "submit", slug: w.form.slug, data: team("4230002", "Clinic") });
  w.rows = () => w.admin({ action: "admin.submissions", slug: w.form.slug }).submissions;
  w.idOf = (title) => w.rows().find((r) => r.title === title).id;
  w.mark = (o) =>
    w.admin({
      action: "admin.progress.mark",
      slug: w.form.slug,
      submissionId: w.idOf("Library"),
      milestone: "m_a",
      ...o,
    });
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

test(
  "Progress: config on team forms only, duplicate preservation, and cell " +
    "marks survive whole-row saves",
  () => {
    const w = boot();
    const got = w.admin({ action: "admin.forms.get", id: w.form.id });
    assert.deepEqual([got.form.progress.milestones, got.progressMarks], [milestones, {}]);
    assert.equal(
      w.admin({
        action: "admin.forms.update",
        id: w.form.id,
        patch: { progress: { milestones: [{ id: "m_a", label: { en: "" } }] } },
      }).error.code,
      "bad_progress",
    );
    const tasks = w.admin({
      action: "admin.forms.create",
      type: "task_submission",
      title: "Tasks",
      term: "Fall 2027",
    }).form;
    w.admin({ action: "admin.forms.update", id: tasks.id, patch: { progress: { milestones } } });
    assert.equal(w.admin({ action: "admin.forms.get", id: tasks.id }).form.progress, null);
    const copy = w.admin({
      action: "admin.forms.duplicate",
      id: w.form.id,
      title: "Projects 2",
      term: "Spring 2028",
    });
    assert.deepEqual(copy.form.progress.milestones, milestones);

    const before = w.rows().find((r) => r.title === "Library");
    w.setNow("2027-10-02T09:00:00Z");
    const out = w.mark({ state: "submitted", teamNote: " Fix the table " });
    assert.deepEqual(out.progress.m_a, {
      s: "submitted",
      t: "Fix the table",
      p: "",
      at: "2027-10-02T09:00:00.000Z",
      by: "a",
    });
    const after = w.rows().find((r) => r.title === "Library");
    assert.deepEqual([after.updated, after.status], [before.updated, before.status]);
    assert.deepEqual(w.admin({ action: "admin.forms.get", id: w.form.id }).progressMarks, {
      m_a: 1,
    });

    w.admin({
      action: "admin.submission.update",
      slug: w.form.slug,
      submissionId: after.id,
      patch: { status: "approved" },
    });
    w.api({
      action: "update",
      slug: w.form.slug,
      key: w.one.key,
      data: team("4230001", "Library 2"),
    });
    const kept = w.rows().find((r) => r.id === after.id);
    assert.deepEqual([kept.title, kept.progress.m_a.s], ["Library 2", "submitted"]);
  },
);

test("Progress: stale state and invalid milestone, state, note, or id are refused", () => {
  const w = boot();
  w.mark({ state: "submitted" });
  const second = w.admin({
    action: "admin.progress.mark",
    slug: w.form.slug,
    submissionId: w.idOf("Library"),
    milestone: "m_b",
    state: "discussed",
  });
  assert.deepEqual(Object.keys(second.progress).toSorted(), ["m_a", "m_b"]);
  const stale = w.mark({ state: "discussed", baseAt: "" });
  assert.equal(stale.error.code, "changed_meanwhile");
  assert.equal(
    w.mark({ state: "discussed", baseAt: stale.error.details.progress.m_a.at }).ok,
    true,
  );
  for (const [o, code] of [
    [{ milestone: "m_z", state: "submitted" }, "bad_milestone"],
    [{ state: "done" }, "bad_state"],
    [{ privateNote: "x".repeat(501) }, "note_too_long"],
    [{ submissionId: "nope", state: "submitted" }, "submission_not_found"],
  ]) {
    assert.equal(w.mark(o).error.code, code, code);
  }
});

test(
  "Progress: viewer see/mark/hidden permissions and student access with " + "active or expired key",
  () => {
    const w = boot();
    w.mark({ state: "discussed", teamNote: "Well done", privateNote: "Strong" });
    const see = w.client();
    assert.equal(see.client.progress, "see");
    const data = w.api({ action: "viewer.data", token: see.token, slug: w.form.slug });
    assert.deepEqual([data.milestones, data.progressAccess], [milestones, "see"]);
    const lib = data.groups.find((g) => g.title === "Library");
    assert.deepEqual(lib.progress.m_a, {
      s: "discussed",
      t: "Well done",
      p: "Strong",
      at: "2027-10-01T09:00:00.000Z",
    });
    const viewerMark = (token) =>
      w.api({
        action: "viewer.progress.mark",
        token,
        slug: w.form.slug,
        submissionId: lib.id,
        milestone: "m_b",
        state: "submitted",
      });
    assert.equal(viewerMark(see.token).error.code, "forbidden");
    const mark = w.client({ progress: "mark" });
    const out = viewerMark(mark.token);
    assert.deepEqual([out.progress.m_b.s, out.progress.m_b.by], ["submitted", undefined]);
    assert.equal(w.rows().find((r) => r.id === lib.id).progress.m_b.by, "c:" + mark.client.id);

    w.admin({ action: "admin.clients.update", id: see.client.id, patch: { progress: "hidden" } });
    const hidden = w.api({ action: "viewer.data", token: see.token, slug: w.form.slug });
    assert.deepEqual([hidden.milestones, hidden.groups[0].progress], [undefined, undefined]);

    const look = w.api({ action: "lookup", slug: w.form.slug, key: w.one.key });
    assert.deepEqual(look.progress, [
      { id: "m_a", label: milestones[0].label, state: "discussed", note: "Well done" },
      { id: "m_b", label: milestones[1].label, state: "submitted", note: "" },
    ]);
    w.advanceDays(400);
    assert.equal(
      w.api({ action: "lookup", slug: w.form.slug, key: w.one.key }).error.code,
      "key_expired",
    );
    assert.equal(
      w.api({ action: "progress.mine", slug: w.form.slug, key: w.one.key }).progress[0].note,
      "Well done",
    );
    assert.equal(
      w.api({ action: "progress.mine", slug: w.form.slug, key: "wrong" }).error.code,
      "bad_key",
    );
    w.admin({
      action: "admin.forms.update",
      id: w.form.id,
      patch: { progress: { from: "tasks", milestones, students: false } },
    });
    assert.equal(
      w.api({ action: "progress.mine", slug: w.form.slug, key: w.one.key }).progress,
      null,
    );
  },
);
