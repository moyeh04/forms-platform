const test = require("node:test");
const assert = require("node:assert/strict");
const { openPage, helpers, settle } = require("../../../harness/dom.js");
const { ID, boot, person, member, submit } = require("../../../harness/admin-page.js");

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
  assert.ok(p.$("dialog.print-dialog[open]"), "Print opens Unified Print Studio");
  p.click('[name="studio-print"]');
  assert.equal(printedTimes, 1);
  return p.$(".print-sheet");
}

test(
  "Print: builds A4 print sheets for team, booking, and WhatsApp forms " +
    "respecting hidden columns",
  async () => {
    const w = boot();
    const teamForm = w.make("team_registration", "Projects");
    submit(
      w,
      teamForm,
      person({ title: "Project 1", members: [member("سارة خالد حسن علي", "4230002")] }),
    );
    const tSheet = await printed(w, link(w, { hiddenColumns: ["phone"] }), teamForm.slug);
    assert.equal(tSheet.querySelector("h1").textContent, "Projects");
    assert.ok(tSheet.textContent.includes("1 team") && tSheet.textContent.includes("Printed "));
    assert.equal(tSheet.querySelector("input, select, button"), null);
    assert.deepEqual(
      [...tSheet.querySelectorAll("thead th")].map((t) => t.textContent),
      ["Team", "#", "Name", "Section", "Code"],
    );
    assert.equal(tSheet.querySelector("tbody").querySelectorAll("tr").length, 2);
    assert.ok(tSheet.querySelector("tbody th").textContent.includes("Project 1"));

    const resForm = w.make("reservation", "Seminar", { slots });
    for (const [code, day] of [
      ["4230001", "week-11-sunday"],
      ["4230002", "week-11-tuesday"],
    ]) {
      w.api({
        action: "submit",
        slug: resForm.slug,
        data: person({
          leader_code: code,
          title: "Project 1",
          slot: { day, time: "12:30 - 12:50" },
        }),
      });
    }
    const bSheet = await printed(w, link(w), resForm.slug, async (p) => {
      p.click('[data-mode="all"]');
      await settle(8);
    });
    assert.ok(bSheet.textContent.includes("All days · 2 bookings"));
    assert.deepEqual(
      [...bSheet.querySelectorAll("h2")].map((x) => x.firstChild.textContent),
      ["Week 11 - Sunday (2027-11-14)", "Week 11 - Tuesday (2027-11-16)"],
    );

    const waForm = w.make("whatsapp_registration", "Groups");
    const url = `https://drive.google.com/file/d/${ID("s")}/view`;
    w.api({
      action: "submit",
      slug: waForm.slug,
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
    const wSheet = await printed(w, link(w, { canReview: true }), waForm.slug);
    assert.ok(wSheet.textContent.includes("1 registration"));
    assert.equal(wSheet.querySelector("select"), null);
    assert.ok(wSheet.querySelector(".review").textContent.includes(": Pending"));
    assert.equal(wSheet.querySelector("a").getAttribute("href"), url);
  },
);

test(
  "Print: guards double preparePrint on beforeprint, removes on afterprint, " +
    "and resets on search",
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

    let sheetBefore = null;
    win.print = () => {
      sheetBefore = p.$(".print-sheet");
      win.dispatchEvent(new win.Event("beforeprint"));
      assert.equal(p.$(".print-sheet"), sheetBefore, "beforeprint reuses prepared sheet");
    };
    p.click('[name="print"]');
    p.click('[name="studio-print"]');
    assert.ok(sheetBefore && sheetBefore.textContent.includes("2 teams"));
    win.dispatchEvent(new win.Event("afterprint"));
    assert.equal(p.$(".print-sheet"), null);

    // Omitting afterprint still resets prepared state when search narrows the list.
    p.click('[name="print"]');
    p.click('[name="studio-print"]');
    p.type('[name="search"]', "Project 2");
    assert.equal(p.$(".print-sheet"), null);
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
  "Print: custom criteria print dynamically in landscape at 4+ criteria with " +
    "clickable project links, follow Show marks, and hide off",
  async () => {
    const w = boot();
    const projUrl = `https://drive.google.com/file/d/${ID("p")}/view`;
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
    const form = w.admin({ action: "admin.forms.get", id: f.id }).form;
    w.admin({
      action: "admin.forms.update",
      id: f.id,
      patch: {
        fields: form.fields.concat([
          {
            id: "project_link",
            type: "drive_link",
            role: "link",
            label: { en: "Link", ar: "رابط" },
            enabled: true,
          },
        ]),
      },
    });
    const sub = w.api({
      action: "submit",
      slug: f.slug,
      data: person({
        leader_code: "4230001",
        title: "Solar Tracker",
        project_link: projUrl,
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
    assert.ok(sheetOn.classList.contains("is-landscape"));
    const heads = new Set(
      [...sheetOn.querySelectorAll(".marks-print thead th")].map((th) => th.textContent),
    );
    assert.ok(heads.has("Demo / 5") && heads.has("Q&A / 5") && heads.has("Total / 20"));
    const projLink = sheetOn.querySelector(`.marks-print a[href='${projUrl}']`);
    assert.ok(projLink && projLink.textContent === "Solar Tracker");

    const sheetHid = await printed(w, tok, f.slug, async (p) => {
      p.click('[data-mode="all"]');
      await settle(6);
      p.click('[name="show-marks"]');
    });
    assert.equal(sheetHid.querySelector(".marks-print"), null);

    w.admin({ action: "admin.forms.update", id: f.id, patch: { marks: { enabled: false } } });
    const sheetOff = await printed(w, tok, f.slug, async (p) => {
      p.win.App.marks.setShown(true);
      p.click('[data-mode="all"]');
      await settle(6);
    });
    assert.equal(sheetOff.querySelector(".marks-print"), null);
  },
);
