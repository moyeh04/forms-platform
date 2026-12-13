const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld } = require("../../../../harness/appsscript-mock.js");

const ID = (c) => c.repeat(33);

function boot(type = "team_registration", patch = {}) {
  const w = createWorld();
  w.call("setup");
  w.call("setAdminPin", "4321");
  w.admin = (b) => w.api({ ...b, admin: { pin: "4321" } });
  const form = w.admin({
    action: "admin.forms.create",
    type,
    title: "Database Team Project",
    term: "Fall 2027",
  }).form;
  w.admin({
    action: "admin.forms.update",
    id: form.id,
    patch: { status: "open", ...patch },
  });
  w.form = form;
  w.submit = (data, extra = {}) => w.api({ action: "submit", slug: form.slug, data, ...extra });
  w.rows = () => w.sheet(form.sheetId, "Responses").rows();
  return w;
}

const sized = (d) => ({
  team_size: String((d.members || []).length + 1),
  ...d,
});
const team = (o = {}) =>
  sized({
    email: "Sara@Example.com",
    leader_name: "أحمد محمد محمود أحمد",
    leader_code: "4230999",
    phone: "+201012345678",
    major: "حاسبات",
    level: "صفر / الأولى",
    section: "4C-TH1",
    curriculum: "2020",
    members: [
      {
        name: "سارة خالد حسن علي",
        phone: "01112345678",
        code: "4230998",
        level: "صفر / الأولى",
        curriculum: "2020",
        section: "4C-TH1",
      },
    ],
    title: "Library System",
    ...o,
  });

test("Submit: stores a clean row and returns a reference and a 5-digit key", () => {
  const w = boot();
  const r = w.submit(team());
  assert.equal(r.ok, true);
  assert.match(r.ref, /^TR-2027-0001$/);
  assert.match(r.key, /^\d{5}$/);
  assert.ok(Date.parse(r.keyExpires) > Date.parse("2027-09-07T00:00:00Z"));
  const [, row] = w.rows();
  assert.equal(row[6], "sara@example.com");
  assert.equal(row[8], "4230999");
  assert.equal(row[9], "01012345678");
  assert.ok(row[13].includes("4230998"));
  assert.equal(row[15].includes(r.key), false, "the key itself is never stored");
});

test("Submit: invalid answers return field errors and store nothing", () => {
  const w = boot();
  const r = w.submit(team({ leader_name: "Ahmed Mohamed Mahmoud Ahmed", phone: "123" }));
  assert.equal(r.error.code, "invalid");
  assert.equal(r.error.details.leader_name.error, "arabic_only");
  assert.equal(r.error.details.phone.error, "invalid_phone");
  assert.equal(w.rows().length, 1);
});

test("Submit: closed, draft, and not-yet-open forms refuse submissions", () => {
  const w = boot();
  w.admin({
    action: "admin.forms.update",
    id: w.form.id,
    patch: { status: "closed" },
  });
  assert.equal(w.submit(team()).error.code, "form_closed");
  w.admin({
    action: "admin.forms.update",
    id: w.form.id,
    patch: { status: "open", opensAt: "2027-12-01T00:00:00Z" },
  });
  assert.equal(w.submit(team()).error.code, "form_not_yet");
  w.admin({
    action: "admin.forms.update",
    id: w.form.id,
    patch: { status: "draft", opensAt: "" },
  });
  assert.equal(w.submit(team()).error.code, "form_draft");
});

test("Submit: the same leader code cannot register twice", () => {
  const w = boot();
  assert.equal(w.submit(team()).ok, true);
  const again = w.submit(team({ email: "x@y.com" }));
  assert.equal(again.error.code, "duplicate");
  assert.equal(w.rows().length, 2);
});

test("Submit: a student already in another team is refused", () => {
  const w = boot();
  w.submit(team());
  const other = team({
    leader_code: "4231000",
    members: [
      {
        name: "منى أشرف كمال فؤاد",
        phone: "01212345678",
        code: "4230998",
        level: "صفر / الأولى",
        curriculum: "2020",
        section: "4C-TH1",
      },
    ],
  });
  const r = w.submit(other);
  assert.equal(r.error.code, "duplicate_member");
  assert.deepEqual(r.error.details.codes, ["4230998"]);
});

