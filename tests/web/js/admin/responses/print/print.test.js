const test = require("node:test");
const assert = require("node:assert/strict");
const { settle } = require("../../../../../harness/dom.js");
const { boot, openAdmin, person, member, submit } = require("../../../../../harness/admin-page.js");

test("Print: exports day sheets, team list sheets, and builds shared A4 print sheet", async () => {
  const w = boot();
  const resForm = w.make("reservation", "Seminar", {
    slots: {
      days: [{ label: "Sunday", date: "2027-11-14", times: ["12:30 - 12:50"] }],
      capacity: 1,
    },
  });
  const pr = await openAdmin(w, `#/f/${resForm.slug}`);
  pr.click('[name="export-day-sheet"]');
  await settle(4);
  assert.ok(pr.$("dialog[open]").textContent.includes("Create day sheet"));
  pr.click('[name="printDay"]');
  await settle(12);
  assert.equal(pr.$$("dialog[open]").length, 1, "Create day sheet closes before Ready to print");
  assert.ok(pr.text().includes("Ready to print"));
  assert.ok(pr.$('.dialog a[href*="#gid="]'));
  assert.ok(pr.$('.dialog a[href*="format=xlsx"]'), "Ready to print shows Download Excel link");

  const teams = w.make("team_registration", "Projects");
  const driveId = "a".repeat(33);
  w.drive.folders.set(driveId, { name: "Ahmed_Bridge_CS" });
  const driveUrl = "https://drive.google.com/drive/folders/" + driveId;
  submit(
    w,
    teams,
    person({
      title: "Bridge Monitor",
      link: driveUrl,
      members: [member("سارة خالد حسن علي", "4230002")],
    }),
  );
  const pt = await openAdmin(w, `#/f/${teams.slug}`);
  pt.click('[name="export-team-sheet"]');
  await settle(12);
  assert.ok(pt.text().includes("Ready to print"));
  assert.ok(pt.$('.dialog a[href*="format=xlsx"]'));
  pt.click("dialog[open] .dialog-close");

  let printedTimes = 0;
  pt.win.print = () => {
    printedTimes++;
  };
  pt.click('[name="print-page"]');
  assert.ok(pt.$("dialog.print-dialog[open]"), "Print / Export opens Unified Print Studio");
  // Unchecking Link drops anchor; Link alone adds Link col; no Team keeps Project.
  const linkBox = pt.$('dialog.print-dialog [name="print-col"][value="link"]');
  linkBox.checked = false;
  pt.fire(linkBox, "change");
  pt.click('[name="studio-print"]');
  assert.equal(printedTimes, 1);
  const sheet = pt.$(".print-sheet");
  assert.equal(sheet.querySelector("h1").textContent, "Projects");
  assert.ok(sheet.textContent.includes("Bridge Monitor") && sheet.textContent.includes("1 team"));
  assert.equal(sheet.querySelector("a"), null, "unchecking Link omits Drive anchor");
  pt.win.dispatchEvent(new pt.win.Event("afterprint"));
  assert.equal(pt.$(".print-sheet"), null, "afterprint removes temporary sheet");

  pt.click('[name="print-page"]');
  const linkBox2 = pt.$('dialog.print-dialog [name="print-col"][value="link"]');
  const titleBox = pt.$('dialog.print-dialog [name="print-col"][value="title"]');
  linkBox2.checked = true;
  pt.fire(linkBox2, "change");
  titleBox.checked = false;
  pt.fire(titleBox, "change");
  pt.click('[name="studio-print"]');
  const linkSheet = pt.$(".print-sheet");
  assert.ok(
    [...linkSheet.querySelectorAll("thead th")].some((th) => th.textContent === "Link"),
    "checking Link without Project emits Link column",
  );
  assert.equal(linkSheet.querySelector("a")?.getAttribute("href"), driveUrl);
  pt.win.dispatchEvent(new pt.win.Event("afterprint"));

  pt.click('[name="print-page"]');
  const teamBox = pt.$('dialog.print-dialog [name="print-col"][value="team"]');
  const titleBox2 = pt.$('dialog.print-dialog [name="print-col"][value="title"]');
  teamBox.checked = false;
  pt.fire(teamBox, "change");
  titleBox2.checked = true;
  pt.fire(titleBox2, "change");
  pt.click('[name="studio-print"]');
  const noTeamSheet = pt.$(".print-sheet");
  assert.ok(
    [...noTeamSheet.querySelectorAll("thead th")].some((th) => th.textContent === "Project"),
    "unchecking Team still renders Project column",
  );
  pt.win.dispatchEvent(new pt.win.Event("afterprint"));
});

