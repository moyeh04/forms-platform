const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld } = require("../../../../harness/appsscript-mock.js");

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
  w.admin({ action: "admin.forms.update", id: form.id, patch: { status: "open", ...patch } });
  w.form = form;
  w.submit = (data, extra = {}) => w.api({ action: "submit", slug: form.slug, data, ...extra });
  w.rows = () => w.sheet(form.sheetId, "Responses").rows();
  return w;
}

const sized = (d) => ({ team_size: String((d.members || []).length + 1), ...d });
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

test("Key: lookup, brute-force throttle, concurrent lock counting, and expiry", () => {
  const w = boot();
  const r = w.submit(team());
  const hit = w.api({ action: "lookup", slug: w.form.slug, key: r.key });
  assert.deepEqual([hit.submission.data.leader_code, hit.canEdit], ["4230999", true]);

  const wrong = r.key === "00000" ? "11111" : "00000";
  for (let i = 0; i < 9; i++) {
    assert.equal(w.api({ action: "lookup", slug: w.form.slug, key: wrong }).error.code, "bad_key");
  }
  // Concurrent 10th wrong try fills throttle before this request acquires lock.
  w.beforeLock = () => w.api({ action: "lookup", slug: w.form.slug, key: wrong });
  assert.equal(
    w.api({ action: "lookup", slug: w.form.slug, key: r.key }).error?.code,
    "too_many_attempts",
  );
  w.setNow(w.nowMs + 61000);
  assert.equal(w.api({ action: "lookup", slug: w.form.slug, key: r.key }).ok, true);

  w.advanceDays(6);
  assert.equal(w.api({ action: "lookup", slug: w.form.slug, key: r.key }).ok, true);
  w.advanceDays(2);
  assert.equal(
    w.api({ action: "lookup", slug: w.form.slug, key: r.key }).error.code,
    "key_expired",
  );
});

test("Key: resetKey racing right before lock entry rejects lookup, update, and remove", () => {
  const w = boot();
  const r = w.submit(team());
  const id = w.admin({ action: "admin.submissions", slug: w.form.slug }).submissions[0].id;
  w.beforeLock = () =>
    w.admin({ action: "admin.submission.resetKey", slug: w.form.slug, submissionId: id });
  assert.equal(w.api({ action: "lookup", slug: w.form.slug, key: r.key }).error?.code, "bad_key");

  const r2 = w.admin({ action: "admin.submission.resetKey", slug: w.form.slug, submissionId: id });
  let lock = 0;
  w.beforeLock = () => {
    if (++lock === 1) {
      w.beforeLock = () =>
        w.admin({ action: "admin.submission.resetKey", slug: w.form.slug, submissionId: id });
    }
  };
  assert.equal(
    w.api({ action: "update", slug: w.form.slug, key: r2.key, data: team({ title: "Stale" }) })
      .error?.code,
    "bad_key",
  );
  assert.equal(
    w.admin({ action: "admin.submissions", slug: w.form.slug }).submissions[0].title,
    "Library System",
  );

  const r3 = w.admin({ action: "admin.submission.resetKey", slug: w.form.slug, submissionId: id });
  let rmLock = 0;
  w.beforeLock = () => {
    if (++rmLock === 1) {
      w.beforeLock = () =>
        w.admin({ action: "admin.submission.resetKey", slug: w.form.slug, submissionId: id });
    }
  };
  assert.equal(w.api({ action: "remove", slug: w.form.slug, key: r3.key }).error?.code, "bad_key");
  assert.equal(w.admin({ action: "admin.submissions", slug: w.form.slug }).submissions.length, 1);
});

test(
  "Key: edit updates in place, blocks stealing codes, and delete frees codes " +
    "for re-registering",
  () => {
    const w = boot();
    const r = w.submit(team());
    const b = w.submit(team({ leader_code: "4231234", members: [] }));
    assert.equal(
      w.api({
        action: "update",
        slug: w.form.slug,
        key: b.key,
        data: team({ leader_code: "4230999", members: [] }),
      }).error.code,
      "duplicate",
    );
    assert.equal(
      w.api({
        action: "update",
        slug: w.form.slug,
        key: r.key,
        data: team({ title: "Library v2", members: [] }),
      }).ok,
      true,
    );
    assert.equal(w.rows()[1][10], "Library v2");
    assert.equal(w.rows().length, 3);
    assert.equal(w.api({ action: "lookup", slug: w.form.slug, key: r.key }).ok, true);

    assert.equal(w.api({ action: "remove", slug: w.form.slug, key: r.key }).removed, true);
    assert.equal(w.api({ action: "lookup", slug: w.form.slug, key: r.key }).error.code, "bad_key");
    const again = w.submit(team());
    assert.equal(again.ok, true);
    assert.notEqual(again.ref, r.ref);
  },
);

test("Key: per-form switches gate editing/keys and issued keys stay unique", () => {
  const w = boot("team_registration", {
    editKey: { enabled: true, days: 7, allowEdit: false, allowDelete: true },
  });
  const r = w.submit(team());
  assert.equal(
    w.api({ action: "update", slug: w.form.slug, key: r.key, data: team() }).error.code,
    "edit_disabled",
  );
  assert.equal(w.api({ action: "remove", slug: w.form.slug, key: r.key }).ok, true);

  const seen = new Set();
  for (let i = 0; i < 12; i++) {
    const sub = w.submit(team({ leader_code: String(4240000 + i), members: [] }));
    assert.equal(seen.has(sub.key), false);
    seen.add(sub.key);
  }

  const off = boot("team_registration", {
    editKey: { enabled: false, days: 7, allowEdit: true, allowDelete: true },
  });
  assert.equal(off.submit(team()).key, "");
  assert.equal(
    off.api({ action: "lookup", slug: off.form.slug, key: "12345" }).error.code,
    "key_disabled",
  );
});

test(
  "Keys: sealed reveal hides plaintext in sheets, requires PIN, follows " +
    "reset, and flags pre-seal rows",
  () => {
    const w = boot();
    const r = w.submit(team());
    const subs = w.admin({ action: "admin.submissions", slug: w.form.slug }).submissions;
    assert.deepEqual([subs[0].keySeal, subs[0].keyKnown], [undefined, true]);
    assert.equal(
      w.admin({ action: "admin.submission.key", slug: w.form.slug, submissionId: subs[0].id }).key,
      r.key,
    );
    const sh = w.sheet(w.form.sheetId, "Responses");
    const raw = sh.getDataRange().getValues();
    assert.equal(JSON.stringify(raw).includes('"' + r.key + '"'), false);
    assert.ok(raw[0].includes("keySeal"));
    assert.equal(
      w.api({ action: "admin.submission.key", slug: w.form.slug, submissionId: subs[0].id }).error
        .code,
      "bad_pin",
    );
    const fresh = w.admin({
      action: "admin.submission.resetKey",
      slug: w.form.slug,
      submissionId: subs[0].id,
    });
    assert.equal(
      w.admin({ action: "admin.submission.key", slug: w.form.slug, submissionId: subs[0].id }).key,
      fresh.key,
    );

    sh.getRange(2, raw[0].indexOf("keySeal") + 1).setValue("");
    const legacy = w.admin({ action: "admin.submissions", slug: w.form.slug }).submissions[0];
    assert.equal(legacy.keyKnown, false);
    assert.equal(
      w.admin({ action: "admin.submission.key", slug: w.form.slug, submissionId: legacy.id }).error
        .code,
      "key_unknown",
    );
  },
);
