const test = require("node:test");
const assert = require("node:assert/strict");
const { FormType, MarkScope } = require("../../../../domain/enums.js");
const Rules = require("../../../../domain/rules/index.js");

const reservationForm = (marks) => ({
  type: FormType.RESERVATION,
  fields: [
    { id: "leader_name", role: "name", type: "text" },
    { id: "leader_code", role: "code", type: "code" },
    { id: "members", role: "members", type: "members", enabled: true },
  ],
  marks,
});

const sampleTeam = () => ({
  form: reservationForm(),
  data: {
    leader_name: "Leader 1",
    leader_code: "4230001",
    members: [{ name: "Member 2", code: "4230002" }],
  },
});

test("Rules booking marks: marksConfig normalizes unset, legacy, disabled, and custom", () => {
  assert.deepEqual(Rules.marksConfig({ type: FormType.TEAM_REGISTRATION }), {
    enabled: false,
    criteria: [],
  });
  assert.equal(Rules.marksOn({ type: FormType.TEAM_REGISTRATION }), false);

  const def = Rules.marksConfig(reservationForm(undefined));
  assert.equal(def.enabled, true);
  assert.deepEqual(def.criteria, [
    { id: "team", name: "Team", scope: MarkScope.TEAM, max: 10 },
    { id: "individual", name: "Individual", scope: MarkScope.INDIVIDUAL, max: 10 },
  ]);

  const legacy = Rules.marksConfig(reservationForm({ team: 15, individual: 5 }));
  assert.deepEqual(legacy.criteria, [
    { id: "team", name: "Team", scope: MarkScope.TEAM, max: 15 },
    { id: "individual", name: "Individual", scope: MarkScope.INDIVIDUAL, max: 5 },
  ]);

  const off = Rules.marksConfig(
    reservationForm({
      enabled: false,
      criteria: [{ id: "demo", name: "Demo", scope: MarkScope.TEAM, max: 10 }],
    }),
  );
  assert.equal(off.enabled, false);
  assert.equal(off.criteria.length, 1);
  assert.equal(Rules.marksOn(reservationForm({ enabled: false, criteria: off.criteria })), false);
});

test("Rules booking marks: marksConfigProblem enforces bounds, uniqueness, scope, and ids", () => {
  assert.equal(Rules.marksConfigProblem({ enabled: false, criteria: [] }), "");
  assert.equal(Rules.marksConfigProblem({ enabled: true, criteria: [] }), "empty_criteria");
  const thirteen = Array.from({ length: 13 }, (_, i) => ({
    id: `c_${i}`,
    name: `Crit ${i}`,
    scope: MarkScope.TEAM,
    max: 5,
  }));
  assert.equal(
    Rules.marksConfigProblem({ enabled: true, criteria: thirteen }),
    "too_many_criteria",
  );
  assert.equal(
    Rules.marksConfigProblem({
      enabled: true,
      criteria: [
        { id: "a", name: "Demo", scope: MarkScope.TEAM, max: 5 },
        { id: "b", name: "  demo  ", scope: MarkScope.INDIVIDUAL, max: 5 },
      ],
    }),
    "duplicate_name",
  );
  assert.equal(
    Rules.marksConfigProblem({
      enabled: true,
      criteria: [{ id: "a", name: "x".repeat(41), scope: MarkScope.TEAM, max: 5 }],
    }),
    "bad_name",
  );
  assert.equal(
    Rules.marksConfigProblem({
      enabled: true,
      criteria: [{ id: "a", name: "\x01\x02\x7f", scope: MarkScope.TEAM, max: 5 }],
    }),
    "bad_name",
  );
  assert.equal(
    Rules.marksConfig(
      reservationForm({
        enabled: true,
        criteria: [{ id: "a", name: "\x01Demo\x7f", scope: MarkScope.TEAM, max: 5 }],
      }),
    ).criteria[0].name,
    "Demo",
  );
  assert.equal(
    Rules.marksConfigProblem({
      enabled: true,
      criteria: [{ id: "a", name: "Demo", scope: "other", max: 5 }],
    }),
    "bad_scope",
  );
  assert.equal(
    Rules.marksConfigProblem({
      enabled: true,
      criteria: [{ id: "a", name: "Demo", scope: MarkScope.TEAM, max: 1001 }],
    }),
    "bad_max",
  );
  assert.equal(
    Rules.marksConfigProblem({
      enabled: true,
      criteria: [{ id: "__proto__", name: "Demo", scope: MarkScope.TEAM, max: 5 }],
    }),
    "bad_id",
  );
  for (const badId of ["toString", "valueOf", "hasOwnProperty", "a".repeat(50), "BadCase"]) {
    assert.equal(
      Rules.marksConfigProblem({
        enabled: true,
        criteria: [{ id: badId, name: "Demo", scope: MarkScope.TEAM, max: 5 }],
      }),
      "bad_id",
      `id ${badId} must be rejected`,
    );
  }
  assert.equal(
    Rules.marksConfigProblem(
      { enabled: true, criteria: [{ id: "", name: "New Crit", scope: MarkScope.TEAM, max: 5 }] },
      { allowBlankId: true },
    ),
    "",
    "allowBlankId permits unsaved draft criterion without id",
  );
  assert.equal(
    Rules.marksConfigProblem(
      { enabled: true, criteria: [{ id: "toString", name: "Bad", scope: MarkScope.TEAM, max: 5 }] },
      { allowBlankId: true },
    ),
    "bad_id",
    "allowBlankId still rejects non-empty invalid ids",
  );
  for (const badVal of [true, false, [5], [], {}]) {
    assert.ok(
      Number.isNaN(Rules.markNumber(badVal)),
      `markNumber rejects ${JSON.stringify(badVal)}`,
    );
    assert.equal(Rules.markValueProblem(badVal, 10), "bad_mark");
  }
});

