const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld } = require("../../../../harness/appsscript-mock.js");

const ID = (c) => c.repeat(33);

function boot(type, patch = {}) {
  const w = createWorld();
  w.call("setup");
  w.call("setAdminPin", "4321");
  w.admin = (b) => w.api({ ...b, admin: { pin: "4321" } });
  const form = w.admin({
    action: "admin.forms.create",
    type,
    title: "Views",
    term: "Fall 2027",
  }).form;
  w.admin({
    action: "admin.forms.update",
    id: form.id,
    patch: { status: "open", ...patch },
  });
  w.form = form;
  // The views are painted by the run a change books, so reading one lets that
  // run happen first.
  w.view = (name) => {
    w.runTriggers();
    return w.sheet(form.sheetId, name);
  };
  return w;
}

const member = (name, code) => ({
  name,
  phone: "01112345678",
  code,
  level: "صفر / الأولى",
  curriculum: "2020",
  section: "4C-TH1",
});
const sized = (d) => ({
  team_size: String((d.members || []).length + 1),
  ...d,
});
const person = (o) =>
  sized({
    email: "a@b.com",
    leader_name: "أحمد محمد محمود أحمد",
    leader_code: "4230001",
    phone: "01012345678",
    major: "حاسبات",
    level: "صفر / الأولى",
    section: "4C-TH1",
    curriculum: "2020",
    ...o,
  });

test(
  "Team list: every team is a block with its " + "members, star on the leader, merged linked task",
  () => {
    const w = boot("task_submission");
    const link = (c) => `https://docs.google.com/presentation/d/${ID(c)}/edit`;
    w.api({
      action: "submit",
      slug: w.form.slug,
      data: person({
        title: "Normalization",
        link: link("a"),
        members: [member("سارة خالد حسن علي", "4230002")],
      }),
    });
    w.api({
      action: "submit",
      slug: w.form.slug,
      data: person({
        leader_code: "4230010",
        leader_name: "عمر يوسف إبراهيم سعيد",
        title: "ER Diagram",
        link: link("b"),
        members: [member("منى أشرف كمال فؤاد", "4230011"), member("كريم هشام عادل نصر", "4230012")],
      }),
    });

    const rows = w.view("Team Members List").rows();
    assert.deepEqual(rows[0], ["Team member name", "Section", "Code", "Task"]);
    assert.equal(rows.length, 6);
    assert.equal(rows[1][0], "1.  أحمد محمد محمود أحمد  \u2605");
    assert.equal(rows[1][1], "4C-TH1");
    assert.equal(rows[2][0], "2.  سارة خالد حسن علي");
    assert.equal(rows[2][1], "4C-TH1");
    assert.equal(rows[2][2], "4230002");
    assert.equal(rows[3][0], "1.  عمر يوسف إبراهيم سعيد  \u2605");
    assert.equal(rows[5][0], "3.  كريم هشام عادل نصر");
    assert.equal(rows[1][3], `=HYPERLINK("${link("a")}","Normalization")`);
    assert.equal(rows[2][3], "", "merged cell body stays empty");
    assert.equal(rows[3][3], `=HYPERLINK("${link("b")}","ER Diagram")`);
  },
);

test("Team list: projects without a link show plain text and the header says Project", () => {
  const w = boot("team_registration");
  w.api({
    action: "submit",
    slug: w.form.slug,
    data: person({ title: "Library System", members: [] }),
  });
  const rows = w.view("Team Members List").rows();
  assert.equal(rows[0][3], "Project");
  assert.equal(rows[1][3], "Library System");
});

test("Team list: deleted teams disappear and an empty form says so", () => {
  const w = boot("team_registration");
  const r = w.api({
    action: "submit",
    slug: w.form.slug,
    data: person({ title: "Library System", members: [] }),
  });
  w.api({ action: "remove", slug: w.form.slug, key: r.key });
  assert.equal(w.view("Team Members List").rows()[1][0], "No registrations yet.");
});

