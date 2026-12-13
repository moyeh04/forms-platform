const test = require("node:test");
const assert = require("node:assert/strict");
const { openPage, helpers, settle } = require("../harness/dom.js");
const { ID, boot, person, member, submit } = require("../harness/admin-page.js");

const slots = {
  days: [
    { label: "Week 11 - Sunday", date: "2027-11-14", times: ["12:30 - 12:50"] },
    { label: "Week 11 - Tuesday", date: "2027-11-16", times: ["12:30 - 12:50"] },
  ],
  capacity: 1,
};

function link(w, body) {
  return w.admin({
    action: "admin.clients.create",
    name: "Instructor 1",
    forms: ["*"],
    withKey: false,
    ...body,
  }).token;
}

async function printed(w, token, slug, before) {
  const dom = await openPage("viewer.html", w, {
    query: `?t=${token}&f=${slug}`,
  });
  const win = dom.window;
  await win.App.viewer.start();
  await settle(10);
  const p = { win, ...helpers(win) };
  if (before) await before(p);
  let printedTimes = 0;
  win.print = () => {
    printedTimes++;
  };
  p.click('[name="print"]');
  assert.equal(printedTimes, 1);
  return p.$(".print-sheet");
}

test("Print: a team form prints a sheet of teams, not the page", async () => {
  const w = boot();
  const f = w.make("team_registration", "Projects");
  submit(
    w,
    f,
    person({
      title: "Project 1",
      members: [member("سارة خالد حسن علي", "4230002")],
    }),
  );
  const sheet = await printed(w, link(w, { hiddenColumns: ["phone"] }), f.slug);
  assert.equal(sheet.querySelector("h1").textContent, "Projects");
  assert.ok(sheet.textContent.includes("1 team"));
  assert.ok(sheet.textContent.includes("Printed "));
  assert.equal(sheet.querySelector("input, select, button"), null);
  assert.deepEqual(
    [...sheet.querySelectorAll("thead th")].map((t) => t.textContent),
    ["Team", "#", "Name", "Section", "Code"],
    "a hidden column is not printed",
  );
  const team = sheet.querySelector("tbody");
  assert.equal(team.querySelectorAll("tr").length, 2);
  assert.ok(team.querySelector("th").textContent.includes("Project 1"));
  assert.ok(team.textContent.includes("Leader"));
});

test("Print: a booking form prints the days it shows", async () => {
  const w = boot();
  const f = w.make("reservation", "Seminar", { slots });
  for (const [code, day] of [
    ["4230001", "week-11-sunday"],
    ["4230002", "week-11-tuesday"],
  ]) {
    w.api({
      action: "submit",
      slug: f.slug,
      data: person({
        leader_code: code,
        title: "Project 1",
        slot: { day, time: "12:30 - 12:50" },
      }),
    });
  }
  const sheet = await printed(w, link(w), f.slug, async (p) => {
    p.click('[data-mode="all"]');
    await settle(8);
  });
  assert.ok(sheet.textContent.includes("All days · 2 bookings"));
  assert.deepEqual(
    [...sheet.querySelectorAll("h2")].map((x) => x.firstChild.textContent),
    ["Week 11 - Sunday (2027-11-14)", "Week 11 - Tuesday (2027-11-16)"],
  );
});

test(
  "Print: registrations print each review " + "step as words and the timetable as a link",
  async () => {
    const w = boot();
    const f = w.make("whatsapp_registration", "Groups");
    const url = `https://drive.google.com/file/d/${ID("s")}/view`;
    w.api({
      action: "submit",
      slug: f.slug,
      data: {
        email: "a@b.com",
        name: "أحمد محمد محمود أحمد",
        phone: "01012345678",
        code: "4230999",
        level: "صفر / الأولى",
        major: "حاسبات",
        group: "A",
        section: "21",
        schedule: url,
      },
    });
    const sheet = await printed(w, link(w, { canReview: true }), f.slug);
    assert.ok(sheet.textContent.includes("1 registration"));
    assert.equal(sheet.querySelector("select"), null, "no review controls");
    assert.ok(sheet.querySelector(".review").textContent.includes(": Pending"));
    assert.equal(sheet.querySelector("a").getAttribute("href"), url);
  },
);

