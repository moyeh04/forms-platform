const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld } = require("../../../harness/appsscript-mock.js");

function boot(type = "team_registration", patch = {}) {
  const w = createWorld();
  w.call("setup");
  w.call("setAdminPin", "4321");
  w.admin = (b) => w.api({ ...b, admin: { pin: "4321" } });
  const form = w.admin({
    action: "admin.forms.create",
    type,
    title: "Database Team Project",
    term: "Fall 2027",
  }).form;
  w.admin({
    action: "admin.forms.update",
    id: form.id,
    patch: { status: "open", ...patch },
  });
  w.form = form;
  w.submit = (data, extra = {}) => w.api({ action: "submit", slug: form.slug, data, ...extra });
  w.rows = () => w.sheet(form.sheetId, "Responses").rows();
  return w;
}

const sized = (d) => ({
  team_size: String((d.members || []).length + 1),
  ...d,
});
const team = (o = {}) =>
  sized({
    email: "Sara@Example.com",
    leader_name: "أحمد محمد محمود أحمد",
    leader_code: "4230999",
    phone: "+201012345678",
    major: "حاسبات",
    level: "صفر / الأولى",
    section: "4C-TH1",
    curriculum: "2020",
    members: [
      {
        name: "سارة خالد حسن علي",
        phone: "01112345678",
        code: "4230998",
        level: "صفر / الأولى",
        curriculum: "2020",
        section: "4C-TH1",
      },
    ],
    title: "Library System",
    ...o,
  });

test("Rows: a new row is written as plain text, also past the rows the sheet was made with", () => {
  const w = boot();
  w.submit(team());
  const sheet = w.sheet(w.form.sheetId, "Responses");
  assert.equal(sheet.formats.get("2,10"), "@", "the phone cell of the new row");
  // The sheet has 1000 formatted rows; the next row is beyond them.
  sheet.set(1000, 1, "filler");
  w.submit(
    team({
      leader_code: "4230777",
      members: [
        {
          name: "سارة خالد حسن علي",
          phone: "01112345678",
          code: "4230778",
          level: "صفر / الأولى",
          curriculum: "2020",
          section: "4C-TH1",
        },
      ],
    }),
  );
  assert.equal(sheet.get(1001, 10), "01012345678");
  assert.equal(sheet.formats.get("1001,10"), "@");
});

test("Rows: appendManyPlain writes a batch as plain text in one setValues call", () => {
  const w = boot();
  const ss = w.ctx.SpreadsheetApp.create("Batch");
  const sh = ss.insertSheet("Items");
  sh.getRange(1, 1, 1, 2).setValues([["phone", "code"]]);
  w.resetMetrics();

  assert.equal(w.call("Table.appendManyPlain", sh, []), 0);
  assert.equal(w.metrics.setValues, 0);

  const first = w.call("Table.appendManyPlain", sh, [
    ["01012345678", "0001"],
    ["01112345678", "0002"],
    ["01212345678", "0003"],
  ]);
  assert.equal(first, 2);
  assert.equal(w.metrics.setValues, 1, "one batched setValues for all rows");
  assert.equal(sh.formats.get("2,1"), "@");
  assert.equal(sh.formats.get("4,2"), "@");
  assert.deepEqual(sh.rows().slice(1), [
    ["01012345678", "0001"],
    ["01112345678", "0002"],
    ["01212345678", "0003"],
  ]);
  for (const dangerous of ["=SUM(A1)", "\n=1+1", "\tcmd", "\rcmd", "  +2+2", "\u00a0@SUM(A1)"]) {
    assert.equal(
      w.call("Table.safeCell", dangerous),
      "'" + dangerous,
      `safeCell neutralizes ${JSON.stringify(dangerous)}`,
    );
  }
  assert.equal(w.call("Table.safeCell", "\x01=CMD()"), "'=CMD()");
  assert.equal(w.call("Table.safeCell", "\x00\x7f+1+1"), "'+1+1");
  assert.equal(w.call("Table.safeCell", "Normal text"), "Normal text");
});
