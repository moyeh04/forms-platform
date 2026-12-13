const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld } = require("../../../../harness/appsscript-mock.js");

function boot(type = "team_registration") {
  const w = createWorld();
  w.call("setup");
  w.call("setAdminPin", "4321");
  w.admin = (b) => w.api({ ...b, admin: { pin: "4321" } });
  w.form = w.admin({
    action: "admin.forms.create",
    type,
    title: "Teams",
    term: "Fall 2027",
  }).form;
  w.admin({
    action: "admin.forms.update",
    id: w.form.id,
    patch: { status: "open" },
  });
  w.get = () => w.admin({ action: "admin.forms.get", id: w.form.id }).form;
  w.submit = (data) => w.api({ action: "submit", slug: w.form.slug, data });
  return w;
}

const leader = {
  email: "a@b.com",
  leader_name: "أحمد محمد محمود أحمد",
  leader_code: "4230001",
  phone: "01012345678",
  major: "حاسبات",
  level: "صفر / الأولى",
  section: "4C-TH1",
  curriculum: "2020",
  title: "Library System",
};
const member = (code) => ({
  name: "سارة خالد حسن علي",
  phone: "01112345678",
  code,
  level: "صفر / الأولى",
  curriculum: "2020",
  section: "4C-TH1",
});

test("Templates & reservation teammates: default ranges and optional teammate validation", () => {
  assert.deepEqual(boot("team_registration").get().rules.teamSize, { min: 1, max: 6 });
  const tasks = boot("task_submission").get();
  assert.deepEqual(tasks.rules.teamSize, { min: 1, max: 5 });
  assert.equal(tasks.fields.find((f) => f.id === "team_size").required, true);
  assert.equal(tasks.fields.find((f) => f.id === "members").required, true);
  assert.deepEqual(tasks.steps.find((s) => s.id === "members").fields, ["team_size", "members"]);

  const w = boot("reservation");
  const settings = w.get();
  const resMembers = settings.fields.find((f) => f.role === "members");
  assert.deepEqual([resMembers.enabled, resMembers.required, resMembers.min], [false, true, 1]);
  assert.equal(
    settings.fields.some((f) => f.role === "team_size"),
    false,
  );

  const base = { ...leader, slot: { day: "day-one", time: "12:30 - 12:50" } };
  settings.slots.days = [
    { id: "day-one", label: "Sunday", date: "2027-11-14", times: ["12:30 - 12:50"] },
  ];
  settings.slots.capacity = 3;
  w.admin({ action: "admin.forms.update", id: w.form.id, patch: { slots: settings.slots } });
  assert.equal(w.submit(base).ok, true, "disabled reservation stays solo-only");

  w.admin({
    action: "admin.forms.update",
    id: w.form.id,
    patch: {
      fields: settings.fields.map((field) =>
        field.role === "members" ? { ...field, enabled: true, required: true } : field,
      ),
      steps: settings.steps.map((step) =>
        step.id === "project" ? { ...step, fields: step.fields.concat(["members"]) } : step,
      ),
    },
  });
  const teammate = member("4230002");
  assert.equal(
    w.submit({ ...base, leader_code: "4230005", members: [] }).error.details.members.error,
    "too_few_members",
  );
  assert.equal(w.submit({ ...base, leader_code: "4230006", members: [teammate] }).ok, true);
  const saved = w
    .admin({ action: "admin.submissions", slug: w.form.slug })
    .submissions.find((row) => row.code === "4230006");
  assert.deepEqual(saved.data.members, [teammate]);
  assert.equal(
    w.submit({ ...base, leader_code: "4230010", members: [{ ...teammate, name: "علي حسن" }] }).error
      .details.members.nested["0.name"].error,
    "arabic_parts",
  );
});

test(
  "Admin: teamSize validation, public exposure, enforcement, teamSizes stats, " + "and edit sync",
  () => {
    const w = boot();
    const patch = (teamSize) =>
      w.admin({ action: "admin.forms.update", id: w.form.id, patch: { rules: { teamSize } } });

    // Reject impossible bounds and coerce string numbers.
    assert.equal(patch({ min: 0, max: 3 }).error.code, "bad_team_size");
    assert.equal(patch({ min: 4, max: 3 }).error.code, "bad_team_size");
    assert.equal(patch({ min: 1, max: 21 }).error.code, "bad_team_size");
    assert.equal(patch({ min: "2", max: "5" }).ok, true);

    const updated = patch({ min: 3, max: 4 });
    assert.deepEqual(updated.form.rules.teamSize, { min: 3, max: 4 });
    assert.equal(updated.form.rules.uniqueBy, "leader_code", "other rules are kept");
    assert.deepEqual(w.api({ action: "getForm", slug: w.form.slug }).form.rules.teamSize, {
      min: 3,
      max: 4,
    });

    // Submission enforces range.
    assert.equal(
      w.submit({ ...leader, team_size: "2", members: [member("4230002")] }).error.details.team_size
        .error,
      "invalid_team_size",
    );
    assert.equal(
      w.submit({
        ...leader,
        team_size: "5",
        members: [1, 2, 3, 4].map((i) => member("423010" + i)),
      }).error.details.team_size.error,
      "invalid_team_size",
    );
    assert.equal(
      w.submit({ ...leader, team_size: "3", members: [member("4230002"), member("4230003")] }).ok,
      true,
    );
    assert.equal(
      w.submit({
        ...leader,
        leader_code: "4230010",
        team_size: "4",
        members: [member("4230011"), member("4230012"), member("4230013")],
      }).ok,
      true,
    );
    assert.deepEqual(
      { ...w.admin({ action: "admin.forms.get", id: w.form.id }).teamSizes },
      { 3: 1, 4: 1 },
    );

    // Admin edit keeps team_size and members count synchronized.
    const sub = w.admin({ action: "admin.submissions", slug: w.form.slug }).submissions[0];
    assert.equal(
      w.admin({
        action: "admin.submission.update",
        slug: w.form.slug,
        submissionId: sub.id,
        patch: { data: { ...sub.data, team_size: "4" } },
      }).error.details.members.error,
      "members_count",
    );
    assert.equal(
      w.admin({
        action: "admin.submission.update",
        slug: w.form.slug,
        submissionId: sub.id,
        patch: {
          data: {
            ...sub.data,
            team_size: "4",
            members: [member("4230002"), member("4230003"), member("4230004")],
          },
        },
      }).ok,
      true,
    );
  },
);

