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

test(
  "Print reservations: prints ordered day sheets, optional teammates, empty " +
    "slots, and rejects wrong types",
  () => {
    const w = boot("reservation", { slots });
    const book = (code, time, title, extra = {}) =>
      w.api({
        action: "submit",
        slug: w.form.slug,
        data: person({
          leader_code: code,
          title,
          slot: { day: "week-11-sunday", time },
          ...extra,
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

    const withEmpty = w.admin({
      action: "admin.print.reservations",
      slug: w.form.slug,
      dayId: "week-11-sunday",
      includeEmpty: true,
    });
    assert.equal(withEmpty.count, 3);
    assert.equal(w.view(withEmpty.sheetName).rows()[4][2], "");

    // Unknown day and wrong form types rejected cleanly.
    assert.equal(
      w.admin({ action: "admin.print.reservations", slug: w.form.slug, dayId: "nope" }).error.code,
      "day_not_found",
    );
    assert.equal(
      w.admin({ action: "admin.print.teamList", slug: w.form.slug }).error.code,
      "wrong_type",
    );
    assert.equal(
      w.admin({ action: "admin.print.marks", slug: w.form.slug }).sheetName,
      "Print - Marks",
    );
    const t = boot("team_registration");
    assert.equal(
      t.admin({ action: "admin.print.reservations", slug: t.form.slug, dayId: "x" }).error.code,
      "wrong_type",
    );
    assert.equal(
      t.admin({ action: "admin.print.marks", slug: t.form.slug }).error.code,
      "wrong_type",
    );

    // Enabling teammate collection adds the Teammates column.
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
    book("4230003", "12:55 - 13:15", "Third", {
      members: [
        {
          name: "سارة خالد حسن علي",
          phone: "01112345678",
          code: "4230004",
          level: "صفر / الأولى",
          curriculum: "2020",
          section: "4C-TH1",
        },
      ],
    });
    const withMembers = w.admin({
      action: "admin.print.reservations",
      slug: w.form.slug,
      dayId: "week-11-sunday",
    });
    const mRows = w.view(withMembers.sheetName).rows();
    assert.deepEqual(mRows[2], [
      "No.",
      "Time",
      "Team leader",
      "Code",
      "Project",
      "Teammates",
      "Signature",
    ]);
    assert.equal(mRows[4][5], "سارة خالد حسن علي");
  },
);

test("Print team list: numbers teams with merged projects and batches RangeList borders", () => {
  const w = boot("team_registration");
  const m = (name, code) => ({
    name,
    phone: "01112345678",
    code,
    level: "صفر / الأولى",
    curriculum: "2020",
    section: "4C-TH1",
  });
  const driveId = "a".repeat(33);
  w.drive.folders.set(driveId, { name: "Ahmed_Alpha_CS" });
  const driveUrl = "https://drive.google.com/drive/folders/" + driveId;
  w.api({
    action: "submit",
    slug: w.form.slug,
    data: person({ title: "Alpha", link: driveUrl, members: [m("سارة خالد حسن علي", "4230002")] }),
  });
  w.api({
    action: "submit",
    slug: w.form.slug,
    data: person({ leader_code: "4230010", title: "Beta", members: [] }),
  });
  const r = w.admin({ action: "admin.print.teamList", slug: w.form.slug });
  assert.equal(r.count, 2);
  const sh = w.view("Print - Team list");
  const rows = sh.rows();
  assert.deepEqual(rows[2], ["Team", "Team member name", "Code", "Project"]);
  assert.deepEqual([rows[3][0], rows[5][0], rows[5][3]], [1, 2, "Beta"]);
  assert.equal(rows[3][3], `=HYPERLINK("${driveUrl}","Alpha")`, "default team list links Project");

  // Unchecking 'link' suppresses Drive hyperlinks; requesting 'link' without 'title' adds Link col.
  w.admin({
    action: "admin.print.teamList",
    slug: w.form.slug,
    columns: ["team", "name", "title"],
  });
  const noLinkRows = w.view("Print - Team list").rows();
  assert.equal(noLinkRows[3][2], "Alpha", "omitting link suppresses Drive hyperlink formula");
  w.admin({
    action: "admin.print.teamList",
    slug: w.form.slug,
    columns: ["team", "name", "link"],
  });
  const linkOnlyRows = w.view("Print - Team list").rows();
  assert.deepEqual(linkOnlyRows[2], ["Team", "Team member name", "Link"]);
  assert.equal(linkOnlyRows[3][2], `=HYPERLINK("${driveUrl}","Open")`, "link-only col emits Open");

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
  assert.equal(soloTen.metrics.formatOps, oneTeamOps, "O(1) RangeList borders across 10 teams");
  const thickFrames = soloTen
    .view("Print - Team list")
    .borders.filter((b) => b.style === "SOLID_THICK");
  assert.equal(thickFrames.length, 10);
  assert.deepEqual(
    thickFrames.map((b) => [b.r, b.c, b.nr, b.nc]),
    Array.from({ length: 10 }, (_, i) => [4 + i, 1, 1, 4]),
  );
});

test(
  "PDF export: flushes before fetch, replaces duplicate PDFs per form, and " +
    "returns null on refusal",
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
    let url = "";
    let flushedBeforeFetch = 0;
    w.fetch = (u, opts) => {
      url = u;
      flushedBeforeFetch = w.flushCount;
      assert.equal(opts.headers.Authorization, "Bearer test-token");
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
    assert.ok(first.pdfUrl.startsWith("https://drive.google.com/file/d/"));
    assert.ok(url.includes("format=pdf") && url.includes("fitw=true"));
    assert.equal(flushedBeforeFetch, 1, "SpreadsheetApp.flush ran before UrlFetchApp.fetch");

    const second = w.admin({
      action: "admin.print.reservations",
      slug: w.form.slug,
      dayId: "week-11-sunday",
    });
    assert.equal(flushedBeforeFetch, 2);
    assert.notEqual(first.pdfUrl, second.pdfUrl);

    const pdfName = `${w.form.slug} - Week 11 - Sunday.pdf`;
    const active = () =>
      [...w.drive.files.entries()].filter(
        ([id, f]) => f.name === pdfName && !w.drive.trashed.has(id),
      );
    const trashed = () =>
      [...w.drive.files.entries()].filter(
        ([id, f]) => f.name === pdfName && w.drive.trashed.has(id),
      );
    assert.equal(active().length, 1);
    assert.equal(trashed().length, 1);

    // Printing another form with the same day label leaves the first PDF active.
    const other = w.admin({
      action: "admin.forms.create",
      type: "reservation",
      title: "Other Seminar",
      term: "Fall 2027",
    }).form;
    w.admin({ action: "admin.forms.update", id: other.id, patch: { status: "open", slots } });
    assert.ok(
      w
        .admin({ action: "admin.print.reservations", slug: other.slug, dayId: "week-11-sunday" })
        .pdfUrl.startsWith("https://drive.google.com/file/d/"),
    );
    assert.equal(active().length, 1);

    // Refused/null fetch yields null pdfUrl without failing the sheet build.
    w.fetch = () => ({ getResponseCode: () => 403, getBlob: () => null });
    assert.equal(
      w.admin({ action: "admin.print.reservations", slug: w.form.slug, dayId: "week-11-sunday" })
        .pdfUrl,
      null,
    );
    w.fetch = null;
    const none = w.admin({
      action: "admin.print.reservations",
      slug: w.form.slug,
      dayId: "week-11-sunday",
    });
    assert.deepEqual([none.pdfUrl, none.count], [null, 1]);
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

test(
  "Print styling & columns: cohesive sage/parchment team colors, emoji-safe " +
    "titles, auto widths, optional columns, and xlsxUrl",
  () => {
    const w = boot("reservation", { slots, title: "📅 Seminar 🚀 Booking" });
    const full = w.admin({ action: "admin.forms.get", id: w.form.id }).form;
    w.admin({
      action: "admin.forms.update",
      id: w.form.id,
      patch: {
        title: "📅 Seminar 🚀 Booking",
        fields: full.fields.map((f) => (f.role === "members" ? { ...f, enabled: true } : f)),
      },
    });
    const mate = (name, code, section) => ({
      name,
      phone: "01112345678",
      code,
      level: "صفر / الأولى",
      curriculum: "2020",
      section,
    });
    w.api({
      action: "submit",
      slug: w.form.slug,
      data: person({
        leader_code: "4230101",
        section: "4C-TH1",
        title: "Alpha",
        slot: { day: "week-11-sunday", time: "12:30 - 12:50" },
        members: [mate("سارة خالد حسن علي", "4230102", "4C-TH2")],
      }),
    });
    w.api({
      action: "submit",
      slug: w.form.slug,
      data: person({
        leader_code: "4230201",
        section: "4C-TH3",
        title: "Beta",
        slot: { day: "week-11-sunday", time: "12:55 - 13:15" },
        members: [mate("مريم طارق حسن علي", "4230202", "4C-TH4")],
      }),
    });

    const marks = w.admin({
      action: "admin.print.marks",
      slug: w.form.slug,
      columns: ["time", "name", "code", "section", "title"],
    });
    assert.match(marks.xlsxUrl, /\/export\?format=xlsx&gid=\d+$/);
    const ms = w.view(marks.sheetName);
    const rows = ms.rows();
    assert.equal(rows[0][0].includes("📅") || rows[0][0].includes("🚀"), false);
    assert.ok(rows[0][0].includes("Seminar Booking"), "emoji stripped without corrupting text");
    assert.ok(rows[3][1].includes("★"), "leader star preserved");
    assert.deepEqual(rows[2], [
      "Time",
      "Team member name",
      "Code",
      "Section",
      "Team / 10",
      "Individual / 10",
      "Total / 20",
      "Project",
    ]);
    assert.equal(rows[3][3], "4C-TH1");
    assert.equal(rows[4][3], "4C-TH2");
    assert.equal(ms.backgrounds.get("3,1"), "#2E5E58", "deep teal header row");
    // Team 0 (sage): merged Time/Team/Project use #DCEAE4; member rows alternate #EEF5F1/#FFFFFF.
    assert.equal(ms.backgrounds.get("4,1"), "#DCEAE4", "team 0 merged Time uses sage");
    assert.equal(ms.backgrounds.get("4,5"), "#DCEAE4", "team 0 merged Team mark uses sage");
    assert.equal(ms.backgrounds.get("4,8"), "#DCEAE4", "team 0 merged Project uses sage");
    assert.equal(ms.backgrounds.get("4,2"), "#EEF5F1", "team 0 row 0 uses soft sage");
    assert.equal(ms.backgrounds.get("5,2"), "#FFFFFF", "team 0 row 1 uses crisp white");
    // Team 1 (parchment): merged cells use #EFE3C8; member rows alternate #F9F3E5/#FFFFFF.
    assert.equal(ms.backgrounds.get("6,1"), "#EFE3C8", "team 1 merged Time uses parchment");
    assert.equal(ms.backgrounds.get("6,8"), "#EFE3C8", "team 1 merged Project uses parchment");
    assert.equal(ms.backgrounds.get("6,2"), "#F9F3E5", "team 1 row 0 uses pale parchment");
    assert.equal(ms.backgrounds.get("7,2"), "#FFFFFF", "team 1 row 1 uses crisp white");
    assert.ok(ms.widths.get(6) >= 120, "Individual / 10 auto width fits full header");

    // Team list respects optional columns (section + phone) and returns xlsxUrl.
    const tw = boot("team_registration");
    tw.api({
      action: "submit",
      slug: tw.form.slug,
      data: person({
        title: "Bridge",
        section: "4C-TH1",
        members: [mate("سارة خالد حسن علي", "4230302", "4C-TH2")],
      }),
    });
    const tl = tw.admin({
      action: "admin.print.teamList",
      slug: tw.form.slug,
      columns: ["team", "name", "section", "code", "phone", "title"],
    });
    assert.match(tl.xlsxUrl, /\/export\?format=xlsx&gid=\d+$/);
    const ts = tw.view(tl.sheetName);
    assert.deepEqual(ts.rows()[2], [
      "Team",
      "Team member name",
      "Code",
      "Section",
      "Phone",
      "Project",
    ]);
    assert.equal(ts.backgrounds.get("3,1"), "#2E5E58");
    assert.equal(ts.backgrounds.get("4,1"), "#DCEAE4", "team 0 merged Team cell uses sage");
    assert.equal(ts.backgrounds.get("4,6"), "#DCEAE4", "team 0 merged Project cell uses sage");
  },
);

test(
  "Print reservations: dayId 'all' builds All Bookings overview with day " +
    "group tints, optional columns, and xlsxUrl",
  () => {
    const twoDays = {
      days: [
        {
          label: "Week 11 - Sunday",
          date: "2027-11-14",
          times: ["12:30 - 12:50", "12:55 - 13:15"],
        },
        { label: "Week 11 - Tuesday", date: "2027-11-16", times: ["12:30 - 12:50"] },
      ],
      capacity: 1,
    };
    const w = boot("reservation", { slots: twoDays });
    w.api({
      action: "submit",
      slug: w.form.slug,
      data: person({
        leader_code: "4230401",
        section: "4C-TH1",
        title: "Sun A",
        slot: { day: "week-11-sunday", time: "12:30 - 12:50" },
      }),
    });
    w.api({
      action: "submit",
      slug: w.form.slug,
      data: person({
        leader_code: "4230402",
        section: "4C-TH2",
        title: "Tue B",
        slot: { day: "week-11-tuesday", time: "12:30 - 12:50" },
      }),
    });

    const all = w.admin({
      action: "admin.print.reservations",
      slug: w.form.slug,
      dayId: "all",
      includeEmpty: false,
      columns: ["time", "name", "code", "section", "title"],
    });
    assert.equal(all.sheetName, "Print - All Bookings");
    assert.equal(all.count, 2);
    assert.match(all.xlsxUrl, /\/export\?format=xlsx&gid=\d+$/);
    const sh = w.view(all.sheetName);
    const rows = sh.rows();
    assert.deepEqual(rows[2], ["Day", "Time", "Team leader", "Code", "Section", "Project"]);
    assert.equal(rows[3][0], "Week 11 - Sunday (2027-11-14)");
    assert.equal(rows[3][4], "4C-TH1");
    assert.equal(rows[4][0], "Week 11 - Tuesday (2027-11-16)");
    assert.equal(sh.backgrounds.get("4,1"), "#DCEAE4", "day 0 Day col uses sage merged tint");
    assert.equal(sh.backgrounds.get("4,2"), "#EEF5F1", "day 0 data cols use sage row tint");
    assert.equal(sh.backgrounds.get("5,1"), "#EFE3C8", "day 1 Day col uses parchment merged tint");
    assert.equal(sh.backgrounds.get("5,2"), "#F9F3E5", "day 1 data cols use parchment row tint");
    assert.equal(w.ctx.PrintLayout.cleanTitle("📅  (2027-11-14)"), "2027-11-14");
    assert.equal(w.ctx.PrintLayout.cleanTitle("Seminar  (📅)"), "Seminar");

    const allEmpty = w.admin({
      action: "admin.print.reservations",
      slug: w.form.slug,
      dayId: "all",
      includeEmpty: true,
    });
    assert.equal(allEmpty.count, 3, "includeEmpty includes unbooked slots across all days");
  },
);
