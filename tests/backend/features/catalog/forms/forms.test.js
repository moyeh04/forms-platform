const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld } = require("../../../../harness/appsscript-mock.js");

function boot() {
  const w = createWorld();
  w.call("setup");
  w.call("setAdminPin", "4321");
  w.admin = (body) => w.api({ ...body, admin: { pin: "4321" } });
  return w;
}

test("Forms: creates every template with its own sheet and validates type and title", () => {
  const w = boot();
  const types = ["team_registration", "task_submission", "reservation", "whatsapp_registration"];
  const sheets = new Set();
  for (const type of types) {
    const r = w.admin({
      action: "admin.forms.create",
      type,
      title: "Database Team Project",
      term: "Fall 2027",
    });
    assert.equal(r.ok, true, type);
    assert.equal(r.form.status, "draft");
    assert.ok(r.form.fields.length >= 6);
    sheets.add(r.form.sheetId);
    assert.deepEqual(w.sheet(r.form.sheetId, "Responses").getRange(1, 1, 1, 3).getValues()[0], [
      "id",
      "ref",
      "created",
    ]);
  }
  assert.equal(sheets.size, 4);
  const slugs = w.admin({ action: "admin.forms.list" }).forms.map((f) => f.slug);
  assert.equal(new Set(slugs).size, 4);
  assert.equal(slugs[0], "database-team-project-fall-2027");
  assert.equal(
    w.admin({ action: "admin.forms.create", type: "nope", title: "x" }).error.code,
    "unknown_type",
  );
  assert.equal(
    w.admin({ action: "admin.forms.create", type: "reservation", title: "  " }).error.code,
    "title_required",
  );
});

test(
  "Public form: draft hides fields, open hides internals/resolves lists, and " + "dates gate state",
  () => {
    const w = boot();
    const f = w.admin({
      action: "admin.forms.create",
      type: "team_registration",
      title: "Team",
      term: "Fall 2027",
    }).form;
    const draft = w.api({ action: "getForm", slug: f.slug });
    assert.deepEqual([draft.state, draft.form.fields], ["draft", undefined]);

    w.admin({
      action: "admin.forms.update",
      id: f.id,
      patch: { status: "open", opensAt: "2027-09-10T00:00:00Z", closesAt: "2027-09-20T00:00:00Z" },
    });
    assert.equal(w.api({ action: "getForm", slug: f.slug }).state, "not_yet");
    w.setNow("2027-09-15T00:00:00Z");
    const open = w.api({ action: "getForm", slug: f.slug });
    assert.equal(open.state, "open");
    assert.equal(open.form.fields.find((x) => x.id === "level").options.length, 5);
    assert.equal(
      open.form.fields.find((x) => x.id === "members").fields.find((x) => x.id === "level").options
        .length,
      5,
    );
    assert.equal(JSON.stringify(open).includes(f.sheetId), false);
    assert.deepEqual([open.form.sheetId, open.form.notifications], [undefined, undefined]);

    w.setNow("2027-09-21T00:00:00Z");
    assert.equal(w.api({ action: "getForm", slug: f.slug }).state, "closed");
  },
);

test(
  "Forms: validates updates/slugs and duplicates standard and legacy WhatsApp " + "forms cleanly",
  () => {
    const w = boot();
    const a = w.admin({
      action: "admin.forms.create",
      type: "task_submission",
      title: "A",
      term: "R1",
    }).form;
    const b = w.admin({
      action: "admin.forms.create",
      type: "reservation",
      title: "B",
      term: "",
    }).form;
    assert.equal(
      w.admin({ action: "admin.forms.update", id: a.id, patch: { status: "weird" } }).error.code,
      "bad_status",
    );
    assert.equal(
      w.admin({ action: "admin.forms.update", id: b.id, patch: { slug: a.slug } }).error.code,
      "slug_taken",
    );
    assert.equal(
      w.admin({ action: "admin.forms.update", id: b.id, patch: { slug: "Seminar Booking" } }).form
        .slug,
      "seminar-booking",
    );

    w.admin({
      action: "admin.forms.update",
      id: a.id,
      patch: {
        status: "open",
        editKey: { enabled: true, days: 3, allowEdit: true, allowDelete: false },
      },
    });
    const copy = w.admin({ action: "admin.forms.duplicate", id: a.id, term: "R2" }).form;
    assert.deepEqual([copy.status, copy.term, copy.editKey.days], ["draft", "R2", 3]);
    assert.notEqual(copy.sheetId, a.sheetId);
    assert.notEqual(copy.slug, a.slug);

    const wa = w.admin({
      action: "admin.forms.create",
      type: "whatsapp_registration",
      title: "Groups",
      term: "Spring 2027",
      subject: "CMPn123",
    }).form;
    const sheet = w.registry.getSheetByName("Forms");
    const waRow = sheet.rows().findIndex((r) => r[0] === wa.id) + 1;
    const cfg = JSON.parse(sheet.rows()[waRow - 1][10]);
    delete cfg.batchYear;
    cfg.subject = "CMPn123";
    sheet.getRange(waRow, 11).setValue(JSON.stringify(cfg));
    sheet.getRange(waRow, 5).setValue("Spring 2027");
    const waCopy = w.admin({
      action: "admin.forms.duplicate",
      id: wa.id,
      title: "Groups 2028",
      batchYear: "2028/2029",
    }).form;
    assert.deepEqual([waCopy.batchYear, waCopy.term, waCopy.subject], ["2028/2029", "", undefined]);
    const persisted = JSON.parse(sheet.rows().find((r) => r[0] === waCopy.id)[10]);
    assert.deepEqual(
      [persisted.batchYear, persisted.term, persisted.subject],
      ["2028/2029", undefined, undefined],
    );
  },
);