test(
  "Print: guards against double preparePrint on beforeprint and removes " +
    "print sheet on afterprint",
  async (t) => {
    const w = boot();
    const f = w.make("team_registration", "Projects");
    submit(w, f, person({ title: "Project 1", members: [] }));
    const dom = await openPage("viewer.html", w, { query: `?t=${link(w)}&f=${f.slug}` });
    t.after(() => dom.window.close());
    const win = dom.window;
    await win.App.viewer.start();
    await settle(10);
    const p = helpers(win);
    let sheetBefore = null;
    win.print = () => {
      sheetBefore = p.$(".print-sheet");
      win.dispatchEvent(new win.Event("beforeprint"));
      assert.equal(p.$(".print-sheet"), sheetBefore, "beforeprint reuses prepared sheet");
    };
    p.click('[name="print"]');
    assert.ok(sheetBefore, "print sheet built before window.print");
    win.dispatchEvent(new win.Event("afterprint"));
    assert.equal(p.$(".print-sheet"), null, "afterprint removes temporary print sheet");
  },
);

test(
  "Print: resets prepared state on search or view changes " + "when browser omits afterprint",
  async (t) => {
    const w = boot();
    const f = w.make("team_registration", "Projects");
    submit(w, f, person({ leader_code: "4230001", title: "Project 1", members: [] }));
    submit(w, f, person({ leader_code: "4230002", title: "Project 2", members: [] }));
    const dom = await openPage("viewer.html", w, { query: `?t=${link(w)}&f=${f.slug}` });
    t.after(() => dom.window.close());
    const win = dom.window;
    await win.App.viewer.start();
    await settle(10);
    const p = helpers(win);
    win.print = () => {};

    // Print once without dispatching afterprint.
    p.click('[name="print"]');
    assert.ok(p.$(".print-sheet").textContent.includes("2 teams"));

    // Filter the list: stale print sheet is reset so next beforeprint reflects the new filter.
    p.type('[name="search"]', "Project 2");
    assert.equal(p.$(".print-sheet"), null, "search update clears stale prepared sheet");
    win.dispatchEvent(new win.Event("beforeprint"));
    assert.ok(p.$(".print-sheet").textContent.includes("1 team"));
    assert.ok(p.$(".print-sheet").textContent.includes("Project 2"));
    assert.equal(p.$(".print-sheet").textContent.includes("Project 1"), false);
  },
);

test(
  "Print: marks table keeps tr.first dividers, BiDi star outside bdi, clickable links, " +
    "and respects hidden columns",
  async () => {
    const w = boot();
    const f = w.make("reservation", "Seminar", {
      slots,
      marks: { team: 10, individual: 10 },
    });
    const projUrl = `https://drive.google.com/file/d/${ID("p")}/view`;
    w.api({
      action: "submit",
      slug: f.slug,
      data: person({
        leader_code: "4230001",
        title: "Smart Grid",
        link: projUrl,
        slot: { day: "week-11-sunday", time: "12:30 - 12:50" },
        members: [member("سارة خالد حسن علي", "4230002")],
      }),
    });
    const fullSheet = await printed(w, link(w), f.slug, async (p) => {
      p.click('[data-mode="all"]');
      await settle(8);
    });
    const marksTbl = fullSheet.querySelector(".marks-print");
    assert.ok(marksTbl, "marks table printed when Show marks is on");
    assert.ok(marksTbl.querySelector("tbody.keep > tr.first"), "first member row carries tr.first");
    const bdi = marksTbl.querySelector("td.nm bdi");
    assert.ok(bdi, "member name isolated in bdi");
    assert.equal(bdi.textContent.includes("★"), false, "leader star sits outside bdi");
    assert.ok(marksTbl.querySelector("td.nm .lead").textContent.includes("★"));

    // Hiding code and title hides those columns in the marks table too; hiding mark omits it.
    const privSheet = await printed(
      w,
      link(w, { hiddenColumns: ["code", "title"] }),
      f.slug,
      async (p) => {
        p.click('[data-mode="all"]');
        await settle(8);
      },
    );
    const privHeads = new Set(
      [...privSheet.querySelectorAll(".marks-print thead th")].map((th) => th.textContent),
    );
    assert.equal(privHeads.has("Code"), false, "hidden Code omitted from marks print");
    assert.equal(privHeads.has("Project"), false, "hidden Project omitted from marks print");

    const noMarksSheet = await printed(
      w,
      link(w, { hiddenColumns: ["mark"] }),
      f.slug,
      async (p) => {
        p.click('[data-mode="all"]');
        await settle(8);
      },
    );
    assert.equal(noMarksSheet.querySelector(".marks-print"), null, "hidden mark omits marks table");
  },
);