test(
  "Bookings: grouped by day, ordered by timetable, " + "day label on the first row of each block",
  () => {
    const w = boot("reservation", {
      slots: {
        days: [
          {
            label: "Week 11 - Sunday",
            date: "2027-11-14",
            times: ["12:30 - 12:50", "12:55 - 13:15", "00:30 - 01:00"],
            overnightTimes: ["00:30 - 01:00"],
          },
          {
            label: "Week 11 - Tuesday",
            date: "2027-11-16",
            times: ["12:30 - 12:50"],
          },
        ],
        capacity: 1,
      },
    });
    const book = (code, day, time, title) =>
      w.api({
        action: "submit",
        slug: w.form.slug,
        data: person({ leader_code: code, title, slot: { day, time } }),
      });
    book("4230003", "week-11-tuesday", "12:30 - 12:50", "Third");
    book("4230002", "week-11-sunday", "12:55 - 13:15", "Second");
    book("4230004", "week-11-sunday", "00:30 - 01:00", "Night");
    book("4230001", "week-11-sunday", "12:30 - 12:50", "First");
    const rows = w.view("Bookings").rows();
    assert.deepEqual(rows[0], ["Day", "Time", "Team leader", "Code", "Phone", "Project", "Marks"]);
    assert.deepEqual(
      rows.slice(1).map((r) => r[5]),
      ["First", "Second", "Night", "Third"],
    );
    assert.equal(rows[1][0], "Week 11 - Sunday");
    assert.equal(rows[2][0], "");
    assert.equal(rows[3][1], "12:30 AM - 1:00 AM (2027-11-15)");
    assert.equal(rows[4][0], "Week 11 - Tuesday");
  },
);

test("Bookings: teammate names appear in the sheet view only when collection is enabled", () => {
  const w = boot("reservation", {
    slots: {
      days: [{ label: "Sunday", date: "2027-11-18", times: ["12:30 - 12:50"] }],
      capacity: 2,
    },
  });
  const form = w.admin({ action: "admin.forms.get", id: w.form.id }).form;
  w.admin({
    action: "admin.forms.update",
    id: w.form.id,
    patch: {
      fields: form.fields.map((field) =>
        field.role === "members" ? { ...field, enabled: true } : field,
      ),
      steps: form.steps.map((step) =>
        step.id === "project" ? { ...step, fields: step.fields.concat("members") } : step,
      ),
    },
  });
  const name = "سارة خالد حسن علي";
  const result = w.api({
    action: "submit",
    slug: w.form.slug,
    data: person({
      title: "Seminar project",
      slot: { day: "sunday", time: "12:30 - 12:50" },
      members: [member(name, "4230002")],
    }),
  });
  assert.equal(result.ok, true);
  const rows = w.view("Bookings").rows();
  assert.deepEqual(rows[0], [
    "Day",
    "Time",
    "Team leader",
    "Code",
    "Phone",
    "Project",
    "Teammates",
    "Marks",
  ]);
  assert.equal(rows[1][6], name);
});

test(
  "Bookings: legacy reservations gain disabled " + "teammate metadata before views and printing",
  () => {
    const w = boot("reservation", {
      slots: {
        days: [
          {
            id: "sunday",
            label: "Sunday",
            date: "2027-11-20",
            times: ["12:30 - 12:50"],
          },
        ],
        capacity: 1,
      },
    });
    w.api({
      action: "submit",
      slug: w.form.slug,
      data: person({
        title: "Solo project",
        slot: { day: "sunday", time: "12:30 - 12:50" },
      }),
    });

    const forms = w.registry.getSheetByName("Forms");
    const config = JSON.parse(forms.rows()[1][10]);
    config.fields = config.fields.filter((field) => field.role !== "members");
    config.steps = config.steps.map((step) => ({
      ...step,
      fields: step.fields.filter((id) => id !== "members"),
    }));
    forms.getRange(2, 11).setValue(JSON.stringify(config));

    const legacy = w.admin({ action: "admin.forms.get", id: w.form.id }).form;
    const members = legacy.fields.find((field) => field.role === "members");
    assert.ok(members, "legacy reservation receives the teammate field definition");
    assert.equal(members.enabled, false, "legacy reservations remain solo-only");
    assert.ok(legacy.steps.find((step) => step.id === "project").fields.includes(members.id));

    w.admin({ action: "admin.views.rebuild", slug: w.form.slug });
    assert.deepEqual(w.view("Bookings").rows()[0], [
      "Day",
      "Time",
      "Team leader",
      "Code",
      "Phone",
      "Project",
      "Marks",
    ]);
    const printed = w.admin({
      action: "admin.print.reservations",
      slug: w.form.slug,
      dayId: "sunday",
    });
    assert.deepEqual(w.view(printed.sheetName).rows()[2], [
      "No.",
      "Time",
      "Team leader",
      "Code",
      "Project",
      "Signature",
    ]);
  },
);

