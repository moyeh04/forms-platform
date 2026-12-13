const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld } = require("../../../../harness/appsscript-mock.js");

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

function boot(type, patch = {}) {
  const w = createWorld();
  w.call("setup");
  w.call("setAdminPin", "4321");
  w.admin = (b) => w.api({ ...b, admin: { pin: "4321" } });
  const form = w.admin({
    action: "admin.forms.create",
    type,
    title: "Seminar Booking",
    term: "Fall 2027",
  }).form;
  w.admin({
    action: "admin.forms.update",
    id: form.id,
    patch: { status: "open", ...patch },
  });
  w.form = form;
  w.view = (name) => w.sheet(form.sheetId, name);
  return w;
}

const slots = {
  days: [
    {
      label: "Week 11 - Sunday",
      date: "2027-11-14",
      times: ["12:30 - 12:50", "12:55 - 13:15", "13:20 - 13:40"],
    },
  ],
  capacity: 1,
};

test("Print reservations: one tab per day, in timetable order, with a signature column", () => {
  const w = boot("reservation", { slots });
  const book = (code, time, title) =>
    w.api({
      action: "submit",
      slug: w.form.slug,
      data: person({
        leader_code: code,
        title,
        slot: { day: "week-11-sunday", time },
      }),
    });
  book("4230002", "13:20 - 13:40", "Second");
  book("4230001", "12:30 - 12:50", "First");
  const r = w.admin({
    action: "admin.print.reservations",
    slug: w.form.slug,
    dayId: "week-11-sunday",
  });
  assert.equal(r.count, 2);
  assert.equal(r.sheetName, "Print - Week 11 - Sunday");
  assert.ok(r.sheetUrl.includes("#gid="));
  const rows = w.view(r.sheetName).rows();
  assert.equal(rows[0][0], "Seminar Booking  -  Week 11 - Sunday  (2027-11-14)");
  assert.deepEqual(rows[2], ["No.", "Time", "Team leader", "Code", "Project", "Signature"]);
  assert.deepEqual(
    rows.slice(3).map((x) => [x[0], x[1], x[4]]),
    [
      [1, "12:30 PM - 12:50 PM", "First"],
      [2, "1:20 PM - 1:40 PM", "Second"],
    ],
  );
});

test("Print reservations: teammate names are printed when collection is enabled", () => {
  const w = boot("reservation", { slots });
  const form = w.admin({ action: "admin.forms.get", id: w.form.id }).form;
  form.slots.capacity = 2;
  w.admin({
    action: "admin.forms.update",
    id: w.form.id,
    patch: {
      slots: form.slots,
      fields: form.fields.map((field) =>
        field.role === "members" ? { ...field, enabled: true } : field,
      ),
    },
  });
  w.api({
    action: "submit",
    slug: w.form.slug,
    data: person({
      title: "First",
      slot: { day: "week-11-sunday", time: "12:30 - 12:50" },
      members: [
        {
          name: "سارة خالد حسن علي",
          phone: "01112345678",
          code: "4230002",
          level: "صفر / الأولى",
          curriculum: "2020",
          section: "4C-TH1",
        },
      ],
    }),
  });
  const printed = w.admin({
    action: "admin.print.reservations",
    slug: w.form.slug,
    dayId: "week-11-sunday",
  });
  const rows = w.view(printed.sheetName).rows();
  assert.deepEqual(rows[2], [
    "No.",
    "Time",
    "Team leader",
    "Code",
    "Project",
    "Teammates",
    "Signature",
  ]);
  assert.equal(rows[3][5], "سارة خالد حسن علي");
});

test("Print reservations: can include the empty slots", () => {
  const w = boot("reservation", { slots });
  w.api({
    action: "submit",
    slug: w.form.slug,
    data: person({
      title: "First",
      slot: { day: "week-11-sunday", time: "12:55 - 13:15" },
    }),
  });
  const r = w.admin({
    action: "admin.print.reservations",
    slug: w.form.slug,
    dayId: "week-11-sunday",
    includeEmpty: true,
  });
  assert.equal(r.count, 3);
  assert.equal(w.view(r.sheetName).rows()[3][2], "");
});