test(
  "Print: admin A4 booking print preserves overnight next-day dates, strips " +
    "unsafe links, and clears print PII on logout",
  async () => {
    const w = boot();
    const f = w.make("reservation", "Late Seminar", {
      slots: {
        format: "24h",
        dayCutoff: 2,
        days: [
          {
            id: "sun-14",
            label: "Sunday 14 Nov",
            date: "2027-11-14",
            times: ["23:30 - 00:00", "00:30 - 01:00"],
            overnightTimes: ["00:30 - 01:00"],
          },
        ],
        capacity: 1,
      },
    });
    w.api({
      action: "submit",
      slug: f.slug,
      data: person({
        leader_code: "4230011",
        title: "Midnight Build",
        slot: { day: "sun-14", time: "00:30 - 01:00" },
      }),
    });
    const p = await openAdmin(w, `#/f/${f.slug}`);
    p.win.print = () => {};
    p.click('[name="print-menu-browser"]');
    const sheet = p.$(".print-sheet");
    assert.ok(sheet, "booking print sheet rendered");
    assert.ok(
      sheet.textContent.includes("12:30 AM - 1:00 AM (2027-11-15)"),
      "post-midnight slot includes next calendar date in admin A4 print",
    );

    // Unsafe URLs never become clickable anchors; safe HTTPS URLs carry noopener noreferrer.
    const unsafeTd = p.win.App.printSheet.cell("link", "javascript:alert(1)");
    assert.equal(unsafeTd.querySelector("a"), null, "non-http(s) URL is not linked");
    const safeTd = p.win.App.printSheet.cell("link", "https://drive.google.com/file/d/abc/view");
    const safeA = safeTd.querySelector("a");
    assert.equal(safeA.getAttribute("target"), "_blank");
    assert.equal(safeA.getAttribute("rel"), "noopener noreferrer");

    // Signing out clears the registered print provider so Ctrl+P cannot leak PII.
    p.click('button[aria-label="Log out"]');
    await settle(4);
    p.win.App.printSheet.prepare();
    assert.equal(p.$(".print-sheet"), null, "print provider cleared on admin sign-out");
  },
);

test(
  "Security: CSV export neutralizes formula cells, DOM href enforces URL " +
    "allowlist, and Details view sanitizes links",
  async () => {
    const w = boot();
    const f = w.make("team_registration", "Projects");
    const p = await openAdmin(w, `#/f/${f.slug}`);
    const { h } = p.win.App.ui;
    const R = p.win.App.admin.responses;

    // CSV formula neutralization.
    assert.equal(R.csvCell("=SUM(A1:A5)"), '"\'=SUM(A1:A5)"');
    assert.equal(R.csvCell("+cmd"), '"\'+cmd"');
    assert.equal(R.csvCell("  -1+1"), '"\'  -1+1"');
    assert.equal(R.csvCell("\n=1+1"), '"\'\n=1+1"');
    assert.equal(R.csvCell("\tcmd"), '"\'\tcmd"');
    assert.equal(R.csvCell("\rcmd"), '"\'\rcmd"');
    assert.equal(R.csvCell("@SUM(A1)"), '"\'@SUM(A1)"');
    assert.equal(R.csvCell("Normal Title"), '"Normal Title"');

    // DOM h("a", { href }) scheme allowlist.
    for (const bad of [
      "javascript:alert(1)",
      "JAVASCRIPT:alert(1)",
      "java\nscript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "//evil.example/path",
    ]) {
      assert.equal(
        h("a", { href: bad }, "x").getAttribute("href"),
        null,
        `disallowed href ${JSON.stringify(bad)} must be dropped`,
      );
    }
    for (const good of [
      "https://drive.google.com/file/d/abc/view",
      "http://example.com/a",
      "tel:+201012345678",
      "mailto:a@example.com",
      "blob:https://example.com/123",
      "#/f/projects",
      "viewer.html?t=abc",
    ]) {
      assert.equal(
        h("a", { href: good }, "x").getAttribute("href"),
        good,
        `allowed href ${good} must stay intact`,
      );
    }

    // Details modal strips javascript: links from drive_link answers and inherited s.link.
    const safeUrl = "https://drive.google.com/drive/folders/" + "a".repeat(33);
    const formWithLink = {
      ...f,
      fields: [
        ...(f.fields || []),
        { id: "proj_link", type: "drive_link", label: { en: "Link", ar: "رابط" } },
      ],
    };
    R.details(
      formWithLink,
      {
        id: "s1",
        ref: "TR-1",
        created: "2027-09-01T00:00:00Z",
        status: "new",
        link: "javascript:alert(1)",
        data: { proj_link: "javascript:alert(2)" },
      },
      () => {},
    );
    const unsafeDlg = p.$("dialog[open]");
    assert.equal(unsafeDlg.querySelector("a"), null, "javascript: links render no anchors");
    unsafeDlg.close();
    unsafeDlg.remove();

    R.details(
      f,
      {
        id: "s2",
        ref: "TR-2",
        created: "2027-09-01T00:00:00Z",
        status: "new",
        link: safeUrl,
        data: {},
      },
      () => {},
    );
    const safeA = p.$("dialog[open] a");
    assert.equal(safeA.getAttribute("href"), safeUrl);
    assert.equal(safeA.getAttribute("rel"), "noopener noreferrer");
  },
);