test("Registrations: WhatsApp rows sorted by group and section with review text and link", () => {
  const w = boot("whatsapp_registration");
  const reg = (code, group, section, phone) =>
    w.api({
      action: "submit",
      slug: w.form.slug,
      data: {
        email: "a@b.com",
        name: "أحمد محمد محمود أحمد",
        phone,
        code,
        level: "صفر / الأولى",
        major: "حاسبات",
        group,
        section,
        schedule: `https://drive.google.com/file/d/${ID("s")}/view`,
      },
    });
  reg("4230001", "B", "3", "01012345671");
  reg("4230002", "A", "21", "01012345672");
  reg("4230003", "A", "4", "01012345673");
  const rows = w.view("Registrations").rows();
  assert.deepEqual(
    rows.slice(1).map((r) => r[2]),
    ["4230003", "4230002", "4230001"],
  );
  assert.equal(rows[1][7], "Timetable check: pending  |  Group match: pending");
  assert.ok(rows[1][6].startsWith("=HYPERLINK("));
});

const marked = (w) => [...w.props.keys()].filter((k) => k.startsWith("dirty:"));

test("Views: changes book one run a minute later, which paints the view and removes itself", () => {
  const w = boot("team_registration");
  assert.deepEqual(w.triggers, [], "nothing is booked while nothing changed");
  w.api({
    action: "submit",
    slug: w.form.slug,
    data: person({ title: "One", members: [] }),
  });
  w.api({
    action: "submit",
    slug: w.form.slug,
    data: person({ leader_code: "4230099", title: "Two", members: [] }),
  });
  assert.deepEqual(
    w.triggers.map((t) => [t.fn, t.kind, t.arg]),
    [["processDirtyViews", "after", 60000]],
    "two changes, one run",
  );
  assert.equal(
    w.sheet(w.form.sheetId, "Team Members List"),
    null,
    "the submission did not wait for the view",
  );
  assert.equal(marked(w).length, 1);
  assert.equal(w.runTriggers(), 1);
  assert.equal(w.sheet(w.form.sheetId, "Team Members List").rows().length, 3);
  assert.deepEqual([w.triggers.length, marked(w).length], [0, 0], "the run left nothing behind");
  assert.equal(w.runTriggers(), 0, "and nothing runs again until the next change");
});

test(
  "Views: a repaint that fails keeps its mark, " + "and the timer of an older version is removed",
  () => {
    const w = boot("team_registration");
    // A deployment made before this version left a run every five minutes.
    w.triggers.push({
      fn: "processDirtyViews",
      id: "old",
      kind: "everyMinutes",
      arg: 5,
    });
    w.api({
      action: "submit",
      slug: w.form.slug,
      data: person({ title: "One", members: [] }),
    });
    assert.equal(w.triggers.length, 1, "a booked run is not booked twice");
    const sheet = w.spreadsheets.get(w.form.sheetId);
    w.spreadsheets.delete(w.form.sheetId);
    w.runTriggers();
    assert.deepEqual(
      [w.triggers.length, marked(w).length],
      [0, 1],
      "the old timer is gone and the form is still marked",
    );
    w.spreadsheets.set(w.form.sheetId, sheet);
    w.api({
      action: "submit",
      slug: w.form.slug,
      data: person({ leader_code: "4230099", title: "Two", members: [] }),
    });
    w.runTriggers();
    assert.equal(w.sheet(w.form.sheetId, "Team Members List").rows().length, 3);
    assert.equal(marked(w).length, 0);
  },
);

test("Views: a change that arrives while a form is painted books one more run", () => {
  const w = boot("team_registration");
  w.api({
    action: "submit",
    slug: w.form.slug,
    data: person({ title: "One", members: [] }),
  });
  // The second team registers after the run read its marks and before it
  // finished: while it styles the tabs, the first step of every repaint.
  const layout = w.ctx.SheetViewsLayout;
  const real = layout.styleFormTabs;
  layout.styleFormTabs = (ss) => {
    layout.styleFormTabs = real;
    w.advanceDays(0.001);
    w.api({
      action: "submit",
      slug: w.form.slug,
      data: person({ leader_code: "4230099", title: "Two", members: [] }),
    });
    return real(ss);
  };
  w.runTriggers();
  assert.deepEqual(
    [w.triggers.length, marked(w).length],
    [1, 1],
    "the newer mark is kept and a run is booked for it",
  );
  w.runTriggers();
  assert.deepEqual([w.triggers.length, marked(w).length], [0, 0]);
});

test("Admin: rebuild on demand returns the sheet link", () => {
  const w = boot("team_registration");
  const r = w.admin({ action: "admin.views.rebuild", slug: w.form.slug });
  assert.equal(r.rebuilt, true);
  assert.ok(r.sheetUrl.includes(w.form.sheetId));
});