test("Print reservations: rejects unknown days and wrong form types", () => {
  const w = boot("reservation", { slots });
  assert.equal(
    w.admin({
      action: "admin.print.reservations",
      slug: w.form.slug,
      dayId: "nope",
    }).error.code,
    "day_not_found",
  );
  const t = boot("team_registration");
  assert.equal(
    t.admin({
      action: "admin.print.reservations",
      slug: t.form.slug,
      dayId: "x",
    }).error.code,
    "wrong_type",
  );
  assert.equal(
    w.admin({ action: "admin.print.teamList", slug: w.form.slug }).error.code,
    "wrong_type",
    "teamList belongs to team and task forms only",
  );
  assert.equal(
    w.admin({ action: "admin.print.marks", slug: w.form.slug }).sheetName,
    "Print - Marks",
    "a booking form prints its marks through admin.print.marks",
  );
  assert.equal(
    t.admin({ action: "admin.print.marks", slug: t.form.slug }).error.code,
    "wrong_type",
    "non-reservation forms reject admin.print.marks",
  );
});

test("Print team list: numbered teams, members, and a merged project", () => {
  const w = boot("team_registration");
  const m = (name, code) => ({
    name,
    phone: "01112345678",
    code,
    level: "صفر / الأولى",
    curriculum: "2020",
    section: "4C-TH1",
  });
  w.api({
    action: "submit",
    slug: w.form.slug,
    data: person({
      title: "Alpha",
      members: [m("سارة خالد حسن علي", "4230002")],
    }),
  });
  w.api({
    action: "submit",
    slug: w.form.slug,
    data: person({ leader_code: "4230010", title: "Beta", members: [] }),
  });
  const r = w.admin({ action: "admin.print.teamList", slug: w.form.slug });
  assert.equal(r.count, 2);
  const rows = w.view("Print - Team list").rows();
  assert.deepEqual(rows[2], ["Team", "Team member name", "Code", "Project"]);
  assert.equal(rows[3][0], 1);
  assert.equal(rows[3][3], "Alpha");
  assert.equal(rows[5][0], 2);
  assert.equal(rows[5][3], "Beta");
});

test("Print team list: batches outer block borders via RangeList across N teams", () => {
  const soloOne = boot("team_registration");
  soloOne.api({
    action: "submit",
    slug: soloOne.form.slug,
    data: person({ leader_code: "4234001", title: "Team 1", members: [] }),
  });
  soloOne.resetMetrics();
  assert.equal(soloOne.admin({ action: "admin.print.teamList", slug: soloOne.form.slug }).count, 1);
  const oneTeamOps = soloOne.metrics.formatOps;

  const soloTen = boot("team_registration");
  for (let i = 0; i < 10; i++) {
    soloTen.api({
      action: "submit",
      slug: soloTen.form.slug,
      data: person({
        leader_code: `42341${String(i).padStart(2, "0")}`,
        title: `Team ${i}`,
        members: [],
      }),
    });
  }
  soloTen.resetMetrics();
  assert.equal(
    soloTen.admin({ action: "admin.print.teamList", slug: soloTen.form.slug }).count,
    10,
  );
  assert.equal(
    soloTen.metrics.formatOps,
    oneTeamOps,
    "printing 10 solo teams takes the same formatOps as 1 team (saves N-1 border RPCs)",
  );
  const thickFrames = soloTen
    .view("Print - Team list")
    .borders.filter((b) => b.style === "SOLID_THICK");
  assert.equal(thickFrames.length, 10, "all 10 printed team blocks receive thick ink frames");
  assert.deepEqual(
    thickFrames.map((b) => [b.r, b.c, b.nr, b.nc]),
    Array.from({ length: 10 }, (_, i) => [4 + i, 1, 1, 4]),
  );
});

test("PDF export: returns a Drive link when Google answers, null when it refuses", () => {
  const w = boot("reservation", { slots });
  w.api({
    action: "submit",
    slug: w.form.slug,
    data: person({
      title: "First",
      slot: { day: "week-11-sunday", time: "12:30 - 12:50" },
    }),
  });
  let url = "";
  w.fetch = (u, opts) => {
    url = u;
    assert.equal(opts.headers.Authorization, "Bearer test-token");
    return {
      getResponseCode: () => 200,
      getBlob: () => ({
        setName(n) {
          this.name = n;
          return this;
        },
      }),
    };
  };
  const ok = w.admin({
    action: "admin.print.reservations",
    slug: w.form.slug,
    dayId: "week-11-sunday",
  });
  assert.ok(ok.pdfUrl.startsWith("https://drive.google.com/file/d/"));
  assert.ok(url.includes("format=pdf") && url.includes("fitw=true"));
  w.fetch = () => ({ getResponseCode: () => 403, getBlob: () => null });
  assert.equal(
    w.admin({
      action: "admin.print.reservations",
      slug: w.form.slug,
      dayId: "week-11-sunday",
    }).pdfUrl,
    null,
  );
  w.fetch = null;
  const none = w.admin({
    action: "admin.print.reservations",
    slug: w.form.slug,
    dayId: "week-11-sunday",
  });
  assert.equal(none.pdfUrl, null);
  assert.equal(none.count, 1);
});