test(
  "Print Studio: column picker, persistence, empty-column guard, marks-only " +
    "default vs overview, rowspan merges, All Bookings, and client Excel",
  async () => {
    const w = boot();
    const f = w.make("reservation", "Defense Seminar", {
      slots: {
        days: [
          {
            id: "sun",
            label: "Sunday",
            date: "2027-11-14",
            times: ["12:30 - 12:50", "13:00 - 13:20"],
          },
          { id: "tue", label: "Tuesday", date: "2027-11-16", times: ["12:30 - 12:50"] },
        ],
        capacity: 1,
      },
    });
    const full = w.admin({ action: "admin.forms.get", id: f.id }).form;
    w.admin({
      action: "admin.forms.update",
      id: f.id,
      patch: {
        fields: full.fields.map((fd) =>
          fd.role === "members" ? { ...fd, enabled: true, min: 0, max: 3 } : fd,
        ),
      },
    });
    const b1 = w.api({
      action: "submit",
      slug: f.slug,
      data: person({
        leader_code: "4230701",
        section: "4C-TH1",
        title: "Alpha Bridge",
        slot: { day: "sun", time: "12:30 - 12:50" },
        members: [
          {
            name: "سارة خالد حسن علي",
            phone: "01112345678",
            code: "4230702",
            level: "صفر / الأولى",
            curriculum: "2020",
            section: "4C-TH2",
          },
        ],
      }),
    });
    assert.equal(b1.ok, true);
    w.api({
      action: "submit",
      slug: f.slug,
      data: person({
        leader_code: "4230703",
        section: "4C-TH3",
        title: "Beta Rover",
        slot: { day: "sun", time: "13:00 - 13:20" },
        members: [],
      }),
    });

    const p = await openAdmin(w, `#/f/${f.slug}`);
    let prints = 0;
    p.win.print = () => {
      prints += 1;
    };

    // Print Studio defaults: Section checked; clearing all blocks print.
    p.click('[name="print-page"]');
    const dlg = p.$("dialog.print-dialog[open]");
    assert.ok(dlg, "Unified Print Studio opens");
    assert.equal(
      dlg.querySelector('input[name="print-col"][value="section"]').checked,
      true,
      "Section column included by default",
    );
    assert.equal(
      dlg.querySelector('input[name="print-include-overview"]').checked,
      false,
      "booking overview unchecked by default",
    );
    // Unchecking Print marks sheet hides Include booking schedule overview (Rule #1, not disabled).
    const marksBox = dlg.querySelector('input[name="print-show-marks"]');
    const overRow = dlg.querySelector('input[name="print-include-overview"]').closest("label");
    marksBox.checked = false;
    p.fire(marksBox, "change");
    assert.equal(overRow.hidden, true, "overview checkbox hidden when marks sheet is unchecked");
    marksBox.checked = true;
    p.fire(marksBox, "change");
    assert.equal(overRow.hidden, false);
    for (const box of dlg.querySelectorAll('input[name="print-col"]')) {
      if (box.checked) {
        box.checked = false;
        p.fire(box, "change");
      }
    }
    p.click('[name="studio-print"]');
    assert.equal(prints, 0, "empty column selection blocks printing");
    assert.ok(dlg.querySelector(".dialog-error").textContent.includes("at least one column"));

    // Reset defaults -> marks-only print with rowspan, team bands, and Section.
    p.click('[name="print-cols-reset"]');
    p.click('[name="studio-print"]');
    assert.equal(prints, 1);
    const sheet = p.$(".print-sheet");
    assert.equal(sheet.querySelectorAll("table").length, 1, "marks-only omits redundant overview");
    assert.ok(sheet.querySelector(".marks-print tbody.group-a"), "first team uses group-a");
    assert.ok(sheet.querySelector(".marks-print tbody.group-b"), "second team uses group-b");
    assert.ok(
      sheet.querySelector('.marks-print td[rowspan="2"]'),
      "multi-member team uses rowspan",
    );
    assert.ok(sheet.textContent.includes("4C-TH1") && sheet.textContent.includes("4C-TH2"));
    p.win.dispatchEvent(new p.win.Event("afterprint"));

    // Opt into overview + uncheck Code -> persisted without Code column.
    p.click('[name="print-page"]');
    const dlg2 = p.$("dialog.print-dialog[open]");
    const codeBox = dlg2.querySelector('input[name="print-col"][value="code"]');
    codeBox.checked = false;
    p.fire(codeBox, "change");
    const overBox = dlg2.querySelector('input[name="print-include-overview"]');
    overBox.checked = true;
    p.fire(overBox, "change");
    p.click('[name="studio-print"]');
    const sheet2 = p.$(".print-sheet");
    assert.equal(sheet2.querySelectorAll("table").length, 2, "overview + marks both rendered");
    const ths = [...sheet2.querySelectorAll(".marks-print thead th")].map((x) => x.textContent);
    assert.equal(ths.includes("Code"), false, "unchecked Code column omitted");
    p.win.dispatchEvent(new p.win.Event("afterprint"));

    // Preferences survive reopening Print Studio.
    p.click('[name="print-page"]');
    const dlg3 = p.$("dialog.print-dialog[open]");
    assert.equal(dlg3.querySelector('input[name="print-col"][value="code"]').checked, false);
    assert.equal(dlg3.querySelector('input[name="print-include-overview"]').checked, true);

    // Client-side Excel export produces a valid PK ZIP Blob with .xlsx MIME type.
    let exportedBlob = null;
    const origCreate = p.win.URL.createObjectURL;
    const origClick = p.win.HTMLAnchorElement.prototype.click;
    p.win.HTMLAnchorElement.prototype.click = () => {};
    p.win.URL.createObjectURL = (blob) => {
      exportedBlob = blob;
      return "blob:test-xlsx";
    };
    p.win.URL.revokeObjectURL = () => {};
    p.click('[name="studio-xlsx"]');
    p.win.URL.createObjectURL = origCreate;
    p.win.HTMLAnchorElement.prototype.click = origClick;
    assert.ok(exportedBlob, "Export Excel created a Blob");
    assert.equal(
      exportedBlob.type,
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    const bytes = await new Promise((res, rej) => {
      const r = new p.win.FileReader();
      r.addEventListener("load", () => res(new Uint8Array(r.result)));
      r.addEventListener("error", () => rej(r.error));
      r.readAsArrayBuffer(exportedBlob);
    });
    assert.deepEqual(Array.from(bytes.slice(0, 4)), [0x50, 0x4b, 0x03, 0x04], "valid PK ZIP");

    // Admin Google Sheet All Bookings action forwards selected columns and shows xlsxUrl.
    let lastPrintReq = null;
    const origFetch = p.win.fetch;
    p.win.fetch = async (url, opts) => {
      const body = JSON.parse(opts.body);
      if (body.action.startsWith("admin.print.")) lastPrintReq = body;
      return origFetch(url, opts);
    };
    p.click('[name="print-page"]');
    p.click('[name="studio-all-bookings"]');
    await settle(12);
    assert.equal(p.$$("dialog[open]").length, 1, "Print Studio closes before Ready to print opens");
    assert.equal(lastPrintReq.action, "admin.print.reservations");
    assert.equal(lastPrintReq.dayId, "all");
    assert.equal(lastPrintReq.columns.includes("code"), false, "selected columns forwarded");
    assert.ok(p.$('.dialog a[href*="format=xlsx"]'), "Ready to print shows Excel link");
  },
);