test("Submit: form capacity is enforced", () => {
  const w = boot("team_registration", {
    rules: {
      uniqueBy: "leader_code",
      uniqueAcrossForm: false,
      driveCheck: "strict",
      maxSubmissions: 1,
    },
  });
  assert.equal(w.submit(team()).ok, true);
  assert.equal(w.submit(team({ leader_code: "4231111", members: [] })).error.code, "form_full");
});

test("Submit: Drive links must open and be shared with anyone", () => {
  const w = boot("task_submission");
  const base = (link) => team({ link, title: "Normalization" });
  const ok = `https://docs.google.com/presentation/d/${ID("a")}/edit`;
  assert.equal(w.submit(base(ok)).ok, true);

  const hidden = `https://drive.google.com/file/d/${ID("b")}/view`;
  w.drive.setAccess(ID("b"), "PRIVATE");
  const r1 = w.submit(team({ leader_code: "4231001", members: [], link: hidden, title: "Task B" }));
  assert.equal(r1.error.details.link.error, "link_not_public");

  const gone = `https://drive.google.com/file/d/${ID("c")}/view`;
  w.drive.missing.add(ID("c"));
  const r2 = w.submit(team({ leader_code: "4231002", members: [], link: gone, title: "Task C" }));
  assert.equal(r2.error.details.link.error, "link_unreachable");

  const folder = `https://drive.google.com/drive/folders/${ID("d")}`;
  const r3 = w.submit(team({ leader_code: "4231003", members: [], link: folder, title: "Task D" }));
  assert.equal(r3.error.details.link.error, "link_kind");
});

test("Submit: confirmation email carries the reference and key", () => {
  const w = boot();
  const r = w.submit(team());
  assert.equal(w.mail.length, 1);
  assert.equal(w.mail[0].to, "sara@example.com");
  assert.ok(w.mail[0].body.includes(r.key));
  assert.ok(w.mail[0].body.includes(r.ref));
});

test("WhatsApp form: unique by code and review steps start pending", () => {
  const w = boot("whatsapp_registration");
  const d = (o = {}) => ({
    email: "a@b.com",
    name: "أحمد محمد محمود أحمد",
    phone: "01012345678",
    code: "4230999",
    level: "صفر / الأولى",
    major: "حاسبات",
    group: "A",
    section: "21",
    schedule: `https://drive.google.com/file/d/${ID("e")}/view`,
    ...o,
  });
  const r = w.submit(d());
  assert.equal(r.ok, true);
  assert.match(r.ref, /^WA-/);
  assert.equal(w.submit(d({ phone: "01112223334" })).error.code, "duplicate");
  const list = w.admin({
    action: "admin.submissions",
    slug: w.form.slug,
  }).submissions;
  assert.deepEqual(list[0].review, { schedule: "pending", group: "pending" });
});

