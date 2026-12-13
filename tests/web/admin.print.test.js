const test = require("node:test");
const assert = require("node:assert/strict");
const { settle } = require("../harness/dom.js");
const { boot, openAdmin, person, member, submit } = require("../harness/admin-page.js");

test("Print: the day sheet modal prints the booking form it is on", async () => {
  const w = boot();
  const f = w.admin({
    action: "admin.forms.create",
    type: "reservation",
    title: "Seminar",
    term: "Fall 2027",
  }).form;
  w.admin({
    action: "admin.forms.update",
    id: f.id,
    patch: {
      slots: {
        days: [{ label: "Sunday", date: "2027-11-14", times: ["12:30 - 12:50"] }],
        capacity: 1,
      },
    },
  });
  const p = await openAdmin(w, `#/f/${f.slug}`);
  p.click('[name="export-day-sheet"]');
  await settle(4);
  assert.ok(p.$("dialog[open]").textContent.includes("Create day sheet"));
  p.click('[name="printDay"]');
  await settle(12);
  assert.ok(p.text().includes("Ready to print"), p.text().slice(-200));
  assert.ok(p.$('.dialog a[href*="#gid="]'), "with a link to the print tab");
});

test("Print: the team list menu action prints the team form it is on", async () => {
  const w = boot();
  const f = w.make("team_registration", "Projects");
  const p = await openAdmin(w, `#/f/${f.slug}`);
  p.click('[name="export-team-sheet"]');
  await settle(12);
  assert.ok(p.text().includes("Ready to print"), p.text().slice(-200));
});

test("Print: admin Print / PDF and Ctrl+P build the shared A4 print sheet", async () => {
  const w = boot();
  const f = w.make("team_registration", "Projects");
  submit(
    w,
    f,
    person({
      title: "Bridge Monitor",
      members: [member("سارة خالد حسن علي", "4230002")],
    }),
  );
  const p = await openAdmin(w, `#/f/${f.slug}`);
  let printedTimes = 0;
  p.win.print = () => {
    printedTimes++;
  };
  p.click('[name="print-page"]');
  assert.equal(printedTimes, 1);
  const sheet = p.$(".print-sheet");
  assert.ok(sheet, "admin builds shared A4 .print-sheet");
  assert.equal(sheet.querySelector("h1").textContent, "Projects");
  assert.ok(sheet.textContent.includes("Bridge Monitor"));
  assert.ok(sheet.textContent.includes("1 team"));
  p.win.dispatchEvent(new p.win.Event("afterprint"));
  assert.equal(p.$(".print-sheet"), null, "afterprint removes temporary sheet");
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
    p.click('[name="print-page"]');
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