test(
  "PDF export: flushes spreadsheet before fetch " + "and replaces older PDFs with the same name",
  () => {
    const w = boot("reservation", { slots });
    w.api({
      action: "submit",
      slug: w.form.slug,
      data: person({
        title: "First",
        slot: { day: "week-11-sunday", time: "12:30 - 12:50" },
      }),
    });
    let flushedBeforeFetch = 0;
    w.fetch = () => {
      flushedBeforeFetch = w.flushCount;
      return {
        getResponseCode: () => 200,
        getBlob: () => new w.MockBlob("%PDF-1.4", "application/pdf", "tmp.pdf"),
      };
    };
    const first = w.admin({
      action: "admin.print.reservations",
      slug: w.form.slug,
      dayId: "week-11-sunday",
    });
    assert.equal(flushedBeforeFetch, 1, "SpreadsheetApp.flush ran before UrlFetchApp.fetch");
    const second = w.admin({
      action: "admin.print.reservations",
      slug: w.form.slug,
      dayId: "week-11-sunday",
    });
    assert.equal(flushedBeforeFetch, 2);
    assert.notEqual(first.pdfUrl, second.pdfUrl);

    const pdfName = `${w.form.slug} - Week 11 - Sunday.pdf`;
    const activePdfs = [...w.drive.files.entries()].filter(
      ([id, f]) => f.name === pdfName && !w.drive.trashed.has(id),
    );
    const trashedPdfs = [...w.drive.files.entries()].filter(
      ([id, f]) => f.name === pdfName && w.drive.trashed.has(id),
    );
    assert.equal(activePdfs.length, 1, "only the latest PDF stays active");
    assert.equal(trashedPdfs.length, 1, "the older duplicate PDF was moved to trash");

    // Printing a second form with the same day label keeps the first form's PDF intact.
    const other = w.admin({
      action: "admin.forms.create",
      type: "reservation",
      title: "Other Seminar",
      term: "Fall 2027",
    }).form;
    w.admin({ action: "admin.forms.update", id: other.id, patch: { status: "open", slots } });
    const otherPdf = w.admin({
      action: "admin.print.reservations",
      slug: other.slug,
      dayId: "week-11-sunday",
    });
    assert.ok(otherPdf.pdfUrl.startsWith("https://drive.google.com/file/d/"));
    const stillActiveFirst = [...w.drive.files.entries()].filter(
      ([id, f]) => f.name === pdfName && !w.drive.trashed.has(id),
    );
    assert.equal(stillActiveFirst.length, 1, "other form print did not trash first form PDF");
  },
);

test(
  "Print reservations: formats 24h overnight slots in AM/PM and keeps " +
    "bookings on switched-off slots",
  () => {
    const w = boot("reservation", {
      slots: {
        format: "24h",
        dayCutoff: 2,
        pattern: { start: "22:00", end: "01:00", length: 30, gap: 0 },
        days: [
          {
            label: "Sunday 14 Nov",
            date: "2027-11-14",
            hours: { start: "22:00", end: "01:00", length: 30, gap: 0 },
            times: ["23:30 - 00:00", "00:00 - 00:30", "00:30 - 01:00"],
            overnightTimes: ["00:00 - 00:30", "00:30 - 01:00"],
          },
        ],
        capacity: 1,
      },
    });
    w.api({
      action: "submit",
      slug: w.form.slug,
      data: person({
        leader_code: "4230001",
        title: "Kept",
        slot: { day: "sunday-14-nov", time: "00:30 - 01:00" },
      }),
    });
    w.api({
      action: "submit",
      slug: w.form.slug,
      data: person({
        leader_code: "4230002",
        title: "Orphaned",
        slot: { day: "sunday-14-nov", time: "23:30 - 00:00" },
      }),
    });
    // Switch off 23:30 - 00:00 while keeping the day.
    w.admin({
      action: "admin.forms.update",
      id: w.form.id,
      patch: {
        slots: {
          format: "24h",
          dayCutoff: 2,
          pattern: { start: "22:00", end: "01:00", length: 30, gap: 0 },
          days: [
            {
              id: "sunday-14-nov",
              label: "Sunday 14 Nov",
              date: "2027-11-14",
              hours: { start: "22:00", end: "01:00", length: 30, gap: 0 },
              times: ["00:00 - 00:30", "00:30 - 01:00"],
              overnightTimes: ["00:00 - 00:30", "00:30 - 01:00"],
            },
          ],
          capacity: 1,
        },
      },
    });
    const r = w.admin({
      action: "admin.print.reservations",
      slug: w.form.slug,
      dayId: "sunday-14-nov",
      includeEmpty: true,
    });
    assert.equal(r.count, 3, "includes both active slots plus the booked switched-off slot");
    const rows = w.view(r.sheetName).rows().slice(3);
    assert.ok(
      rows.some((x) => x[1] === "12:30 AM - 1:00 AM (2027-11-15)" && x[4] === "Kept"),
      "overnight slot prints in AM/PM with next calendar date",
    );
    assert.ok(
      rows.some((x) => x[1] === "11:30 PM - 12:00 AM" && x[4] === "Orphaned"),
      "booking on switched-off slot is never dropped from print sheet",
    );
  },
);