test(
  "Views: processDirtyViews respects the running lease, books a follow-up, " +
    "and always releases the lease",
  () => {
    const w = boot("team_registration");
    w.api({
      action: "submit",
      slug: w.form.slug,
      data: person({ title: "One", members: [] }),
    });
    // Simulate another trigger already rebuilding views while views_booked is still set.
    w.triggers = [];
    w.cache.set("views_booked", { v: "1", until: w.nowMs + 300 * 1000 });
    w.cache.set("views_running", { v: "other-run", until: w.nowMs + 360 * 1000 });
    w.call("processDirtyViews");
    assert.equal(w.sheet(w.form.sheetId, "Team Members List"), null, "skipped while lease is held");
    assert.equal(marked(w).length, 1, "dirty mark kept for follow-up run");
    assert.equal(w.triggers.length, 1, "follow-up trigger booked despite stale views_booked");
    assert.equal(w.cache.get("views_running").v, "other-run", "did not clear another run's lease");

    // Once the lease is released, the run succeeds and removes the lease in finally.
    w.cache.delete("views_running");
    w.runTriggers();
    assert.equal(w.cache.has("views_running"), false, "lease cleared in finally");
    assert.equal(w.sheet(w.form.sheetId, "Team Members List").rows().length, 2);
    assert.deepEqual([w.triggers.length, marked(w).length], [0, 0]);
  },
);

test(
  "Views: registrations batch hyperlink formulas and team list eliminates " +
    "per-team cell writes",
  () => {
    const wa = boot("whatsapp_registration");
    for (let i = 0; i < 6; i++) {
      wa.api({
        action: "submit",
        slug: wa.form.slug,
        data: {
          email: "a@b.com",
          name: "أحمد محمد محمود أحمد",
          phone: `0101234567${i}`,
          code: `423000${i}`,
          level: "صفر / الأولى",
          major: "حاسبات",
          group: "A",
          section: String(i + 1),
          schedule: `https://drive.google.com/file/d/${ID("s")}/view`,
        },
      });
    }
    wa.resetMetrics();
    wa.runTriggers();
    assert.equal(wa.metrics.setFormula, 0, "no cell-by-cell setFormula calls");
    assert.equal(wa.metrics.setFormulas, 1, "one batched setFormulas call");

    const teams = boot("task_submission");
    for (let i = 0; i < 10; i++) {
      teams.api({
        action: "submit",
        slug: teams.form.slug,
        data: person({
          leader_code: `42310${String(i).padStart(2, "0")}`,
          title: `Task ${i}`,
          link: `https://docs.google.com/presentation/d/${ID("a")}/edit`,
          members: [member("سارة خالد حسن علي", `42320${String(i).padStart(2, "0")}`)],
        }),
      });
    }
    teams.resetMetrics();
    teams.runTriggers();
    assert.equal(teams.metrics.setValue, 0, "no per-team setValue calls");
    assert.equal(teams.metrics.setFormula, 0, "no per-team setFormula calls");
    assert.ok(
      teams.metrics.formatOps <= 45,
      `expected <=45 formatOps with batched RangeList borders, got ${teams.metrics.formatOps}`,
    );
    const viewBorders = teams.sheet(teams.form.sheetId, "Team Members List").borders;
    const thickFrames = viewBorders.filter((b) => b.style === "SOLID_THICK");
    assert.equal(thickFrames.length, 10, "each team block gets a thick outer frame");
    assert.deepEqual(
      thickFrames[0],
      {
        r: 2,
        c: 1,
        nr: 2,
        nc: 4,
        top: true,
        left: true,
        bottom: true,
        right: true,
        vertical: false,
        horizontal: false,
        color: teams.ctx.SheetStyle.PALETTE.ink,
        style: "SOLID_THICK",
      },
      "first team block framed across A2:D3",
    );

    // Solo teams (no merges) prove frameBlocks uses O(1) border RPCs as N grows.
    const soloOne = boot("team_registration");
    soloOne.api({
      action: "submit",
      slug: soloOne.form.slug,
      data: person({ leader_code: "4233001", title: "Solo 1", members: [] }),
    });
    soloOne.resetMetrics();
    soloOne.runTriggers();
    const oneTeamOps = soloOne.metrics.formatOps;

    const soloTen = boot("team_registration");
    for (let i = 0; i < 10; i++) {
      soloTen.api({
        action: "submit",
        slug: soloTen.form.slug,
        data: person({
          leader_code: `42331${String(i).padStart(2, "0")}`,
          title: `Solo ${i}`,
          members: [],
        }),
      });
    }
    soloTen.resetMetrics();
    soloTen.runTriggers();
    assert.equal(
      soloTen.metrics.formatOps,
      oneTeamOps,
      "10 solo teams take the same formatOps as 1 team (saves N-1 border RPCs)",
    );
  },
);