test("Rules booking marks: readBookingMarks upgrades V1 and preserves hidden criteria", () => {
  const v1 = Rules.readBookingMarks(JSON.stringify({ team: 8, members: { 4230001: 9.5 } }));
  assert.equal(Object.getPrototypeOf(v1.team), null, "team score map has null prototype");
  assert.equal(Object.getPrototypeOf(v1.members), null, "members map has null prototype");
  assert.equal(Object.getPrototypeOf(v1.members["4230001"]), null, "member scores null prototype");
  assert.deepEqual(JSON.parse(JSON.stringify(v1)), {
    v: 2,
    updatedAt: "",
    team: { team: 8 },
    members: { 4230001: { individual: 9.5 } },
  });

  const form = reservationForm({
    enabled: true,
    criteria: [{ id: "demo", name: "Demo", scope: MarkScope.TEAM, max: 10 }],
  });
  const stored = {
    v: 2,
    updatedAt: "2027-11-14T10:00:00Z",
    team: { demo: 7, legacy_team: 9 },
    members: { 4230001: { old_ind: 8 } },
  };
  const updated = Rules.applyBookingMarks(form, sampleTeam(), stored, {
    baseAt: "2027-11-14T10:00:00Z",
    nowIso: "2027-11-14T10:05:00Z",
    team: { demo: 8.5 },
  });
  assert.equal(updated.problem, "");
  assert.equal(updated.marks.team.demo, 8.5);
  assert.equal(updated.marks.team.legacy_team, 9, "removed team criterion preserved in cell");
  assert.equal(
    updated.marks.members["4230001"].old_ind,
    8,
    "removed individual criterion preserved in cell",
  );
});

test("Rules booking marks: keyed applyBookingMarks enforces baseAt and rounding", () => {
  const form = reservationForm({
    enabled: true,
    criteria: [
      { id: "demo", name: "Demo", scope: MarkScope.TEAM, max: 10 },
      { id: "qa", name: "Q&A", scope: MarkScope.INDIVIDUAL, max: 10 },
    ],
  });
  const team = sampleTeam();
  const first = Rules.applyBookingMarks(form, team, "", {
    baseAt: "",
    nowIso: "2027-11-14T10:00:00Z",
    team: { demo: 7.1 },
    members: { 4230001: { qa: 8.2 }, 4230999: { qa: 5 } },
  });
  assert.equal(first.problem, "");
  assert.equal(first.marks.members["4230999"], undefined, "non-member code is ignored");

  const view = Rules.bookingMarksView(form, team, first.marks);
  assert.equal(view.teamSubtotal, 7.1);
  assert.equal(view.grandMax, 20);
  assert.equal(view.members[0].total, 15.3, "rounds 7.1 + 8.2 cleanly without float drift");
  assert.equal(view.members[1].total, null, "partial member has null total");
  assert.deepEqual([view.members[1].filled, view.members[1].expected], [1, 2]);
  assert.equal(Rules.bookingMarksSummary(view), "Team 7.1/10 · 1/2");

  const conflict = Rules.applyBookingMarks(form, team, first.marks, {
    baseAt: "",
    nowIso: "2027-11-14T10:01:00Z",
    team: { demo: 9 },
  });
  assert.equal(conflict.problem, "marks_changed");
  assert.equal(conflict.marks, null);
});