test("Admin: list, change status and review, reset key, delete", () => {
  const w = boot("whatsapp_registration");
  const sub = w.submit({
    email: "a@b.com",
    name: "أحمد محمد محمود أحمد",
    phone: "01012345678",
    code: "4230999",
    level: "صفر / الأولى",
    major: "حاسبات",
    group: "B",
    section: "3",
    schedule: `https://drive.google.com/file/d/${ID("f")}/view`,
  });
  const list = w.admin({
    action: "admin.submissions",
    slug: w.form.slug,
  }).submissions;
  assert.equal(list.length, 1);
  assert.equal(list[0].keyHash, undefined);
  assert.equal(
    w.admin({
      action: "admin.submission.update",
      slug: w.form.slug,
      submissionId: list[0].id,
      patch: { status: "bogus" },
    }).error.code,
    "bad_status",
  );
  w.admin({
    action: "admin.submission.update",
    slug: w.form.slug,
    submissionId: list[0].id,
    patch: { status: "in_review", review: { schedule: "approved" } },
  });
  const after = w.admin({ action: "admin.submissions", slug: w.form.slug }).submissions[0];
  assert.equal(after.status, "in_review");
  assert.deepEqual(after.review, { schedule: "approved", group: "pending" });

  const reset = w.admin({
    action: "admin.submission.resetKey",
    slug: w.form.slug,
    submissionId: list[0].id,
  });
  assert.equal(w.api({ action: "lookup", slug: w.form.slug, key: sub.key }).error.code, "bad_key");
  assert.equal(w.api({ action: "lookup", slug: w.form.slug, key: reset.key }).ok, true);

  w.admin({
    action: "admin.submission.delete",
    slug: w.form.slug,
    submissionId: list[0].id,
  });
  assert.equal(w.admin({ action: "admin.submissions", slug: w.form.slug }).submissions.length, 0);
  const withDeleted = w.admin({
    action: "admin.submissions",
    slug: w.form.slug,
    includeDeleted: true,
  }).submissions;
  assert.equal(withDeleted.length, 1);
  assert.equal(withDeleted[0].data.group, "B");
  assert.equal(withDeleted[0].data.email, "a@b.com");
  assert.deepEqual(withDeleted[0].review, { schedule: "approved", group: "pending" });
});

test(
  "Folder name: a team project folder must be named " +
    "Team_Leader_Name_Project_Name_Subject_Name",
  () => {
    const w = createWorld();
    w.call("setup");
    w.call("setAdminPin", "4321");
    const admin = (b) => w.api({ ...b, admin: { pin: "4321" } });
    const f = admin({
      action: "admin.forms.create",
      type: "team_registration",
      title: "DB Projects",
      term: "Fall 2027",
      subject: "CMPn323",
    }).form;
    admin({
      action: "admin.forms.update",
      id: f.id,
      patch: { status: "open" },
    });
    assert.deepEqual(
      w.api({ action: "getForm", slug: f.slug }).form.rules.folderName,
      { enabled: true, subject: "" },
      "on by default for team forms, with no subject name yet",
    );
    admin({
      action: "admin.forms.update",
      id: f.id,
      patch: {
        rules: {
          folderName: { enabled: true, subject: "Software_Engineering" },
        },
      },
    });
    const data = (code, link) => ({
      email: "a@b.com",
      leader_name: "أحمد محمد محمود أحمد",
      leader_code: code,
      phone: "01012345678",
      major: "حاسبات",
      level: "صفر / الأولى",
      section: "4C-TH1",
      curriculum: "2020",
      team_size: "1",
      members: [],
      title: "Library System",
      link,
    });
    const id = ID("f");
    const link = `https://drive.google.com/drive/folders/${id}`;
    w.drive.setFolderName(id, "Library System");
    const bad = w.api({
      action: "submit",
      slug: f.slug,
      data: data("4230001", link),
    });
    assert.equal(bad.error.details.link.error, "folder_name_spaces");
    assert.equal(
      bad.error.details.link.params.example,
      "Ahmed_Mohamed_Library_System_Software_Engineering",
    );
    w.drive.setFolderName(id, "Ahmed_Library_System_Database");
    assert.equal(
      w.api({ action: "submit", slug: f.slug, data: data("4230001", link) }).error.details.link
        .error,
      "folder_name_subject",
    );
    w.drive.setFolderName(id, "Ahmed_Mohamed_Library_System_Software_Engineering");
    assert.equal(w.api({ action: "submit", slug: f.slug, data: data("4230001", link) }).ok, true);
    admin({
      action: "admin.forms.update",
      id: f.id,
      patch: { rules: { folderName: { enabled: false } } },
    });
    w.drive.setFolderName(id, "anything goes");
    assert.equal(
      w.api({ action: "submit", slug: f.slug, data: data("4230002", link) }).ok,
      true,
      "the rule can be switched off",
    );
  },
);

