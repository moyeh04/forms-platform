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

test("Submit: stores clean rows, validates errors, and respects form lifecycle states", () => {
  const w = boot();
  const bad = w.submit(team({ leader_name: "Ahmed Mohamed Mahmoud Ahmed", phone: "123" }));
  assert.equal(bad.error.code, "invalid");
  assert.equal(bad.error.details.leader_name.error, "arabic_only");
  assert.equal(bad.error.details.phone.error, "invalid_phone");
  assert.equal(w.rows().length, 1);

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

  w.admin({ action: "admin.forms.update", id: w.form.id, patch: { status: "closed" } });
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

test("Submit: enforces leader uniqueness, cross-team membership, and form capacity", () => {
  const w = boot();
  assert.equal(w.submit(team()).ok, true);
  assert.equal(w.submit(team({ email: "x@y.com" })).error.code, "duplicate");
  assert.equal(w.rows().length, 2);

  const shared = team({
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
  const dupMember = w.submit(shared);
  assert.equal(dupMember.error.code, "duplicate_member");
  assert.deepEqual(dupMember.error.details.codes, ["4230998"]);

  const capped = boot("team_registration", {
    rules: {
      uniqueBy: "leader_code",
      uniqueAcrossForm: false,
      driveCheck: "strict",
      maxSubmissions: 1,
    },
  });
  assert.equal(capped.submit(team()).ok, true);
  assert.equal(
    capped.submit(team({ leader_code: "4231111", members: [] })).error.code,
    "form_full",
  );
});

test("Submit: validates Drive sharing/kind and team project folder naming", () => {
  const w = boot("task_submission");
  const ok = `https://docs.google.com/presentation/d/${ID("a")}/edit`;
  assert.equal(w.submit(team({ link: ok, title: "Normalization" })).ok, true);

  const hidden = `https://drive.google.com/file/d/${ID("b")}/view`;
  w.drive.setAccess(ID("b"), "PRIVATE");
  assert.equal(
    w.submit(team({ leader_code: "4231001", members: [], link: hidden, title: "Task B" })).error
      .details.link.error,
    "link_not_public",
  );

  const gone = `https://drive.google.com/file/d/${ID("c")}/view`;
  w.drive.missing.add(ID("c"));
  assert.equal(
    w.submit(team({ leader_code: "4231002", members: [], link: gone, title: "Task C" })).error
      .details.link.error,
    "link_unreachable",
  );

  const folder = `https://drive.google.com/drive/folders/${ID("d")}`;
  assert.equal(
    w.submit(team({ leader_code: "4231003", members: [], link: folder, title: "Task D" })).error
      .details.link.error,
    "link_kind",
  );

  // Team project folder naming rule
  const wf = boot("team_registration");
  assert.deepEqual(
    wf.api({ action: "getForm", slug: wf.form.slug }).form.rules.folderName,
    { enabled: true, subject: "" },
    "on by default for team forms, with no subject name yet",
  );
  wf.admin({
    action: "admin.forms.update",
    id: wf.form.id,
    patch: { rules: { folderName: { enabled: true, subject: "Software_Engineering" } } },
  });
  const id = ID("f");
  const link = `https://drive.google.com/drive/folders/${id}`;
  wf.drive.setFolderName(id, "Library System");
  const bad = wf.submit(team({ leader_code: "4230001", members: [], link }));
  assert.equal(bad.error.details.link.error, "folder_name_spaces");
  assert.equal(
    bad.error.details.link.params.example,
    "Ahmed_Mohamed_Library_System_Software_Engineering",
  );
  wf.drive.setFolderName(id, "Ahmed_Library_System_Database");
  assert.equal(
    wf.submit(team({ leader_code: "4230001", members: [], link })).error.details.link.error,
    "folder_name_subject",
  );
  wf.drive.setFolderName(id, "Ahmed_Mohamed_Library_System_Software_Engineering");
  assert.equal(wf.submit(team({ leader_code: "4230001", members: [], link })).ok, true);

  wf.admin({
    action: "admin.forms.update",
    id: wf.form.id,
    patch: { rules: { folderName: { enabled: false } } },
  });
  wf.drive.setFolderName(id, "anything goes");
  assert.equal(wf.submit(team({ leader_code: "4230002", members: [], link })).ok, true);
});

test(
  "Email: sends confirmation with key, omits key on keyless forms, and " +
    "respects confirmEmail off",
  () => {
    const w = boot();
    const r = w.submit(team());
    assert.equal(r.emailed, true);
    assert.equal(w.mail.length, 1);
    assert.equal(w.mail[0].to, "sara@example.com");
    assert.ok(w.mail[0].body.includes(r.key));
    assert.ok(w.mail[0].body.includes(r.ref));

    const keyless = boot("team_registration", {
      editKey: { enabled: false, days: 7, allowEdit: false, allowDelete: false },
    });
    const kr = keyless.submit(team());
    assert.equal(kr.key, "");
    assert.equal(kr.emailed, true);
    assert.match(keyless.mail[0].body, /Reference: TR-/);
    assert.doesNotMatch(keyless.mail[0].body, /Edit key|The key works until|المفتاح/);

    const silent = boot("team_registration", {
      notifications: { confirmEmail: false, alertEmail: "" },
    });
    const sr = silent.submit(team());
    assert.equal(sr.ok, true);
    assert.equal(sr.emailed, false);
    assert.equal(silent.mail.length, 0);
  },
);

test(
  "Admin & WhatsApp: unique code, pending review, inline form metadata, " +
    "status/review updates, key reset, and delete",
  () => {
    const w = boot("whatsapp_registration");
    const d = (o = {}) => ({
      email: "a@b.com",
      name: "أحمد محمد محمود أحمد",
      phone: "01012345678",
      code: "4230999",
      level: "صفر / الأولى",
      major: "حاسبات",
      group: "B",
      section: "3",
      schedule: `https://drive.google.com/file/d/${ID("f")}/view`,
      ...o,
    });
    const sub = w.submit(d());
    assert.equal(sub.ok, true);
    assert.match(sub.ref, /^WA-/);
    assert.equal(w.submit(d({ phone: "01112223334" })).error.code, "duplicate");

    const reply = w.admin({ action: "admin.submissions", slug: w.form.slug });
    assert.equal(reply.ok, true);
    assert.equal(reply.form.id, w.form.id);
    assert.equal(reply.form.slug, w.form.slug);
    assert.equal(reply.form.title, "Database Team Project");
    assert.deepEqual(reply.transfers, []);
    const list = reply.submissions;
    assert.equal(list.length, 1);
    assert.equal(list[0].keyHash, undefined);
    assert.deepEqual(list[0].review, { schedule: "pending", group: "pending" });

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
    assert.equal(
      w.api({ action: "lookup", slug: w.form.slug, key: sub.key }).error.code,
      "bad_key",
    );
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
  },
);

test(
  "Submit: clearing uniqueBy allows multiple tasks while key-booking keeps " +
    "uniqueBy on leader_code",
  () => {
    const w = boot("task_submission", {
      rules: { uniqueBy: "", uniqueAcrossForm: true, transfers: true },
    });
    const first = w.submit(
      team({ title: "Task 1", link: `https://docs.google.com/presentation/d/${ID("a")}/edit` }),
    );
    const second = w.submit(
      team({ title: "Task 2", link: `https://docs.google.com/presentation/d/${ID("b")}/edit` }),
    );
    const sharedMember = w.submit(
      team({
        leader_code: "4231001",
        title: "Task 3",
        link: `https://docs.google.com/presentation/d/${ID("c")}/edit`,
      }),
    );
    assert.deepEqual([first.ok, second.ok, sharedMember.ok], [true, true, true]);
    assert.notEqual(first.ref, second.ref);
    assert.notEqual(first.key, second.key);
    assert.equal(w.admin({ action: "admin.submissions", slug: w.form.slug }).submissions.length, 3);

    const src = boot("team_registration");
    const res = src.admin({
      action: "admin.forms.create",
      type: "reservation",
      title: "Booking 1",
      term: "Fall 2027",
    }).form;
    src.admin({ action: "admin.forms.update", id: res.id, patch: { rules: { uniqueBy: "" } } });
    assert.equal(src.admin({ action: "admin.forms.get", id: res.id }).form.rules.uniqueBy, "");
    assert.equal(
      src.admin({
        action: "admin.forms.update",
        id: res.id,
        patch: { keyBooking: { enabled: true, source: src.form.id } },
      }).form.rules.uniqueBy,
      "leader_code",
    );
    assert.equal(
      src.admin({ action: "admin.forms.update", id: res.id, patch: { rules: { uniqueBy: "" } } })
        .form.rules.uniqueBy,
      "leader_code",
    );
    assert.equal(
      src.admin({
        action: "admin.forms.update",
        id: res.id,
        patch: { rules: { uniqueBy: "title" } },
      }).form.rules.uniqueBy,
      "leader_code",
    );
  },
);

test(
  "Deadline: a task cannot be changed or cancelled after closesAt until " +
    "reopened, while team forms stay editable",
  () => {
    const w = boot("task_submission", { closesAt: "2027-09-02T10:00:00Z" });
    const data = team({
      leader_code: "4230001",
      members: [],
      title: "Normalization",
      link: `https://drive.google.com/file/d/${ID("a")}/view`,
    });
    const r = w.submit(data);
    w.setNow("2027-09-03T10:00:00Z");
    const seen = w.api({ action: "lookup", slug: w.form.slug, key: r.key });
    assert.equal(seen.ok, true, "the key still opens the task");
    assert.deepEqual([seen.locked, seen.canEdit, seen.canDelete], [true, false, false]);
    assert.equal(
      w.api({ action: "update", slug: w.form.slug, key: r.key, data: { ...data, title: "Late" } })
        .error.code,
      "deadline_passed",
    );
    assert.equal(
      w.api({ action: "remove", slug: w.form.slug, key: r.key }).error.code,
      "deadline_passed",
    );
    w.admin({
      action: "admin.forms.update",
      id: w.form.id,
      patch: { closesAt: "2027-09-10T10:00:00Z" },
    });
    assert.equal(
      w.api({
        action: "update",
        slug: w.form.slug,
        key: r.key,
        data: { ...data, title: "Fixed in time" },
      }).ok,
      true,
      "opening it again lifts the lock",
    );

    const tf = boot("team_registration", { closesAt: "2027-09-04T10:00:00Z" });
    const t = tf.submit(team({ leader_code: "4230009", members: [], title: "Library" }));
    tf.setNow("2027-09-05T10:00:00Z");
    assert.equal(
      tf.api({ action: "lookup", slug: tf.form.slug, key: t.key }).locked,
      false,
      "only task forms lock at the deadline",
    );
  },
);

test("Submit: a form closed while the submission waits for the lock is refused", () => {
  const w = boot();
  w.beforeLock = () =>
    w.admin({ action: "admin.forms.update", id: w.form.id, patch: { status: "closed" } });
  assert.equal(w.submit(team()).error?.code, "form_closed");
  assert.equal(w.rows().length, 1, "only the header row");
});

test("Deadline: a task whose deadline passes while a change waits for the lock is refused", () => {
  const w = boot("task_submission", { closesAt: "2027-09-02T10:00:00Z" });
  const data = team({
    leader_code: "4230001",
    members: [],
    title: "Normalization",
    link: `https://drive.google.com/file/d/${ID("a")}/view`,
  });
  const r = w.submit(data);
  // The key is checked under a lock first; the deadline passes before the next one.
  const lateAtSecondLock = () => {
    w.beforeLock = () => (w.beforeLock = () => w.setNow("2027-09-03T10:00:00Z"));
  };
  lateAtSecondLock();
  const edit = w.api({
    action: "update",
    slug: w.form.slug,
    key: r.key,
    data: { ...data, title: "Late" },
  });
  assert.equal(edit.error?.code, "deadline_passed", "an edit");
  w.setNow("2027-09-01T10:00:00Z");
  lateAtSecondLock();
  const cancel = w.api({ action: "remove", slug: w.form.slug, key: r.key });
  assert.equal(cancel.error?.code, "deadline_passed", "a cancel");
  w.setNow("2027-09-01T10:00:00Z");
  const close = () =>
    w.admin({ action: "admin.forms.update", id: w.form.id, patch: { status: "closed" } });
  w.beforeLock = () => (w.beforeLock = close);
  const closed = w.api({ action: "remove", slug: w.form.slug, key: r.key });
  assert.equal(closed.error?.code, "deadline_passed", "a cancel of a task closed meanwhile");
  const saved = w.admin({ action: "admin.submissions", slug: w.form.slug }).submissions;
  assert.deepEqual([saved.length, saved[0].title], [1, "Normalization"]);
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

test("Bookings saved under the lock are checked against the stored limit, not an old copy", () => {
  const at = (time) => ({ day: "lab-day", time });
  const w = boot("reservation", {
    slots: {
      days: [
        {
          label: "Lab day",
          date: "2027-11-22",
          times: ["10:00 - 10:20", "11:00 - 11:20"],
          capacities: { "10:00 - 10:20": 5 },
        },
      ],
      capacity: 1,
    },
  });
  const booking = (code, slot) => ({
    email: "a@b.com",
    leader_name: "أحمد محمد محمود أحمد",
    leader_code: code,
    phone: "01012345678",
    major: "حاسبات",
    level: "صفر / الأولى",
    section: "4C-TH1",
    curriculum: "2020",
    title: "Library System",
    slot,
  });
  assert.equal(w.submit(booking("4230001", at("10:00 - 10:20"))).ok, true);
  const moving = w.submit(booking("4230002", at("11:00 - 11:20")));
  const { FormsService, FormsPublic, SubmissionsService, AdminSubmissionsService, KeysService } =
    w.ctx;
  const old = FormsService.requireForm(w.form.id);
  const oldV = FormsPublic.validationForm(old);
  const slots = w.admin({ action: "admin.forms.get", id: w.form.id }).form.slots;
  slots.days[0].capacities = { "10:00 - 10:20": 1 };
  assert.equal(w.admin({ action: "admin.forms.update", id: w.form.id, patch: { slots } }).ok, true);

  const code = (fn) => {
    try {
      fn();
      return "saved";
    } catch (e) {
      return e.code;
    }
  };
  const fresh = SubmissionsService.checkedAnswers(oldV, booking("4230003", at("10:00 - 10:20")));
  assert.equal(
    code(() => SubmissionsService.addSubmission(old, oldV, fresh, { source: null })),
    "slot_taken",
    "a new booking",
  );
  const found = KeysService.findByKey(old, moving.key);
  assert.equal(
    code(() =>
      SubmissionsService.editSubmission(old, old, found.id, {
        data: { ...found.data, slot: at("10:00 - 10:20") },
        keyHash: found.keyHash,
      }),
    ),
    "slot_taken",
    "a student's move",
  );
  assert.equal(
    code(() =>
      AdminSubmissionsService.patchSubmission(old, oldV, found.id, {
        data: { slot: at("10:00 - 10:20") },
      }),
    ),
    "slot_taken",
    "an admin's move",
  );
});