test("Rules booking marks: marksUsage and bookingMarksSummary cover all scope combinations", () => {
  const indOnly = reservationForm({
    enabled: true,
    criteria: [
      { id: "code", name: "Code", scope: MarkScope.INDIVIDUAL, max: 5 },
      { id: "qa", name: "Q&A", scope: MarkScope.INDIVIDUAL, max: 5 },
    ],
  });
  const team = sampleTeam();
  const row1 = Rules.applyBookingMarks(indOnly, team, "", {
    members: { 4230001: { code: 4.5, qa: 5 }, 4230002: { code: 3, qa: 4 } },
  }).marks;
  const row2 = Rules.applyBookingMarks(indOnly, team, "", {
    members: { 4230001: { code: 5 } },
  }).marks;
  const usage = Rules.marksUsage(indOnly, [{ mark: row1 }, { mark: row2 }, { mark: "" }]);
  assert.equal(Object.getPrototypeOf(usage.byCriterion), null, "byCriterion has null prototype");
  assert.deepEqual(JSON.parse(JSON.stringify(usage)), {
    gradedBookings: 2,
    byCriterion: {
      code: { bookings: 2, maxRecorded: 5 },
      qa: { bookings: 1, maxRecorded: 5 },
    },
  });
  const protoDesc = Object.getOwnPropertyDescriptor(Object.prototype, "toString");
  const badForm = reservationForm({
    enabled: true,
    criteria: [{ id: "toString", name: "Proto", scope: MarkScope.TEAM, max: 10 }],
  });
  assert.deepEqual(Rules.marksConfig(badForm).criteria, [], "normalizeCriterion drops toString id");
  assert.equal(
    Object.getOwnPropertyDescriptor(Object.prototype, "toString").value,
    protoDesc.value,
    "Object.prototype.toString untouched",
  );
  assert.equal(
    Rules.applyBookingMarks(indOnly, team, "", { members: { 4230001: { code: [5] } } }).problem,
    "bad_mark",
  );
  assert.equal(
    Rules.applyBookingMarks(indOnly, team, "", { members: { 4230001: { code: true } } }).problem,
    "bad_mark",
  );
  assert.equal(
    Rules.bookingMarksSummary(Rules.bookingMarksView(indOnly, team, row1)),
    "2/2 graded",
  );
  assert.equal(
    Rules.bookingMarksSummary(Rules.bookingMarksView(indOnly, team, row2)),
    "0/2 graded",
  );

  const teamOnly = reservationForm({
    enabled: true,
    criteria: [
      { id: "demo", name: "Demo", scope: MarkScope.TEAM, max: 10 },
      { id: "docs", name: "Docs", scope: MarkScope.TEAM, max: 5 },
    ],
  });
  const partialTeam = Rules.applyBookingMarks(teamOnly, team, "", { team: { demo: 8 } }).marks;
  assert.equal(
    Rules.bookingMarksSummary(Rules.bookingMarksView(teamOnly, team, partialTeam)),
    "1/2 criteria",
  );
  const doneTeam = Rules.applyBookingMarks(teamOnly, team, partialTeam, {
    team: { docs: 4 },
  }).marks;
  assert.equal(
    Rules.bookingMarksSummary(Rules.bookingMarksView(teamOnly, team, doneTeam)),
    "12/15",
  );
  const emptyRosterView = Rules.bookingMarksView(teamOnly, { form: teamOnly, data: {} }, doneTeam);
  assert.equal(Rules.bookingMarksSummary(emptyRosterView), "12/15", "empty-roster team-only total");
  assert.equal(
    Rules.bookingMarksSummary({ ...emptyRosterView, enabled: false }),
    "",
    "disabled view returns empty summary",
  );

  // Mixed rubric with 2 team criteria + 1 individual criterion distinguishes crit count vs score.
  const mixed = reservationForm({
    enabled: true,
    criteria: [
      { id: "demo", name: "Demo", scope: MarkScope.TEAM, max: 10 },
      { id: "docs", name: "Docs", scope: MarkScope.TEAM, max: 5 },
      { id: "qa", name: "Q&A", scope: MarkScope.INDIVIDUAL, max: 5 },
    ],
  });
  const partMixed = Rules.applyBookingMarks(mixed, team, "", {
    team: { demo: 8 },
    members: { 4230001: { qa: 5 } },
  }).marks;
  assert.equal(
    Rules.bookingMarksSummary(Rules.bookingMarksView(mixed, team, partMixed)),
    "Team 1/2 crit · 1/2",
    "partial team criteria clearly labeled with crit",
  );
  const indOnlyMixed = Rules.applyBookingMarks(mixed, team, "", {
    members: { 4230001: { qa: 5 } },
  }).marks;
  assert.equal(
    Rules.bookingMarksSummary(Rules.bookingMarksView(mixed, team, indOnlyMixed)),
    "Team —/15 · 1/2",
    "unentered team criteria shows em-dash out of teamMax",
  );
});