test(
  "Print: auto-switches to landscape (.is-landscape) for wide tables " + "or 4+ criteria",
  async (t) => {
    const w = boot();
    const f = w.make("reservation", "Seminar", { slots });
    const dom = await openPage("viewer.html", w, { query: `?t=${link(w)}&f=${f.slug}` });
    t.after(() => dom.window.close());
    const win = dom.window;
    win.App.printSheet.register(() => ({
      form: { title: "Wide Rubric", type: "reservation", term: "Fall 2027" },
      kind: "reservation",
      columns: [
        { id: "time", label: "Time" },
        { id: "name", label: "Leader" },
        { id: "title", label: "Project" },
        { id: "mark", label: "Mark" },
      ],
      items: [
        {
          dayId: "d1",
          dayLabel: "Sunday",
          date: "2027-11-14",
          time: "12:30 - 12:50",
          name: "أحمد محمد محمود أحمد",
          title: "Solar Tracker",
          titleLink: "https://drive.google.com/file/d/abc/view",
          mark: {
            criteria: [
              { id: "c1", name: "Demo", scope: "team", max: 5 },
              { id: "c2", name: "Design", scope: "team", max: 5 },
              { id: "c3", name: "Code", scope: "individual", max: 5 },
              { id: "c4", name: "Q&A", scope: "individual", max: 5 },
            ],
            totalMax: 20,
            teamValues: { c1: 4, c2: 5 },
            members: [
              {
                name: "أحمد محمد محمود أحمد",
                code: "4230001",
                leader: true,
                values: { c3: 5, c4: 4 },
                total: 18,
              },
            ],
          },
        },
      ],
      viewText: "All days",
      query: "",
      showMarks: true,
    }));
    win.App.printSheet.prepare();
    const sheet = win.document.querySelector(".print-sheet");
    assert.ok(sheet.classList.contains("is-landscape"), "4+ criteria switches to landscape");
    const projLink = sheet.querySelector(
      ".marks-print a[href='https://drive.google.com/file/d/abc/view']",
    );
    assert.ok(projLink, "marks table keeps clickable project link");
    assert.equal(projLink.textContent, "Solar Tracker");
  },
);

test("Print: custom criteria print dynamically, follow Show marks, and hide off", async () => {
  const w = boot();
  const f = w.make("reservation", "Booking Form 1", {
    slots,
    marks: {
      enabled: true,
      criteria: [
        { id: "c1", name: "Demo", scope: "team", max: 5 },
        { id: "c2", name: "Design", scope: "team", max: 5 },
        { id: "c3", name: "Code", scope: "individual", max: 5 },
        { id: "c4", name: "Q&A", scope: "individual", max: 5 },
      ],
    },
  });
  const sub = w.api({
    action: "submit",
    slug: f.slug,
    data: person({
      leader_code: "4230001",
      title: "Project 1",
      slot: { day: "week-11-sunday", time: "12:30 - 12:50" },
      members: [member("سارة خالد حسن علي", "4230002")],
    }),
  });
  w.admin({
    action: "admin.marks.save",
    slug: f.slug,
    submissionId: sub.id,
    team: { c1: 4, c2: 5 },
    members: { 4230001: { c3: 5, c4: 4 }, 4230002: { c3: 4, c4: 5 } },
  });

  const tok = link(w);
  const sheetOn = await printed(w, tok, f.slug, async (p) => {
    p.click('[data-mode="all"]');
    await settle(6);
  });
  assert.ok(sheetOn.classList.contains("is-landscape"), "4+ criteria prints landscape on viewer");
  const heads = new Set(
    [...sheetOn.querySelectorAll(".marks-print thead th")].map((th) => th.textContent),
  );
  assert.ok(heads.has("Demo / 5"));
  assert.ok(heads.has("Q&A / 5"));
  assert.ok(heads.has("Total / 20"));

  // Toggling Show marks off omits the printed marks table.
  const sheetHid = await printed(w, tok, f.slug, async (p) => {
    p.click('[data-mode="all"]');
    await settle(6);
    p.click('[name="show-marks"]');
  });
  assert.equal(sheetHid.querySelector(".marks-print"), null, "Show marks off hides marks print");

  // Disabling marks on the form omits the printed marks table even when preference is on.
  w.admin({ action: "admin.forms.update", id: f.id, patch: { marks: { enabled: false } } });
  const sheetOff = await printed(w, tok, f.slug, async (p) => {
    p.win.App.marks.setShown(true);
    p.click('[data-mode="all"]');
    await settle(6);
  });
  assert.equal(sheetOff.querySelector(".marks-print"), null, "disabled marks omits marks print");
});
