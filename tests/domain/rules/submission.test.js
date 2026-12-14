const test = require("node:test");
const assert = require("node:assert/strict");
const R = require("../../../domain/rules/index.js");
const { teamForm, base } = require("../../fixtures/team-form.js");

test(
  "Submission: cleans valid answers, reports field/member errors, and skips " + "disabled fields",
  () => {
    const ok = R.validateSubmission(teamForm, base());
    assert.equal(ok.ok, true);
    assert.equal(ok.data.email, "a@b.com");
    assert.equal(ok.data.phone, "01012345678");

    const bad = base();
    bad.leader_name = "Ahmed";
    bad.members = [{ name: "سارة", code: "1" }];
    const r = R.validateSubmission(teamForm, bad);
    assert.equal(r.ok, false);
    assert.equal(r.errors.leader_name.error, "arabic_only");
    assert.equal(r.errors.members.nested["0.name"].error, "arabic_parts");
    assert.equal(r.errors.members.nested["0.code"].error, "invalid_code");

    const form = {
      fields: [
        { id: "a", type: "text" },
        { id: "link", type: "drive_link", enabled: false },
        {
          id: "members",
          type: "members",
          max: 2,
          fields: [
            { id: "name", type: "text" },
            { id: "extra", type: "code", enabled: false },
          ],
        },
      ],
    };
    const skipped = R.validateSubmission(form, { a: "x", members: [{ name: "y" }] });
    assert.equal(skipped.ok, true);
    assert.equal("link" in skipped.data, false);
  },
);

test("Submission: blocks duplicate codes, excess members, and invalid slot choices", () => {
  const d = base();
  d.members = [{ name: "سارة خالد حسن علي", code: "4230999" }];
  assert.equal(
    R.validateSubmission(teamForm, d).errors.members.nested["0.code"].error,
    "duplicate_code",
  );
  d.members = [1, 2, 3].map((n) => ({ name: "سارة خالد حسن علي", code: "423099" + n }));
  assert.equal(R.validateSubmission(teamForm, d).errors.members.error, "too_many_members");

  const form = { slots: { days: [{ id: "w1", times: ["1:00 - 1:10"] }] } };
  const f = { id: "slot", type: "slot" };
  assert.equal(R.validateField(f, { day: "w1", time: "1:00 - 1:10" }, { form }).ok, true);
  assert.equal(
    R.validateField(f, { day: "w1", time: "9:00 - 9:10" }, { form }).error,
    "invalid_slot",
  );
  assert.equal(R.validateField(f, null, { form }).error, "required");
});

test("Submission: enforces Bylaw 2018 -T# section and 418-420 code without false positives", () => {
  const mkForm = (sections, withCurriculum = true) => ({
    fields: [
      { id: "leader_code", type: "code", role: "code", required: true, length: 7 },
      {
        id: "section",
        type: "select",
        required: true,
        options: sections.map((v) => ({ value: v, label: { en: v, ar: v } })),
      },
      ...(withCurriculum
        ? [
            {
              id: "curriculum",
              type: "select",
              required: true,
              options: ["2012", "2018", "2020"].map((v) => ({ value: v, label: { en: v, ar: v } })),
            },
          ]
        : []),
    ],
  });
  const form = mkForm(["4C-TH1", "4C-O1", "4C-T1", "4C-T2"]);

  for (const code of ["4180001", "4194321", "4209999"]) {
    const ok = R.validateSubmission(form, {
      leader_code: code,
      section: "4C-T1",
      curriculum: "2018",
    });
    assert.equal(ok.ok, true, code);
  }

  const badBoth = R.validateSubmission(form, {
    leader_code: "4230999",
    section: "4C-TH1",
    curriculum: "2018",
  });
  assert.equal(badBoth.ok, false);
  assert.equal(badBoth.errors.leader_code.error, "bylaw_2018_code");
  assert.equal(badBoth.errors.section.error, "bylaw_2018_section");

  for (const badCode of ["4170001", "4210001"]) {
    const res = R.validateSubmission(form, {
      leader_code: badCode,
      section: "4C-T2",
      curriculum: "2018",
    });
    assert.equal(res.errors.leader_code.error, "bylaw_2018_code", badCode);
  }

  // Zero false positives for Bylaw 2020, 2012, forms without curriculum, or forms with no -T# list.
  assert.equal(
    R.validateSubmission(form, { leader_code: "4200001", section: "4C-TH1", curriculum: "2020" })
      .ok,
    true,
  );
  assert.equal(
    R.validateSubmission(form, { leader_code: "4230999", section: "4C-TH1", curriculum: "2012" })
      .ok,
    true,
  );
  assert.equal(
    R.validateSubmission(mkForm(["4C-TH1", "4C-T1"], false), {
      leader_code: "4230999",
      section: "4C-TH1",
    }).ok,
    true,
  );
  assert.equal(
    R.validateSubmission(mkForm(["1", "2"]), {
      leader_code: "4180001",
      section: "1",
      curriculum: "2018",
    }).ok,
    true,
  );

  // Teammate Bylaw 2018 enforcement (even when leader is Bylaw 2020).
  const withMembers = {
    fields: [
      ...form.fields,
      {
        id: "members",
        type: "members",
        role: "members",
        min: 0,
        max: 3,
        fields: [
          { id: "code", type: "code", role: "code", required: true, length: 7 },
          {
            id: "section",
            type: "select",
            required: true,
            options: ["4C-TH1", "4C-T1"].map((v) => ({ value: v, label: { en: v, ar: v } })),
          },
          {
            id: "curriculum",
            type: "select",
            required: true,
            options: ["2018", "2020"].map((v) => ({ value: v, label: { en: v, ar: v } })),
          },
        ],
      },
    ],
  };
  const badMate = R.validateSubmission(withMembers, {
    leader_code: "4230999",
    section: "4C-TH1",
    curriculum: "2020",
    members: [{ code: "4230888", section: "4C-TH1", curriculum: "2018" }],
  });
  assert.equal(badMate.ok, false);
  assert.equal(badMate.errors.members.nested["0.code"].error, "bylaw_2018_code");
  assert.equal(badMate.errors.members.nested["0.section"].error, "bylaw_2018_section");

  const okMate = R.validateSubmission(withMembers, {
    leader_code: "4230999",
    section: "4C-TH1",
    curriculum: "2020",
    members: [{ code: "4190888", section: "4C-T1", curriculum: "2018" }],
  });
  assert.equal(okMate.ok, true);
});
