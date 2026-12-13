const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld } = require("../../../../harness/appsscript-mock.js");

const ID = (c) => c.repeat(33);

function boot() {
  const w = createWorld();
  w.call("setup");
  w.call("setAdminPin", "4321");
  w.admin = (b) => w.api({ ...b, admin: { pin: "4321" } });
  const form = w.admin({
    action: "admin.forms.create",
    type: "whatsapp_registration",
    title: "Group A and B",
    term: "Fall 2027",
  }).form;
  w.admin({ action: "admin.forms.update", id: form.id, patch: { status: "open" } });
  w.form = form;
  w.reg = (code, phone, group = "A") =>
    w.api({
      action: "submit",
      slug: form.slug,
      data: {
        email: "a@b.com",
        name: "أحمد محمد محمود أحمد",
        phone,
        code,
        level: "صفر / الأولى",
        major: "حاسبات",
        group,
        section: "21",
        schedule: `https://drive.google.com/file/d/${ID("t")}/view`,
      },
    });
  w.import = (text) => w.admin({ action: "admin.matching.import", slug: form.slug, text });
  w.list = () => w.admin({ action: "admin.matching.list", slug: form.slug });
  return w;
}

test(
  "Import: parses formats, skips duplicates, reports unparsed, and batches " + "appendManyPlain",
  () => {
    const w = boot();
    const r = w.import(
      "Sara Ali  +20 10 1234 5678\n01112345678\n\n٠١٢١٢٣٤٥٦٧٨\nno number here\n+201012345678",
    );
    assert.deepEqual([r.added, r.duplicates], [3, 1]);
    assert.deepEqual(JSON.parse(JSON.stringify(r.unparsed)), ["no number here"]);
    assert.deepEqual([w.import("01112345678").added, w.import("01112345678").duplicates], [0, 1]);
    const list = w.list().requests;
    assert.deepEqual([list[0].label, list[0].phone], ["Sara Ali", "01012345678"]);

    w.resetMetrics();
    const added = w.import("01012345671\n01012345672\n01012345673\n01012345674");
    assert.equal(added.added, 4);
    assert.equal(w.metrics.setValues, 1, "all imported rows appended in one setValues call");
  },
);

test("List: classifies requests as matched, duplicate, or none and lists notRequested", () => {
  const w = boot();
  w.reg("4230001", "+201012345678");
  w.reg("4230002", "01112345678");
  w.reg("4230003", "01112345678");
  w.reg("4230004", "01512345678");
  w.import("01012345678\n01112345678\n01212345678");
  const r = w.list();
  const by = Object.fromEntries(r.requests.map((x) => [x.phone, x]));
  assert.deepEqual([by["01012345678"].status, by["01012345678"].matches.length], ["matched", 1]);
  assert.deepEqual([by["01112345678"].status, by["01112345678"].matches.length], ["duplicate", 2]);
  assert.equal(by["01212345678"].status, "none");
  assert.equal(r.notRequested.length, 1);
  assert.equal(r.submissions.find((s) => s.id === r.notRequested[0]).code, "4230004");
});

test(
  "Review & decide: enforces sequential review steps, reject reset, and " + "matched decision sync",
  () => {
    const w = boot();
    w.reg("4230001", "01012345678");
    w.import("01012345678");
    const id = w.admin({ action: "admin.submissions", slug: w.form.slug }).submissions[0].id;
    const q = w.list().requests[0];
    const set = (review) =>
      w.admin({
        action: "admin.submission.update",
        slug: w.form.slug,
        submissionId: id,
        patch: { review },
      });
    const get = () => w.admin({ action: "admin.submissions", slug: w.form.slug }).submissions[0];

    assert.equal(set({ group: "approved" }).error.code, "review_order");
    assert.equal(
      w.admin({
        action: "admin.matching.decide",
        slug: w.form.slug,
        requestId: q.id,
        decision: "approved",
      }).error.code,
      "review_order",
    );
    assert.equal(set({ schedule: "approved" }).ok, true);
    assert.equal(get().status, "in_review");
    const ok = w.admin({
      action: "admin.matching.decide",
      slug: w.form.slug,
      requestId: q.id,
      decision: "approved",
      note: "Looks right",
    });
    assert.equal(ok.submissionId, id);
    const after = w.list();
    assert.deepEqual(
      [after.requests[0].decision, after.requests[0].note, after.submissions[0].status],
      ["approved", "Looks right", "approved"],
    );
    w.runTriggers();
    assert.equal(
      w.sheet(w.form.sheetId, "Registrations").rows()[1][7],
      "Timetable check: approved  |  Group match: approved",
    );

    set({ schedule: "rejected" });
    assert.deepEqual(JSON.parse(JSON.stringify(get().review)), {
      schedule: "rejected",
      group: "pending",
    });
    assert.equal(get().status, "rejected");
    assert.equal(set({ nonsense: "approved" }).error.code, "bad_step");
    assert.equal(set({ schedule: "maybe" }).error.code, "bad_status");
  },
);

test("Decide & remove: unmatched decisions, coalesced deleteRows, and wrong-type refusal", () => {
  const w = boot();
  w.import(
    "01012345670\n01012345671\n01012345672\n01012345673\n01012345674\n01012345675\n01012345676",
  );
  const reqs = w.list().requests;
  const r = w.admin({
    action: "admin.matching.decide",
    slug: w.form.slug,
    requestId: reqs[0].id,
    decision: "rejected",
  });
  assert.equal(r.submissionId, null);
  assert.equal(w.list().requests[0].decision, "rejected");
  assert.equal(
    w.admin({
      action: "admin.matching.decide",
      slug: w.form.slug,
      requestId: "missing",
      decision: "approved",
    }).error.code,
    "request_not_found",
  );

  w.resetMetrics();
  const removed = w.admin({
    action: "admin.matching.remove",
    slug: w.form.slug,
    requestIds: [reqs[1].id, reqs[3].id, reqs[2].id, reqs[5].id],
  });
  assert.equal(removed.removed, 4);
  assert.equal(w.metrics.deleteRow, 0);
  assert.equal(w.metrics.deleteRows, 2);
  assert.deepEqual(
    w.list().requests.map((x) => x.phone),
    ["01012345670", "01012345674", "01012345676"],
  );

  const team = w.admin({
    action: "admin.forms.create",
    type: "team_registration",
    title: "T",
    term: "",
  }).form;
  assert.equal(
    w.admin({ action: "admin.matching.list", slug: team.slug }).error.code,
    "no_matching",
  );
});