test("Email: a form without edit keys still confirms, with no key in the message", () => {
  const w = boot("team_registration", {
    editKey: { enabled: false, days: 7, allowEdit: false, allowDelete: false },
  });
  const r = w.submit(team());
  assert.equal(r.key, "");
  assert.equal(r.emailed, true);
  assert.equal(w.mail.length, 1);
  assert.match(w.mail[0].body, /Reference: TR-/);
  assert.doesNotMatch(w.mail[0].body, /Edit key|The key works until|المفتاح/);
});

test("Email: with confirmations off nothing is sent and the answer says so", () => {
  const w = boot("team_registration", {
    notifications: { confirmEmail: false, alertEmail: "" },
  });
  const r = w.submit(team());
  assert.equal(r.ok, true);
  assert.equal(r.emailed, false);
  assert.equal(w.mail.length, 0);
  const w2 = boot();
  assert.equal(w2.submit(team()).emailed, true);
});

test("Admin: admin.submissions includes the form alongside submissions and transfers", () => {
  const w = boot();
  w.submit(team());
  const reply = w.admin({ action: "admin.submissions", slug: w.form.slug });
  assert.equal(reply.ok, true);
  assert.equal(reply.form.id, w.form.id);
  assert.equal(reply.form.slug, w.form.slug);
  assert.equal(reply.form.title, "Database Team Project");
  assert.equal(reply.submissions.length, 1);
  assert.deepEqual(reply.transfers, []);
});

test("Submit: clearing uniqueBy lets the same leader submit multiple tasks", () => {
  const w = boot("task_submission", {
    rules: {
      uniqueBy: "",
      uniqueAcrossForm: true,
      transfers: true,
    },
  });
  const linkA = `https://docs.google.com/presentation/d/${ID("a")}/edit`;
  const linkB = `https://docs.google.com/presentation/d/${ID("b")}/edit`;
  const linkC = `https://docs.google.com/presentation/d/${ID("c")}/edit`;
  const first = w.submit(team({ title: "Task 1", link: linkA }));
  const second = w.submit(team({ title: "Task 2", link: linkB }));
  const sharedMember = w.submit(team({ leader_code: "4231001", title: "Task 3", link: linkC }));
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.equal(
    sharedMember.ok,
    true,
    "uniqueAcrossForm and transfers stay off while uniqueBy is empty",
  );
  assert.notEqual(first.ref, second.ref);
  assert.notEqual(first.key, second.key);
  assert.equal(w.admin({ action: "admin.submissions", slug: w.form.slug }).submissions.length, 3);
});