test(
  "Forms: deleting requires confirmation and PIN, trashes sheet, and unlists " +
    "from private links",
  () => {
    const w = boot();
    const a = w.admin({
      action: "admin.forms.create",
      type: "team_registration",
      title: "Keep",
      term: "Fall 2027",
    }).form;
    const b = w.admin({
      action: "admin.forms.create",
      type: "reservation",
      title: "Drop",
      term: "Fall 2027",
    }).form;
    w.admin({
      action: "admin.clients.create",
      name: "Dr. X",
      forms: [a.slug, b.slug],
      hiddenColumns: [],
      canReview: false,
      withKey: false,
    });
    assert.equal(
      w.admin({ action: "admin.forms.delete", id: b.id }).error.code,
      "confirm_required",
    );
    assert.equal(w.api({ action: "admin.forms.delete", id: b.id, confirm: b.slug }).ok, false);
    const r = w.admin({ action: "admin.forms.delete", id: b.id, confirm: b.slug });
    assert.deepEqual(
      [r.deleted, r.sheetTrashed, w.drive.trashed.has(b.sheetId)],
      [true, true, true],
    );
    assert.deepEqual(
      w.admin({ action: "admin.forms.list" }).forms.map((f) => f.slug),
      [a.slug],
    );
    assert.equal(w.api({ action: "getForm", slug: b.slug }).error.code, "form_not_found");
    assert.deepEqual(w.admin({ action: "admin.clients.list" }).clients[0].forms, [a.id]);
  },
);

test("Forms: normalizes category across create, update, duplicate, list, get, and viewer", () => {
  const w = boot();
  const db = w.admin({
    action: "admin.forms.create",
    type: "team_registration",
    title: "DB Teams",
    term: "Fall 2027",
    category: "  Database   Systems  ",
  }).form;
  const general = w.admin({
    action: "admin.forms.create",
    type: "reservation",
    title: "General Office Hours",
    term: "Fall 2027",
  }).form;
  assert.equal(db.category, "Database Systems");
  assert.equal(general.category, "");

  const sheet = w.registry.getSheetByName("Forms");
  const cfgOf = (id) => JSON.parse(sheet.rows().find((r) => r[0] === id)[10]);
  assert.equal(cfgOf(db.id).category, "Database Systems");
  assert.equal("category" in cfgOf(general.id), false, "empty category omitted from config JSON");

  // Duplicate inherits parent category by default and allows overriding.
  const dupInherit = w.admin({
    action: "admin.forms.duplicate",
    id: db.id,
    term: "Spring 2028",
  }).form;
  assert.equal(dupInherit.category, "Database Systems");
  const dupOverride = w.admin({
    action: "admin.forms.duplicate",
    id: db.id,
    title: "HW Teams",
    category: "  Hardware ",
  }).form;
  assert.equal(dupOverride.category, "Hardware");

  // Update edits category, and clearing omits it from sheet config JSON.
  const updated = w.admin({
    action: "admin.forms.update",
    id: general.id,
    patch: { status: "open", category: "Software Eng" },
  }).form;
  assert.equal(updated.category, "Software Eng");
  const got = w.admin({ action: "admin.forms.get", id: db.id });
  assert.deepEqual(got.categories, ["Database Systems", "Hardware", "Software Eng"]);

  // Viewer endpoints expose normalized category for open forms.
  w.admin({ action: "admin.forms.update", id: db.id, patch: { status: "open" } });
  const link = w.admin({
    action: "admin.clients.create",
    name: "Dr. Cat",
    forms: [db.slug, general.slug],
    withKey: false,
  });
  const me = w.api({ action: "viewer.me", token: link.token });
  assert.deepEqual(
    me.forms.map((f) => [f.slug, f.category]),
    [
      [db.slug, "Database Systems"],
      [general.slug, "Software Eng"],
    ],
  );
  const opened = w.api({ action: "viewer.open", token: link.token, slug: db.slug });
  assert.equal(opened.data.form.category, "Database Systems");

  const cleared = w.admin({
    action: "admin.forms.update",
    id: general.id,
    patch: { category: "   " },
  }).form;
  assert.equal(cleared.category, "");
  assert.equal("category" in cfgOf(general.id), false, "cleared category omitted from config");
});