test(
  "Sheet views: formula-like user inputs are neutralized across Responses, " +
    "Bookings, Team List, Registrations, and hyperlink helpers",
  () => {
    const teamW = boot("team_registration");
    teamW.api({
      action: "submit",
      slug: teamW.form.slug,
      data: person({
        email: "+evil@example.com",
        title: '=HYPERLINK("http://evil.test","Click")',
        members: [],
      }),
    });
    const rawRows = teamW.sheet(teamW.form.sheetId, "Responses").rows();
    const emailIdx = rawRows[0].indexOf("email");
    const titleIdx = rawRows[0].indexOf("title");
    assert.equal(
      rawRows[1][emailIdx],
      "'+evil@example.com",
      "Responses sheet neutralizes leading +",
    );
    assert.equal(
      rawRows[1][titleIdx],
      '\'=HYPERLINK("http://evil.test","Click")',
      "Responses sheet neutralizes leading =",
    );
    const teamRows = teamW.view("Team Members List").rows();
    assert.equal(
      teamRows[1][3],
      '\'=HYPERLINK("http://evil.test","Click")',
      "Team Members List neutralizes formula titles without a link",
    );

    const resW = boot("reservation", {
      slots: {
        days: [{ label: "Sunday", date: "2027-11-14", times: ["12:30 - 12:50"] }],
        capacity: 1,
      },
    });
    resW.api({
      action: "submit",
      slug: resW.form.slug,
      data: person({
        title: "@SUM(A1:A5)",
        slot: { day: "sunday", time: "12:30 - 12:50" },
      }),
    });
    assert.equal(
      resW.view("Bookings").rows()[1][5],
      "'@SUM(A1:A5)",
      "Bookings view neutralizes @ formula title",
    );

    const waW = boot("whatsapp_registration");
    waW.api({
      action: "submit",
      slug: waW.form.slug,
      data: {
        email: "-drop@example.com",
        name: "أحمد محمد محمود أحمد",
        phone: "01012345678",
        code: "4230001",
        level: "صفر / الأولى",
        major: "حاسبات",
        group: "A",
        section: "21",
        schedule: `https://drive.google.com/file/d/${ID("f")}/view`,
      },
    });
    assert.equal(
      waW.sheet(waW.form.sheetId, "Responses").rows()[1][6],
      "'-drop@example.com",
      "WA Responses neutralizes leading -",
    );
    assert.equal(
      waW.ctx.SheetViewsLayout.hyperlink("javascript:alert(1)", "=1+1"),
      "'=1+1",
      "non-http(s) hyperlink falls back to neutralized plain text",
    );
    assert.equal(
      waW.ctx.SheetViewsLayout.hyperlink("https://example.com/a\nb", "ok"),
      '=HYPERLINK("https://example.com/ab","ok")',
      "newlines are stripped from hyperlink formulas",
    );
  },
);

test("Bookings: Marks column shows grading summary when enabled and hides when disabled", () => {
  const w = boot("reservation", {
    slots: {
      days: [{ label: "Sunday", date: "2027-11-14", times: ["12:30 - 12:50"] }],
      capacity: 1,
    },
    marks: {
      enabled: true,
      criteria: [
        { id: "demo", name: "Demo", scope: "team", max: 10 },
        { id: "qa", name: "Q&A", scope: "individual", max: 10 },
      ],
    },
  });
  w.api({
    action: "submit",
    slug: w.form.slug,
    data: person({ title: "Demo App", slot: { day: "sunday", time: "12:30 - 12:50" } }),
  });
  const subId = w.admin({ action: "admin.submissions", slug: w.form.slug }).submissions[0].id;
  w.admin({
    action: "admin.marks.save",
    slug: w.form.slug,
    submissionId: subId,
    team: { demo: 8 },
    members: { 4230001: { qa: 9.5 } },
  });
  const rows = w.view("Bookings").rows();
  assert.equal(rows[0][6], "Marks");
  assert.equal(rows[1][6], "17.5/20");

  w.admin({ action: "admin.forms.update", id: w.form.id, patch: { marks: { enabled: false } } });
  w.admin({ action: "admin.views.rebuild", slug: w.form.slug });
  assert.deepEqual(w.view("Bookings").rows()[0], [
    "Day",
    "Time",
    "Team leader",
    "Code",
    "Phone",
    "Project",
  ]);
});