test(
  "Submit: uniqueLink refuses the same Drive file across URL formats, allows " +
    "own edits and blank optional links, and frees cancelled links",
  () => {
    const w = boot("task_submission", {
      rules: { uniqueBy: "", uniqueLink: true },
    });
    const fileA = ID("a");
    const fileB = ID("b");
    const first = w.submit(
      team({
        title: "Task 1",
        link: `https://docs.google.com/presentation/d/${fileA}/edit?usp=sharing`,
      }),
    );
    assert.equal(first.ok, true);

    // Same Drive file via /file/d/ and /open?id= must collide with the first submission.
    const dupSlides = w.submit(
      team({
        leader_code: "4231001",
        members: [],
        title: "Task 1 Copy",
        link: `https://drive.google.com/file/d/${fileA}/view?usp=drive_link`,
      }),
    );
    assert.equal(dupSlides.error.code, "duplicate_link");
    assert.equal(dupSlides.error.details.field, "link");

    const dupOpen = w.submit(
      team({
        leader_code: "4231002",
        members: [],
        title: "Task 1 Open",
        link: `https://drive.google.com/open?id=${fileA}`,
      }),
    );
    assert.equal(dupOpen.error.code, "duplicate_link");

    // Different Drive file and different-case Drive ID succeed for the same leader.
    const second = w.submit(
      team({
        title: "Task 2",
        link: `https://docs.google.com/presentation/d/${fileB}/edit`,
      }),
    );
    assert.equal(second.ok, true);

    const upperCaseId = w.submit(
      team({
        title: "Task 2 Upper",
        link: `https://docs.google.com/presentation/d/${ID("A")}/edit`,
      }),
    );
    assert.equal(upperCaseId.ok, true, "Google Drive IDs are case-sensitive");

    // Editing the first submission keeps its own link, but refuses the second's link.
    const editOwn = w.api({
      action: "update",
      slug: w.form.slug,
      key: first.key,
      data: team({
        title: "Task 1 Revised",
        link: `https://docs.google.com/presentation/d/${fileA}/view`,
      }),
    });
    assert.equal(editOwn.ok, true);

    const editClash = w.api({
      action: "update",
      slug: w.form.slug,
      key: first.key,
      data: team({
        title: "Task 1 Clashing",
        link: `https://docs.google.com/presentation/d/${fileB}/edit`,
      }),
    });
    assert.equal(editClash.error.code, "duplicate_link");

    const rows = w.admin({ action: "admin.submissions", slug: w.form.slug }).submissions;
    const adminClash = w.admin({
      action: "admin.submission.update",
      slug: w.form.slug,
      submissionId: rows[0].id,
      patch: {
        data: team({
          title: "Task 1 Admin Clash",
          link: `https://drive.google.com/file/d/${fileB}/view`,
        }),
      },
    });
    assert.equal(adminClash.error.code, "duplicate_link");

    // Cancelling releases the Drive link so it can be submitted again.
    assert.equal(w.api({ action: "remove", slug: w.form.slug, key: first.key }).ok, true);
    const reused = w.submit(
      team({
        title: "Task 1 Again",
        link: `https://docs.google.com/presentation/d/${fileA}/edit`,
      }),
    );
    assert.equal(reused.ok, true);

    // Optional Drive links left empty never collide with each other.
    const teams = boot("team_registration", {
      rules: { uniqueBy: "", uniqueLink: true },
    });
    assert.equal(teams.submit(team({ title: "Project 1", members: [] })).ok, true);
    assert.equal(teams.submit(team({ title: "Project 2", members: [] })).ok, true);
  },
);

test("Forms: a key-booking reservation keeps uniqueBy on the code field", () => {
  const w = boot("team_registration");
  const res = w.admin({
    action: "admin.forms.create",
    type: "reservation",
    title: "Booking 1",
    term: "Fall 2027",
  }).form;
  w.admin({
    action: "admin.forms.update",
    id: res.id,
    patch: { rules: { uniqueBy: "" } },
  });
  assert.equal(w.admin({ action: "admin.forms.get", id: res.id }).form.rules.uniqueBy, "");

  const enabled = w.admin({
    action: "admin.forms.update",
    id: res.id,
    patch: { keyBooking: { enabled: true, source: w.form.id } },
  }).form;
  assert.equal(enabled.rules.uniqueBy, "leader_code");

  const kept = w.admin({
    action: "admin.forms.update",
    id: res.id,
    patch: { rules: { uniqueBy: "" } },
  }).form;
  assert.equal(kept.rules.uniqueBy, "leader_code");

  const nonCode = w.admin({
    action: "admin.forms.update",
    id: res.id,
    patch: { rules: { uniqueBy: "title" } },
  }).form;
  assert.equal(nonCode.rules.uniqueBy, "leader_code");
});

test("SubmissionsService.cancelResponse rejects blank keyHash even on keyless rows", () => {
  const w = boot("team_registration", {
    editKey: { enabled: false, days: 7, allowEdit: false, allowDelete: false },
  });
  const created = w.submit(team());
  assert.equal(created.ok, true);
  const fullForm = w.admin({ action: "admin.forms.get", id: w.form.id }).form;
  const sub = w.admin({ action: "admin.submissions", slug: w.form.slug }).submissions[0];
  assert.equal(
    w.ctx.SubmissionsService.cancelResponse(fullForm, sub.id, ""),
    null,
    "blank keyHash must never authorize cancellation",
  );
  assert.equal(
    w.admin({ action: "admin.submissions", slug: w.form.slug }).submissions.length,
    1,
    "submission remains live after rejected blank-keyHash call",
  );
});