test(
  "Print sheets: formula-like titles are neutralized in reservations, " + "marks, and team list",
  () => {
    const resW = boot("reservation", { slots, marks: { team: 20, individual: 5 } });
    resW.api({
      action: "submit",
      slug: resW.form.slug,
      data: person({
        title: "=SUM(A1:A9)",
        slot: { day: "week-11-sunday", time: "12:30 - 12:50" },
      }),
    });
    const dayRes = resW.admin({
      action: "admin.print.reservations",
      slug: resW.form.slug,
      dayId: "week-11-sunday",
    });
    assert.equal(
      resW.view(dayRes.sheetName).rows()[3][4],
      "'=SUM(A1:A9)",
      "PrintReservations neutralizes leading =",
    );
    const marksRes = resW.admin({ action: "admin.print.marks", slug: resW.form.slug });
    assert.equal(
      resW.view(marksRes.sheetName).rows()[3][6],
      "'=SUM(A1:A9)",
      "PrintMarks neutralizes leading =",
    );

    const teamW = boot("team_registration");
    teamW.api({
      action: "submit",
      slug: teamW.form.slug,
      data: person({ title: "+cmd|' /C calc'!A0", members: [] }),
    });
    const listRes = teamW.admin({ action: "admin.print.teamList", slug: teamW.form.slug });
    assert.equal(
      teamW.view(listRes.sheetName).rows()[3][3],
      "'+cmd|' /C calc'!A0",
      "PrintTeamList neutralizes leading +",
    );
  },
);

test(
  "Print marks: dynamic custom criteria neutralize formula names, switch to " +
    "landscape at 4+ criteria, and reject disabled marks",
  () => {
    const w = boot("reservation", {
      slots,
      marks: {
        enabled: true,
        criteria: [
          { id: "c1", name: "=Demo", scope: "team", max: 5 },
          { id: "c2", name: "Design", scope: "team", max: 5 },
          { id: "c3", name: "Code", scope: "individual", max: 5 },
          { id: "c4", name: "Q&A", scope: "individual", max: 5 },
        ],
      },
    });
    w.api({
      action: "submit",
      slug: w.form.slug,
      data: person({ title: "Solar", slot: { day: "week-11-sunday", time: "12:30 - 12:50" } }),
    });
    const subId = w.admin({ action: "admin.submissions", slug: w.form.slug }).submissions[0].id;
    w.admin({
      action: "admin.marks.save",
      slug: w.form.slug,
      submissionId: subId,
      team: { c1: 4, c2: 5 },
      members: { 4230001: { c3: 5, c4: 4.5 } },
    });
    let pdfUrl = "";
    w.fetch = (u) => {
      pdfUrl = u;
      return {
        getResponseCode: () => 200,
        getBlob: () => new w.MockBlob("%PDF", "application/pdf", "m.pdf"),
      };
    };
    const printed = w.admin({ action: "admin.print.marks", slug: w.form.slug });
    assert.equal(printed.count, 1);
    assert.ok(pdfUrl.includes("portrait=false"), "4+ criteria switches PDF export to landscape");
    const rows = w.view(printed.sheetName).rows();
    assert.deepEqual(rows[2], [
      "Time",
      "Team member name",
      "Code",
      "'=Demo / 5",
      "Design / 5",
      "Code / 5",
      "Q&A / 5",
      "Total / 20",
      "Project",
    ]);
    assert.deepEqual(rows[3].slice(3, 8), [4, 5, 5, 4.5, 18.5]);

    w.admin({ action: "admin.forms.update", id: w.form.id, patch: { marks: { enabled: false } } });
    assert.equal(
      w.admin({ action: "admin.print.marks", slug: w.form.slug }).error.code,
      "wrong_type",
      "disabled marks rejects admin.print.marks",
    );
  },
);
