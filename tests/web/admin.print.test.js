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
