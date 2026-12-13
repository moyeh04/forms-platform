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

test("Menu: print dialogs list the right forms and days and escape titles", () => {
  const w = boot("reservation", { slots });
  w.admin({
    action: "admin.forms.create",
    type: "team_registration",
    title: "A <b>team</b> form",
    term: "",
  });
  const opts = w.call("menuPrintOptions", "reservations");
  assert.equal(opts.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(opts[0].days)), [
    { id: "week-11-sunday", label: "Week 11 - Sunday" },
  ]);
  const teams = w.call("menuPrintOptions", "teams");
  assert.equal(teams.length, 1);
  const html = w.call("PrintDialog.printDialogHtml", "teams");
  assert.ok(html.includes("A &lt;b&gt;team&lt;/b&gt; form"));
  assert.equal(html.includes("<b>team</b>"), false);
  assert.equal(html.includes("innerHTML"), false, "dialog script builds DOM without innerHTML");
  const injected = w.call("PrintDialog.printDialogHtml", "</script><img onerror=1>");
  assert.equal(injected.includes("</script><img"), false, "kind JSON escapes <");
});

test("Menu: menuPrint creates the tab from the dialog call", () => {
  const w = boot("reservation", { slots });
  w.api({
    action: "submit",
    slug: w.form.slug,
    data: person({
      title: "First",
      slot: { day: "week-11-sunday", time: "12:30 - 12:50" },
    }),
  });
  const r = w.call("menuPrint", "reservations", w.form.slug, "week-11-sunday", false);
  assert.equal(r.count, 1);

  const markOpts = w.call("menuPrintOptions", "marks");
  assert.equal(markOpts.length, 1);
  assert.equal(markOpts[0].slug, w.form.slug);
  const mr = w.call("menuPrint", "marks", w.form.slug, "", false);
  assert.equal(mr.sheetName, "Print - Marks");
  assert.equal(mr.count, 1);

  w.admin({ action: "admin.forms.update", id: w.form.id, patch: { marks: { enabled: false } } });
  assert.equal(w.call("menuPrintOptions", "marks").length, 0, "disabled marks form omitted");
});

test("Menu: menuRebuildViews marks all forms dirty and books continuation on budget expiry", () => {
  const w = boot("reservation", { slots });
  const second = w.admin({
    action: "admin.forms.create",
    type: "team_registration",
    title: "Second Form",
    term: "Fall 2027",
  }).form;
  const alerts = [];
  w.ctx.SpreadsheetApp.getUi = () => ({
    ButtonSet: { OK: "OK" },
    alert: (title, body) => alerts.push({ title, body }),
  });

  // Advance clock past the 240s budget after the first form finishes.
  const layout = w.ctx.SheetViewsLayout;
  const realStyle = layout.styleFormTabs;
  let styled = 0;
  layout.styleFormTabs = (ss) => {
    styled++;
    const out = realStyle(ss);
    if (styled === 1) w.setNow(w.nowMs + 250 * 1000);
    return out;
  };
  w.call("menuRebuildViews");
  layout.styleFormTabs = realStyle;

  assert.equal(styled, 1, "stopped after budget expired");
  assert.equal(w.triggers.length, 1, "booked continuation trigger for remaining forms");
  assert.match(alerts[0].body, /1 form\(s\) updated; the rest will finish automatically/);

  // Running the booked continuation finishes the second form.
  w.runTriggers();
  assert.equal(w.triggers.length, 0);
  assert.ok(w.sheet(second.sheetId, "Team Members List"));
});