test("Admin: sizeAlerts are cleaned, validated, and never exposed to students", () => {
  const w = boot();
  const patch = (sizeAlerts) =>
    w.admin({ action: "admin.forms.update", id: w.form.id, patch: { rules: { sizeAlerts } } });
  const r = patch({
    critical: { on: true, below: "3" },
    warning: { on: true, below: 5 },
    extra: 1,
  });
  assert.deepEqual(r.form.rules.sizeAlerts, {
    critical: { on: true, below: 3 },
    warning: { on: true, below: 5 },
  });
  assert.equal(r.form.rules.uniqueBy, "leader_code");
  const order = patch({ critical: { on: true, below: 4 }, warning: { on: true, below: 4 } });
  assert.equal(order.error.code, "bad_size_alerts");
  assert.deepEqual(order.error.details, { level: "warning", error: "order" });
  assert.equal(patch({ critical: { on: true, below: 1 } }).error.details.error, "range");
  assert.equal(patch({ warning: { on: true, below: 7 } }).error.code, "bad_size_alerts");
  assert.deepEqual(
    w.admin({ action: "admin.forms.get", id: w.form.id }).form.rules.sizeAlerts.warning,
    { on: true, below: 5 },
    "a refused save changes nothing",
  );
  const pub = w.api({ action: "getForm", slug: w.form.slug });
  assert.equal(JSON.stringify(pub).includes("sizeAlerts"), false);
});

test("Size note: saved with range, cleaned, preserved across edits, public, and removable", () => {
  const w = boot();
  const save = (teamSize) =>
    w.admin({ action: "admin.forms.update", id: w.form.id, patch: { rules: { teamSize } } });
  const r = save({
    min: 1,
    max: 5,
    notice: {
      sizes: ["4", 3, 3, 9],
      text: { en: "  Others join to reach {max}. ", ar: "" },
    },
  });
  assert.deepEqual(r.form.rules.teamSize.notice, {
    sizes: [3, 4],
    text: { en: "Others join to reach {max}.", ar: "" },
  });
  assert.deepEqual(save({ min: 1, max: 4 }).form.rules.teamSize.notice.sizes, [3, 4]);
  assert.deepEqual(
    w.api({ action: "getForm", slug: w.form.slug }).form.rules.teamSize.notice.sizes,
    [3, 4],
  );
  assert.equal(save({ min: 1, max: 4, notice: null }).form.rules.teamSize.notice, undefined);
});

test("Specialization: majors filter limits public options and server validation", () => {
  const w = boot();
  w.admin({
    action: "admin.forms.update",
    id: w.form.id,
    patch: { rules: { majors: ["حاسبات"] } },
  });
  const pub = w.api({ action: "getForm", slug: w.form.slug }).form;
  assert.deepEqual(
    pub.fields.find((f) => f.id === "major").options.map((o) => o.value),
    ["حاسبات"],
  );
  assert.deepEqual(pub.rules.majors, ["حاسبات"]);
  const wrongMajor = w.submit({ ...leader, major: "اتصالات", team_size: "1", members: [] });
  assert.equal(wrongMajor.error.details.major.error, "invalid_choice");
  assert.equal(w.submit({ ...leader, major: "حاسبات", team_size: "1", members: [] }).ok, true);
  w.admin({ action: "admin.forms.update", id: w.form.id, patch: { rules: { majors: [] } } });
  assert.equal(
    w.api({ action: "getForm", slug: w.form.slug }).form.fields.find((f) => f.id === "major")
      .options.length,
    5,
  );
});

test("Sections: sections filter applies to both leader and member options and validation", () => {
  const w = boot();
  w.admin({
    action: "admin.forms.update",
    id: w.form.id,
    patch: { rules: { sections: ["4C-TH1", "4C-T1"] } },
  });
  const pub = w.api({ action: "getForm", slug: w.form.slug }).form;
  assert.deepEqual(
    pub.fields.find((f) => f.id === "section").options.map((o) => o.value),
    ["4C-TH1", "4C-T1"],
  );
  const memberSection = pub.fields
    .find((f) => f.type === "members")
    .fields.find((f) => f.id === "section");
  assert.deepEqual(
    memberSection.options.map((o) => o.value),
    ["4C-TH1", "4C-T1"],
  );
  assert.equal(
    w.submit({ ...leader, section: "4C-TH2", team_size: "1", members: [] }).error.details.section
      .error,
    "invalid_choice",
  );
  assert.equal(w.submit({ ...leader, section: "4C-T1", team_size: "1", members: [] }).ok, true);
  w.admin({ action: "admin.forms.update", id: w.form.id, patch: { rules: { sections: [] } } });
  assert.ok(
    w.api({ action: "getForm", slug: w.form.slug }).form.fields.find((f) => f.id === "section")
      .options.length > 2,
  );
});
