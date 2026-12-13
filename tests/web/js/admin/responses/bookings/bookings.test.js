/**
 * End-to-end Admin booking marks tests: Setup Marks criteria builder,
 * adaptive Mark Entry dialog, marks_changed conflict recovery, single-line
 * triggers, toolbar Marks sheet export, CSV mark columns, and A4 print.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const { settle } = require("../../../../../harness/dom.js");
const { boot, openAdmin, person, member } = require("../../../../../harness/admin-page.js");

const SLOTS = {
  days: [{ id: "sun", label: "Sunday", date: "2027-11-14", times: ["12:30 - 12:50"] }],
  capacity: 2,
};

function makeBookingForm(w, patch = {}) {
  const f = w.make("reservation", "Booking Form 1", { slots: SLOTS, ...patch });
  const fields = f.fields.map((fd) =>
    fd.role === "members" ? { ...fd, enabled: true, min: 0, max: 3 } : fd,
  );
  return w.admin({ action: "admin.forms.update", id: f.id, patch: { fields } }).form;
}

function makeBooking(w, form, extra) {
  return w.api({
    action: "submit",
    slug: form.slug,
    data: person({
      leader_name: "أحمد محمد محمود علي",
      leader_code: "4230001",
      title: "Project 1",
      slot: { day: "sun", time: "12:30 - 12:50" },
      members: [member("سارة خالد حسن علي", "4230002")],
      ...extra,
    }),
  });
}

test("Setup Marks builder: add, scope, reorder, remove, limit, and warnings", async () => {
  const w = boot();
  const f = w.make("reservation", "Booking Form 1", { slots: SLOTS });
  const sub = makeBooking(w, f);
  w.admin({
    action: "admin.marks.save",
    slug: f.slug,
    submissionId: sub.id,
    team: { team: 9 },
    members: { 4230001: { individual: 8.5 } },
  });

  const p = await openAdmin(w, `#/f/${f.slug}/settings`);
  const marksPanel = [...p.$$(".panel")].find((el) => el.panelTitle === "Marks");
  assert.ok(marksPanel, "Marks panel exists on reservation Setup");
  assert.equal(marksPanel.summary(), "Total 20 · Team 10 + Individual 10 (2 criteria)");
  marksPanel.setOpen(true);

  // Add criterion focuses new name input without re-rendering untouched rows.
  const firstInput = p.$('[name="crit-name-0"]');
  p.click('[name="marks-add"]');
  assert.equal(p.$('[name="crit-name-0"]'), firstInput, "existing row node preserved on add");
  assert.equal(p.win.document.activeElement, p.$('[name="crit-name-2"]'), "focus on new name");

  // Blank name and duplicate name inline errors block save; sibling duplicate clears on input.
  p.fire(p.$('[name="crit-name-2"]'), "blur");
  assert.ok(p.$("#crit-err-name-2").textContent.includes("Enter a name"));
  p.type('[name="crit-name-2"]', "team");
  p.fire(p.$('[name="crit-name-2"]'), "blur");
  assert.ok(p.$("#crit-err-name-2").textContent.includes("unique name"));
  p.type('[name="crit-name-0"]', "Project Team");
  assert.equal(
    p.$("#crit-err-name-2").hidden,
    true,
    "editing sibling clears stale duplicate alert",
  );
  p.type('[name="crit-name-0"]', "Team");
  p.type('[name="crit-name-2"]', "Code review");
  p.type('[name="crit-max-2"]', "1001");
  p.fire(p.$('[name="crit-max-2"]'), "blur");
  assert.ok(p.$("#crit-err-max-2").textContent.includes("up to 1000"));
  assert.equal(p.$$('label [role="alert"]').length, 0, "no alert paragraph nested inside <label>");
  p.click('[name="save"]');
  await settle(4);
  assert.ok(p.$(".savebar-note").textContent.includes("Fix the highlighted mark criteria"));
  p.type('[name="crit-max-2"]', "5");

  // Scope radiogroup uses roving tabindex and supports ArrowUp/ArrowDown keyboard switching.
  const scopeBtns = p.$$(".marks-crit-row")[2].querySelectorAll(".seg-btn");
  assert.equal(scopeBtns[0].getAttribute("tabindex"), "-1");
  assert.equal(scopeBtns[1].getAttribute("tabindex"), "0");
  scopeBtns[1].dispatchEvent(
    new p.win.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
  );
  assert.equal(scopeBtns[0].getAttribute("aria-checked"), "true");
  assert.equal(scopeBtns[0].getAttribute("tabindex"), "0");
  assert.equal(scopeBtns[1].getAttribute("tabindex"), "-1");
  assert.equal(p.win.document.activeElement, scopeBtns[0]);
  scopeBtns[0].dispatchEvent(new p.win.KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
  assert.equal(scopeBtns[1].getAttribute("aria-checked"), "true");
  assert.equal(scopeBtns[1].getAttribute("tabindex"), "0");

  // Reorder up keeps focus on up button, then falls back to down at top boundary.
  p.click('[name="crit-up-2"]');
  assert.equal(p.$('[name="crit-name-1"]').value, "Code review");
  assert.equal(p.win.document.activeElement, p.$('[name="crit-up-1"]'));
  p.click('[name="crit-up-1"]');
  assert.equal(p.$('[name="crit-name-0"]').value, "Code review");
  assert.equal(p.win.document.activeElement, p.$('[name="crit-down-0"]'));

  // Impact warnings appear before save when lowering max, changing scope, or removing graded rows.
  p.type('[name="crit-max-1"]', "6");
  assert.equal(p.$('[name="marks-impact"]').hidden, false);
  assert.ok(p.$('[name="marks-impact"]').textContent.includes("marks up to 9"));
  const teamRowScopeBtns = p.$$(".marks-crit-row")[1].querySelectorAll(".seg-btn");
  teamRowScopeBtns[1].click();
  assert.ok(p.$('[name="marks-impact"]').textContent.includes("from Team to Individual"));
  teamRowScopeBtns[0].click();
  p.type('[name="crit-max-1"]', "10");

  // Reaching 12 criteria hides + Add criterion and reveals limit note.
  for (let i = 3; i < 12; i++) {
    p.click('[name="marks-add"]');
    p.type(`[name="crit-name-${i}"]`, `Crit ${i}`);
  }
  assert.equal(p.$(".marks-add-row").hidden, true, "Add criterion hidden at 12");
  assert.equal(p.$(".marks-limit-note").hidden, false, "limit note shown at 12");

  // Removing back to 1 criterion hides Remove button on the last row and moves focus.
  for (let i = 11; i >= 1; i--) p.click(`[name="crit-remove-${i}"]`);
  assert.equal(p.win.document.activeElement, p.$('[name="crit-name-0"]'));
  assert.equal(p.$('[name="crit-remove-0"]').hidden, true, "last criterion hides Remove");
  assert.ok(p.$('[name="marks-impact"]').textContent.includes('Removing "Team"'));

  // Toggle master switch off hides builder body and warns about graded bookings; toggling on keeps.
  p.click('[name="marks-enabled"]');
  assert.equal(p.$(".marks-setup-body").hidden, true);
  assert.equal(marksPanel.summary(), "Off");
  assert.ok(p.$('[name="marks-impact"]').textContent.includes("booked team already has marks"));
  p.click('[name="marks-enabled"]');
  assert.equal(p.$(".marks-setup-body").hidden, false);
});

test("Setup Marks builder: adding a new criterion saves and persists minted slug id", async () => {
  const w = boot();
  const f = w.make("reservation", "Booking Form 1", { slots: SLOTS });
  const p = await openAdmin(w, `#/f/${f.slug}/settings`);
  const marksPanel = [...p.$$(".panel")].find((el) => el.panelTitle === "Marks");
  marksPanel.setOpen(true);

  p.click('[name="marks-add"]');
  p.type('[name="crit-name-2"]', "Code review");
  p.type('[name="crit-max-2"]', "7.5");
  p.click('[name="save"]');
  await settle(10);

  const saved = w.admin({ action: "admin.forms.get", id: f.id }).form;
  assert.equal(saved.marks.criteria.length, 3, "new criterion persisted on backend");
  assert.deepEqual(saved.marks.criteria[2], {
    id: "code_review",
    name: "Code review",
    scope: "individual",
    max: 7.5,
  });

  const reloaded = await openAdmin(w, `#/f/${f.slug}/settings`);
  const reloadedPanel = [...reloaded.$$(".panel")].find((el) => el.panelTitle === "Marks");
  reloadedPanel.setOpen(true);
  assert.equal(reloaded.$$(".marks-crit-row")[2].dataset.id, "code_review");
  assert.equal(reloaded.$('[name="crit-name-2"]').value, "Code review");
  assert.equal(reloaded.$('[name="crit-max-2"]').value, "7.5");
});

test("Mark Entry dialog: live totals, keyboard flow, cell states, and 4+ cards mode", async () => {
  const w = boot();
  const f = makeBookingForm(w, {
    marks: {
      enabled: true,
      criteria: [
        { id: "demo", name: "Demo", scope: "team", max: 10 },
        { id: "qa", name: "Q&A", scope: "individual", max: 10 },
      ],
    },
  });
  makeBooking(w, f);

  const p = await openAdmin(w, `#/f/${f.slug}`);
  const openBtn = p.$('[name="marks-open"]');
  assert.equal(openBtn.textContent, "Add mark");
  assert.ok(openBtn.classList.contains("is-empty"));
  openBtn.click();
  await settle(4);

  const dlg = p.$("dialog.marks-dialog[open]");
  assert.ok(dlg, "unified marks dialog opens");
  assert.ok(dlg.querySelector(".dialog-sub").textContent.includes("2 members"));
  assert.equal(p.win.document.activeElement, p.$('[name="team-demo"]'), "focuses first empty box");

  // Invalid mark shows inline error and never opens a toast.
  p.type('[name="team-demo"]', "15");
  assert.ok(p.$("#err-team-demo").textContent.includes("10 or lower"));
  p.click('[name="marks-save"]');
  await settle(2);
  assert.ok(p.$(".dialog-error").textContent.includes("Fix the highlighted marks"));
  assert.equal(p.$$(".toast").length, 0, "no toast for mark validation errors");

  // Valid partial marks update live subtotal, Enter advances focus, Ctrl+Enter saves.
  p.type('[name="team-demo"]', "8");
  assert.ok(p.$(".marks-subtotal").textContent.includes("8 / 10"));
  p.$('[name="team-demo"]').dispatchEvent(
    new p.win.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
  );
  assert.equal(p.win.document.activeElement, p.$('[name="member-0-qa"]'));
  p.type('[name="member-0-qa"]', "9");
  assert.equal(p.$$(".mark-table .col-total")[1].textContent, "Total: 17 / 20");
  assert.equal(p.$$('dialog[open] label [role="alert"]').length, 0, "no alert inside dialog label");
  assert.equal(p.win.App.marks.toggle, undefined, "dead App.marks.toggle removed");
  dlg.dispatchEvent(
    new p.win.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true }),
  );
  await settle(10);
  assert.equal(p.$("dialog.marks-dialog[open]"), null, "Ctrl+Enter saves and closes dialog");
  assert.equal(p.$('[name="marks-open"]').textContent, "Team 8/10 · 1/2");
  assert.ok(p.$('[name="marks-open"]').classList.contains("is-partial"));

  // Fill second member with same score -> uniform single total `17/20`.
  p.click('[name="marks-open"]');
  await settle(4);
  p.type('[name="member-1-qa"]', "9");
  p.click('[name="marks-save"]');
  await settle(10);
  assert.equal(p.$('[name="marks-open"]').textContent, "17/20");
  assert.ok(p.$('[name="marks-open"]').classList.contains("is-done"));

  // Varying scores across members -> `Team 8/10 · 2/2` with `.is-done`, and p.snap stays synced.
  const tableBefore = p.$(".booking-table");
  let capturedFresh = null;
  const origCall = p.win.App.admin.call;
  p.win.App.admin.call = (action, body, opts) => {
    if (action === "admin.submissions" && opts?.onFresh) capturedFresh = opts.onFresh;
    return origCall(action, body, opts);
  };
  await p.win.App.admin.views.responses(p.$("#main"), f.slug);
  await settle(6);
  const mountedTable = p.$(".booking-table");
  assert.ok(mountedTable && mountedTable !== tableBefore);
  p.click('[name="marks-open"]');
  await settle(4);
  p.type('[name="member-1-qa"]', "7");
  p.click('[name="marks-save"]');
  await settle(10);
  assert.equal(p.$('[name="marks-open"]').textContent, "Team 8/10 · 2/2");
  assert.ok(p.$('[name="marks-open"]').classList.contains("is-done"));
  assert.equal(p.$(".booking-table"), mountedTable, "in-place mark save keeps table mounted");
  capturedFresh(w.admin({ action: "admin.submissions", slug: f.slug }));
  assert.equal(
    p.$(".booking-table"),
    mountedTable,
    "matching background SWR skips redundant repaint after in-place mark save",
  );
  p.win.App.admin.call = origCall;

  // 4+ individual criteria automatically switches to per-member cards with zero .mark-table.
  w.admin({
    action: "admin.forms.update",
    id: f.id,
    patch: {
      marks: {
        enabled: true,
        criteria: [
          { id: "c1", name: "Code", scope: "individual", max: 5 },
          { id: "c2", name: "Docs", scope: "individual", max: 5 },
          { id: "c3", name: "Tests", scope: "individual", max: 5 },
          { id: "c4", name: "Q&A", scope: "individual", max: 5 },
        ],
      },
    },
  });
  const p4 = await openAdmin(w, `#/f/${f.slug}`);
  p4.click('[name="marks-open"]');
  await settle(4);
  assert.equal(p4.$(".marks-section--team"), null, "individual-only rubric omits team section");
  assert.ok(p4.$(".marks-members.is-cards"), "4+ individual criteria uses .is-cards");
  assert.equal(p4.$(".mark-table"), null, "no duplicate .mark-table inputs in card mode");
  assert.equal(p4.$$(".marks-member-card").length, 2);
  assert.ok(p4.$(".marks-member-card.is-leader"), "leader card marked .is-leader");
  assert.ok(
    p4.$(".marks-member-card .marks-card-total .marks-total-lbl").textContent.includes("Total:"),
    "card total shows explicit Total: caption",
  );
  assert.equal(p4.$$('dialog[open] label [role="alert"]').length, 0, "no alert in card labels");
  p4.click('[name="marks-close"]');

  // Partial team state uses `crit` + clear aria-label; empty roster matches uniform total.
  const partialTd = p4.win.App.marks.cell({
    title: "Marks · Project 1",
    canEdit: true,
    view: {
      enabled: true,
      criteria: [
        { id: "t1", name: "Demo", scope: "team", max: 10 },
        { id: "t2", name: "Docs", scope: "team", max: 5 },
        { id: "i1", name: "Q&A", scope: "individual", max: 5 },
      ],
      teamMax: 15,
      individualMax: 5,
      grandMax: 20,
      team: { t1: 8, t2: null },
      teamSubtotal: null,
      members: [
        { name: "Leader", code: "1", leader: true, values: { i1: 5 }, total: null },
        { name: "Mate", code: "2", leader: false, values: { i1: null }, total: null },
      ],
    },
  });
  const partialBtn = partialTd.querySelector('[name="marks-open"]');
  assert.equal(partialBtn.textContent, "Team 1/2 crit · 1/2");
  assert.ok(partialBtn.getAttribute("aria-label").includes("1 of 2 team criteria entered"));

  const emptyRosterTd = p4.win.App.marks.cell({
    title: "Marks · Solo Team",
    canEdit: true,
    view: {
      enabled: true,
      criteria: [{ id: "t1", name: "Demo", scope: "team", max: 15 }],
      teamMax: 15,
      individualMax: 0,
      grandMax: 15,
      team: { t1: 12 },
      teamSubtotal: 12,
      members: [],
    },
  });
  assert.equal(emptyRosterTd.querySelector('[name="marks-open"]').textContent, "12/15");

  // Lazy chunk load guards concurrent double-clicks and catches rejections with an error toast.
  const savedDialog = p4.win.App.marksDialog;
  const savedLoad = p4.win.App.loadChunk;
  p4.win.App.marksDialog = null;
  let loadCalls = 0;
  let rejectLoad;
  p4.win.App.loadChunk = () => {
    loadCalls += 1;
    return new Promise((_res, rej) => {
      rejectLoad = rej;
    });
  };
  const pFirst = p4.win.App.marks.open({ title: "T", view: { criteria: [], members: [] } });
  const pSecond = p4.win.App.marks.open({ title: "T", view: { criteria: [], members: [] } });
  assert.equal(loadCalls, 1, "concurrent M.open clicks dedupe chunk load");
  assert.equal(pSecond, undefined);
  rejectLoad(new Error("offline"));
  await pFirst;
  await settle(2);
  assert.ok(p4.$(".toast").textContent.includes("Could not open marks"));
  p4.win.App.loadChunk = savedLoad;
  p4.win.App.marksDialog = savedDialog;
});

test("Mark Entry dialog: marks_changed conflict Load latest and Overwrite", async () => {
  const w = boot();
  const f = makeBookingForm(w, {
    marks: {
      enabled: true,
      criteria: [
        { id: "demo", name: "Demo", scope: "team", max: 10 },
        { id: "qa", name: "Q&A", scope: "individual", max: 10 },
      ],
    },
  });
  const sub = makeBooking(w, f);
  const p = await openAdmin(w, `#/f/${f.slug}`);
  p.click('[name="marks-open"]');
  await settle(4);

  // Another session saves while this dialog is open.
  w.admin({
    action: "admin.marks.save",
    slug: f.slug,
    submissionId: sub.id,
    team: { demo: 7 },
    members: { 4230001: { qa: 8 } },
  });

  // Saving with stale baseAt reveals .marks-conflict with diff hints and disables Save.
  p.type('[name="team-demo"]', "9");
  p.click('[name="marks-save"]');
  await settle(8);
  const conflict = p.$(".marks-conflict");
  assert.equal(conflict.hidden, false, "conflict banner visible");
  assert.equal(p.win.document.activeElement, conflict, "focus moves to conflict banner");
  assert.equal(p.$('[name="marks-save"]').disabled, true, "Save disabled during conflict");
  assert.ok(p.$(".marks-diff-hint").textContent.includes("Saved by another session: 7"));

  // Load latest repopulates fields, clears conflict, and syncs backing model for print on Cancel.
  p.click('[name="marks-load-latest"]');
  assert.equal(conflict.hidden, true);
  assert.equal(p.$('[name="team-demo"]').value, "7");
  assert.equal(p.$('[name="member-0-qa"]').value, "8");
  assert.equal(p.$('[name="marks-open"]').textContent, "Team 7/10 · 1/2");
  p.click('[name="marks-close"]');
  p.win.print = () => {};
  p.click('[name="print-page"]');
  p.click('[name="studio-print"]');
  assert.ok(
    p.$(".print-sheet .marks-print").textContent.includes("15"),
    "A4 print reflects Load latest marks even after Cancel",
  );
  p.win.dispatchEvent(new p.win.Event("afterprint"));

  // Reopen and trigger second concurrent update -> invalid Overwrite preserves conflict state.
  p.click('[name="marks-open"]');
  await settle(4);
  w.setNow(Date.parse("2027-11-14T09:05:00Z"));
  w.admin({
    action: "admin.marks.save",
    slug: f.slug,
    submissionId: sub.id,
    team: { demo: 6 },
  });
  p.type('[name="team-demo"]', "10");
  p.click('[name="marks-save"]');
  await settle(8);
  const conflict2 = p.$(".marks-conflict");
  assert.equal(conflict2.hidden, false);
  p.type('[name="team-demo"]', "99");
  p.click('[name="marks-overwrite"]');
  await settle(4);
  assert.equal(conflict2.hidden, false, "invalid Overwrite keeps conflict banner visible");
  assert.equal(p.$('[name="marks-save"]').disabled, true, "Save stays disabled while conflicting");
  assert.ok(
    p.$(".marks-diff-hint").textContent.includes("Saved by another session: 6"),
    "diff hints stay intact after invalid Overwrite attempt",
  );
  assert.ok(p.$(".dialog-error").textContent.includes("Fix the highlighted marks"));
  p.type('[name="team-demo"]', "10");
  p.click('[name="marks-overwrite"]');
  await settle(10);
  assert.equal(p.$("dialog.marks-dialog[open]"), null, "Overwrite succeeded and closed dialog");
  assert.equal(p.$('[name="marks-open"]').textContent, "Team 10/10 · 1/2");
});

test("Admin bookings: toolbar Marks sheet, CSV custom columns, and A4 print", async () => {
  const w = boot();
  const f = makeBookingForm(w, {
    marks: {
      enabled: true,
      criteria: [
        { id: "eq", name: "=Formula Demo", scope: "team", max: 10 },
        { id: "c2", name: "Design", scope: "team", max: 5 },
        { id: "c3", name: "Code", scope: "individual", max: 5 },
        { id: "c4", name: "Q&A", scope: "individual", max: 5 },
      ],
    },
  });
  const sub = makeBooking(w, f);
  w.admin({
    action: "admin.marks.save",
    slug: f.slug,
    submissionId: sub.id,
    team: { eq: 9, c2: 4 },
    members: { 4230001: { c3: 5, c4: 4 }, 4230002: { c3: 4, c4: 5 } },
  });

  const p = await openAdmin(w, `#/f/${f.slug}`);

  // Toolbar Marks sheet invokes admin.print.marks and opens Ready to print.
  let calledAction = "";
  const origFetch = p.win.fetch;
  p.win.fetch = async (url, opts) => {
    const body = JSON.parse(opts.body);
    if (body.action.startsWith("admin.print.")) calledAction = body.action;
    return origFetch(url, opts);
  };
  p.click('[name="export-marks-sheet"]');
  await settle(10);
  assert.equal(calledAction, "admin.print.marks", "Marks sheet calls admin.print.marks");
  assert.ok(p.text().includes("Ready to print"));
  p.click("dialog[open] .dialog-close");

  // CSV lines include custom criterion headers and values, neutralized by csvCell.
  const R = p.win.App.admin.responses;
  const rows = w.admin({ action: "admin.submissions", slug: f.slug }).submissions;
  const form = w.admin({ action: "admin.forms.get", id: f.id }).form;
  const lines = R.csvLines(form, rows);
  assert.ok(lines[0].includes("Mark: =Formula Demo / 10"));
  assert.ok(lines[0].includes("Mark total / 25"));
  assert.equal(R.csvCell("=Formula Demo"), '"\'=Formula Demo"', "formula name neutralized in CSV");
  assert.equal(lines[1][lines[0].indexOf("Mark: =Formula Demo / 10")], "9");
  assert.equal(lines[1][lines[0].indexOf("Mark total / 25")], "22");

  // Shared A4 print renders custom criteria and switches to landscape for 4+ criteria.
  p.win.print = () => {};
  p.click('[name="print-page"]');
  p.click('[name="studio-print"]');
  const sheet = p.$(".print-sheet");
  assert.ok(sheet.classList.contains("is-landscape"), "4+ criteria prints in landscape");
  const heads = new Set(
    [...sheet.querySelectorAll(".marks-print thead th")].map((th) => th.textContent),
  );
  assert.ok(heads.has("=Formula Demo / 10"));
  assert.ok(heads.has("Total / 25"));
  p.win.dispatchEvent(new p.win.Event("afterprint"));

  // Disabling marks hides toolbar Marks sheet, Show marks, CSV mark cols, and A4 marks table.
  w.admin({ action: "admin.forms.update", id: f.id, patch: { marks: { enabled: false } } });
  const pOff = await openAdmin(w, `#/f/${f.slug}`);
  assert.equal(pOff.$('[name="export-marks-sheet"]'), null, "Marks sheet hidden when off");
  assert.equal(pOff.$('[name="show-marks"]'), null, "Show marks hidden when off");
  const formOff = w.admin({ action: "admin.forms.get", id: f.id }).form;
  const linesOff = pOff.win.App.admin.responses.csvLines(formOff, rows);
  assert.equal(
    linesOff[0].some((h) => h.startsWith("Mark")),
    false,
    "CSV omits mark columns when marks disabled",
  );
  pOff.win.print = () => {};
  pOff.click('[name="print-page"]');
  pOff.click('[name="studio-print"]');
  assert.equal(pOff.$(".marks-print"), null, "A4 print omits marks table when marks disabled");
});
