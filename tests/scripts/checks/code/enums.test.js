const test = require("node:test");
const assert = require("node:assert/strict");
const { checkSource } = require("../../../../scripts/checks/code/check-enums.js");

const RULES = {
  properties: { type: "FormType", review: "ReviewStatus" },
  enums: {
    FormType: { RESERVATION: "reservation", TEAM: "team" },
    ReviewStatus: { APPROVED: "approved" },
  },
};

const problems = (source, rules = RULES) =>
  checkSource("a.js", source, rules).map((f) => `${f.line} ${f.message}`);

test(
  "Enum check: flags raw enum strings on single and multi-enum properties " +
    "while allowing valid uses",
  () => {
    const bad = `
if (form.type === 'reservation') book();
const same = 'team' !== f.type;
if (r.review[step.id] === 'approved') next();
switch (form.type) {
  case 'team':
    break;
}
`;
    assert.deepEqual(problems(bad), [
      "2 write FormType.RESERVATION, not 'reservation'",
      "3 write FormType.TEAM, not 'team'",
      "4 write ReviewStatus.APPROVED, not 'approved'",
      "6 write FormType.TEAM, not 'team'",
    ]);

    const good = `
if (form.type === FormType.RESERVATION) book();
if (field.type === 'select') pick();
if (t.status === 'reservation') odd();
if (type === 'reservation') local();
switch (kind) {
  case 'team':
    break;
}
`;
    assert.deepEqual(problems(good), []);

    const multi = {
      properties: { status: ["FormStatus", "SubmissionStatus"] },
      enums: {
        FormStatus: { OPEN: "open", CLOSED: "closed" },
        SubmissionStatus: { NEW: "new", APPROVED: "approved" },
      },
    };
    assert.deepEqual(
      problems("if (form.status === 'open') go();\nif (row.status === 'approved') ok();\n", multi),
      ["1 write FormStatus.OPEN, not 'open'", "2 write SubmissionStatus.APPROVED, not 'approved'"],
    );
  },
);
