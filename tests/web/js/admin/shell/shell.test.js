const test = require("node:test");
const assert = require("node:assert/strict");
const { openPage, settle } = require("../../../../harness/dom.js");
const { boot, openAdmin } = require("../../../../harness/admin-page.js");

test(
  "Login: refuses wrong PIN with field selected, signs in cleanly, and " +
    "trusted device survives external lock",
  async () => {
    const w = boot();
    w.make("team_registration", "Projects");
    const p = await openAdmin(w, "", false);
    assert.ok(p.$("#pin"));
    p.type("#pin", "0000");
    p.submitForm();
    await settle(8);
    assert.ok(p.$("#pin-err").textContent.includes("not correct"));
    assert.equal(p.$("#pin").value, "0000");
    assert.deepEqual([p.$("#pin").selectionStart, p.$("#pin").selectionEnd], [0, 4]);

    p.type("#pin", "4321");
    p.submitForm();
    await settle(10);
    assert.equal(p.$('.admin-nav a[aria-current="page"]').textContent, "Forms");
    assert.match(p.win.App.api.getDevice(), /^[0-9a-f]{64}$/);
    assert.ok(p.text().includes("Projects"));

    for (let i = 0; i < 8; i++) w.api({ action: "admin.login", admin: { pin: "0000" } });
    await p.win.App.admin.start();
    await settle(10);
    assert.ok(p.text().includes("Projects"));
    p.win.App.api.setPin("");
    await p.win.App.admin.start();
    await settle(10);
    p.type("#pin", "4321");
    p.submitForm();
    await settle(10);
    assert.ok(p.text().includes("Projects"));
  },
);

test("Login: the PIN that locks the page opens the lock screen, never the dashboard", async () => {
  const w = boot();
  w.make("team_registration", "Projects");
  w.call("saveLockMessage", "Line one\n\nLine two");
  const p = await openAdmin(w, "", false);
  const logged = [];
  p.win.console.log = (...a) => logged.push(a.join(" "));
  for (let i = 0; i < 8; i++) {
    p.type("#pin", "0000");
    p.submitForm();
    await settle(8);
  }
  const box = p.$(".locked");
  assert.equal(box.tagName, "DIALOG");
  assert.equal(p.$(".locked h2").textContent, "Welcome, funny kid");
  assert.ok(logged.some((l) => l.includes("Line one\n\nLine two")));
  p.clickText("Continue to the dashboard");
  await settle(2);
  assert.deepEqual(
    p.$$(".locked p.locked-message").map((x) => x.textContent),
    ["Line one", "Line two"],
  );
  assert.match(p.$(".locked-time").textContent, /^Time left 00:(29|30):\d\d$/);
  assert.deepEqual(
    p.$$(".locked button").map((b) => b.textContent),
    ["Sorry", "Sorry"],
  );
  assert.equal(p.text().includes("Projects"), false, "no form is shown");
  assert.equal(p.$(".admin-nav"), null);
  p.click(p.$$(".locked button")[1]);
  assert.equal(p.$(".locked"), null);
  assert.equal(p.win.document.activeElement, p.$("#pin"));
});

test(
  "Create & metadata: validates title, previews types, preserves " +
    "type-specific fields, and saves term/subject",
  async () => {
    const w = boot();
    const p = await openAdmin(w, "#/new");
    assert.ok(p.$("#new-title-err").hidden);
    assert.equal(p.$(".new-preview-title").textContent, "Your title");
    p.submitForm();
    await settle(4);
    assert.equal(p.$("#new-title-err").hidden, false);
    assert.equal(p.$('[name="title"]').getAttribute("aria-invalid"), "true");
    assert.equal(w.admin({ action: "admin.forms.list" }).forms.length, 0);

    // Preview lists every template's pages cleanly.
    for (const type of Object.keys(p.win.App.admin.TYPES)) {
      p.pick("type", type);
      const made = w.admin({
        action: "admin.forms.create",
        type,
        title: "T " + type,
        term: "Fall 2027",
      }).form;
      assert.deepEqual(
        p.$$(".new-pages li").map((n) => n.textContent),
        made.steps.map((st) => st.title.en).concat(["Review"]),
      );
      w.admin({ action: "admin.forms.delete", id: made.id, confirm: made.slug });
    }

    // Switching between task_submission and whatsapp_registration preserves each type's metadata.
    p.pick("type", "task_submission");
    p.type('[name="subject"]', "CMP n323");
    p.click('[name="season-spring"]');
    const termYear = p.$('[name="termYear"]');
    termYear.value = "2028/2029";
    p.fire(termYear, "change");

    p.pick("type", "whatsapp_registration");
    assert.deepEqual([p.$('[name="subject"]'), p.$('[name="termYear"]')], [null, null]);
    p.pick("batchYear", "2030/2031");
    p.pick("type", "task_submission");
    assert.deepEqual(
      [p.$('[name="subject"]').value, p.$('[name="termYear"]').value],
      ["CMPn323", "2028/2029"],
    );
    p.pick("type", "whatsapp_registration");
    assert.equal(p.$('[name="batchYear"]').value, "2030/2031");

    // Create WhatsApp form -> persists batchYear only.
    p.type('[name="title"]', "Groups 2029");
    assert.ok(p.$("#new-title-err").hidden);
    p.submitForm();
    await settle(12);
    const wa = w.admin({ action: "admin.forms.list" }).forms[0];
    assert.deepEqual(
      [wa.type, wa.batchYear, wa.term, wa.subject],
      ["whatsapp_registration", "2030/2031", "", undefined],
    );

    // Create task form -> strips subject spaces, lands on draft settings, edits term/subject.
    const p2 = await openAdmin(w, "#/new");
    p2.pick("type", "task_submission");
    p2.type('[name="title"]', "Database Tasks");
    p2.click('[name="season-spring"]');
    const y2 = p2.$('[name="termYear"]');
    y2.value = "2028/2029";
    p2.fire(y2, "change");
    p2.type('[name="subject"]', "CMP n323");
    p2.submitForm();
    await settle(12);
    assert.ok(p2.win.location.hash.endsWith("/settings"));
    const task = w
      .admin({ action: "admin.forms.list" })
      .forms.find((x) => x.title === "Database Tasks");
    assert.deepEqual(
      [task.term, task.subject, task.status],
      ["Spring 2028/2029", "CMPn323", "draft"],
    );

    p2.click('[name="season-summer"]');
    p2.type('[name="subject"]', "CMPn336");
    p2.click('[name="save"]');
    await settle(12);
    const updated = w.admin({ action: "admin.forms.get", id: task.id }).form;
    assert.deepEqual([updated.term, updated.subject], ["Summer 2028/2029", "CMPn336"]);
    assert.equal(w.api({ action: "getForm", slug: updated.slug }).form.subject, "CMPn336");
  },
);

test(
  "WhatsApp metadata: displays batchYear across admin, student, and viewer " +
    "and adapts legacy records",
  async () => {
    const w = boot();
    const f = w.admin({
      action: "admin.forms.create",
      type: "whatsapp_registration",
      title: "Groups 2028",
      batchYear: "2028/2029",
    }).form;
    w.admin({ action: "admin.forms.update", id: f.id, patch: { status: "open" } });
    const p = await openAdmin(w, `#/f/${f.slug}/settings`);
    assert.equal(p.$('[name="batchYear"]').value, "2028/2029");
    p.type('[name="batchYear"]', "2029/2030");
    p.click('[name="save"]');
    await settle(12);

    const pub = w.api({ action: "getForm", slug: f.slug }).form;
    assert.deepEqual([pub.batchYear, pub.term], ["2029/2030", undefined]);
    const studentPage = await openPage("index.html", w, { query: `?f=${f.slug}` });
    studentPage.window.App.form.init();
    await settle();
    assert.equal(
      studentPage.window.document.querySelector(".tags").textContent.trim(),
      "Batch 2029/2030",
    );
    assert.equal(studentPage.window.document.title, "Groups 2028 - Batch 2029/2030");

    const client = w.admin({
      action: "admin.clients.create",
      name: "Dr. Ahmed",
      forms: [f.slug],
      withKey: false,
    });
    const viewerPage = await openPage("viewer.html", w, { query: `?t=${client.token}` });
    await viewerPage.window.App.viewer.start();
    await settle(8);
    assert.ok(
      viewerPage.window.document
        .querySelector(".admin-bar")
        .textContent.includes("Batch 2029/2030"),
    );

    const cardPage = await openAdmin(w);
    assert.deepEqual(
      [...cardPage.$(`.card[data-slug="${f.slug}"]`).querySelectorAll(".card-tags .tag-sm")].map(
        (t) => t.textContent,
      ),
      ["Batch 2029/2030"],
    );

    // Legacy semester-backed WhatsApp form resolves batchYear without exposing old subject.
    const leg = w.admin({
      action: "admin.forms.create",
      type: "whatsapp_registration",
      title: "Legacy Groups",
      term: "Fall 2027",
      subject: "CMPn123",
    }).form;
    const forms = w.registry.getSheetByName("Forms");
    const rowIdx = forms.rows().findIndex((r) => r[0] === leg.id) + 1;
    const cfg = JSON.parse(forms.rows()[rowIdx - 1][10]);
    delete cfg.batchYear;
    cfg.subject = "CMPn123";
    forms.getRange(rowIdx, 11).setValue(JSON.stringify(cfg));
    forms.getRange(rowIdx, 5).setValue("Fall 2027");

    assert.equal(w.admin({ action: "admin.forms.get", id: leg.id }).form.batchYear, "2027/2028");
    const lp = await openAdmin(w, `#/f/${leg.slug}/settings`);
    assert.equal(lp.$('[name="batchYear"]').value, "2027/2028");
    assert.equal(lp.text().includes("CMPn123"), false);
    lp.click('[name="save"]');
    await settle(12);
    const lpub = w.api({ action: "getForm", slug: leg.slug }).form;
    assert.deepEqual(
      [lpub.batchYear, lpub.subject, lpub.term],
      ["2027/2028", undefined, undefined],
    );
  },
);

test(
  "Forms list: groups by status, flags reservations without days, offers " +
    "first booking only on team forms, and confirms delete",
  async () => {
    const w = boot();
    const teams = w.make("team_registration", "Projects");
    const chat = w.make("whatsapp_registration", "Groups");
    const seminar = w.make("reservation", "Seminar", { slots: { days: [], capacity: 1 } });
    const draft = w.admin({
      action: "admin.forms.create",
      type: "task_submission",
      title: "Tasks",
      term: "Fall 2027",
    }).form;
    const p = await openAdmin(w);
    assert.deepEqual(
      p.$$(".form-group").map((g) => g.dataset.status),
      ["open", "draft"],
    );
    const card = (f) => p.$(`.card[data-slug="${f.slug}"]`);
    assert.ok(card(draft).closest('[data-status="draft"]'));
    assert.ok(card(teams).querySelector('a[href*="index.html?f="]'));
    assert.ok(
      card(seminar).querySelector('[name="no-days"]').getAttribute("href").endsWith("/timetable"),
    );
    assert.ok(card(teams).querySelector('[name="next-booking"]'));
    assert.equal(card(chat).querySelector('[name="next-booking"]'), null);
    assert.equal(card(seminar).querySelector('[name="next-booking"]'), null);

    // Delete confirmation cancels cleanly and deletes when confirmed.
    p.click('[name="delete-form"]', card(draft));
    await settle(2);
    p.clickText("Keep it");
    await settle(4);
    assert.equal(w.admin({ action: "admin.forms.list" }).forms.length, 4);
    p.click('[name="delete-form"]', card(draft));
    await settle(2);
    p.click("dialog[open] .btn-danger");
    await settle(12);
    assert.equal(w.admin({ action: "admin.forms.list" }).forms.length, 3);
  },
);

test(
  "Form tabs & header: preserves unsaved tab state, shares actions across " +
    "tabs, and guards stale status updates",
  async () => {
    const w = boot();
    const res = w.admin({
      action: "admin.forms.create",
      type: "reservation",
      title: "Seminar",
      term: "Fall 2027",
    }).form;
    const p = await openAdmin(w, `#/f/${res.slug}/settings`);
    assert.deepEqual(
      p.$$(".form-tabs a").map((a) => a.textContent.replace("!", "")),
      ["Responses", "Questions", "Timetable", "Setup"],
    );
    assert.ok(p.$('[name="tab-timetable"] .tab-alert'));
    p.type('[name="keyDays"]', "9");
    p.click('[name="tab-timetable"]');
    assert.equal(p.win.location.hash, `#/f/${res.slug}/timetable`);
    assert.equal(p.$('[name="keyDays"]').value, "9");
    p.click('[name="capacity-up"]');
    p.click('[name="save"]');
    await settle(12);
    const savedRes = w.admin({ action: "admin.forms.get", id: res.id }).form;
    assert.deepEqual([savedRes.editKey.days, savedRes.slots.capacity], [9, 2]);

    const f = w.make("team_registration", "Projects");
    const actions = (pg) =>
      pg
        .$$(
          ".page-head > a, .page-head > button, .page-head summary, " +
            '.page-head [role="menuitem"]',
        )
        .map((n) => n.textContent);
    const responses = await openAdmin(w, `#/f/${f.slug}`);
    const setup = await openAdmin(w, `#/f/${f.slug}/settings`);
    assert.equal(setup.$('[name="tab-timetable"]'), null);
    assert.deepEqual(actions(setup), actions(responses));
    responses.click('[name="rebuild"]');
    await settle(8);
    assert.ok(responses.text().includes("Google Sheet views rebuilt"));

    w.advanceDays(0.001);
    responses.pick("status", "closed");
    await settle(8);
    assert.equal(w.admin({ action: "admin.forms.get", id: f.id }).form.status, "closed");

    // Stale Setup header refuses status overwrite and reverts selector.
    setup.pick("status", "draft");
    await settle(8);
    assert.ok(setup.$(".head-note").textContent.includes("The status is still Open."));
    assert.equal(setup.$('[name="status"]').value, "open");

    const fresh = await openAdmin(w, `#/f/${f.slug}/settings`);
    w.advanceDays(0.001);
    fresh.pick("status", "open");
    await settle(8);
    assert.ok(fresh.$(".savebar").hidden);
    fresh.type('[name="title"]', "Projects 2");
    fresh.click('[name="save"]');
    await settle(12);
    const saved = w.admin({ action: "admin.forms.get", id: f.id }).form;
    assert.deepEqual([saved.status, saved.title], ["open", "Projects 2"]);
  },
);

test("Router: beforeunload listener is attached only while A.unsaved is true", async () => {
  const w = boot();
  const p = await openAdmin(w);
  let added = 0;
  let removed = 0;
  const origAdd = p.win.addEventListener.bind(p.win);
  const origRemove = p.win.removeEventListener.bind(p.win);
  p.win.addEventListener = (type, fn, opts) => {
    if (type === "beforeunload") added++;
    return origAdd(type, fn, opts);
  };
  p.win.removeEventListener = (type, fn, opts) => {
    if (type === "beforeunload") removed++;
    return origRemove(type, fn, opts);
  };

  assert.equal(p.win.App.admin.unsaved, false);
  p.win.App.admin.unsaved = true;
  p.win.App.admin.unsaved = true;
  assert.equal(added, 1, "attaches beforeunload once when dirty");
  p.win.App.admin.unsaved = false;
  p.win.App.admin.unsaved = false;
  assert.equal(removed, 1, "detaches beforeunload immediately when clean");
});

test("Router: signing out closes any open confirmation dialog over the login screen", async () => {
  const w = boot();
  const p = await openAdmin(w);
  const answer = p.win.App.ui.confirm({
    title: "Delete form?",
    body: "This cannot be undone.",
    danger: true,
  });
  assert.ok(p.$("dialog.dialog[open]"), "confirmation dialog is open");
  p.win.App.api.setPin("");
  await p.win.App.admin.render();
  assert.equal(await answer, false, "signing out resolves open confirmation to false");
  assert.equal(p.$("dialog.dialog[open]"), null, "no confirmation dialog lingers over login");
  assert.ok(p.$("#pin"), "login screen is rendered");
});

test(
  "Categories: filters dashboard pills, toggles Category/Status grouping, " +
    "moves form category, and saves via create and setup",
  async () => {
    const w = boot();
    const db = w.make("team_registration", "DB Projects", { category: "Database" });
    const hw = w.make("task_submission", "HW Lab", { category: "Hardware" });
    const gen = w.make("whatsapp_registration", "Groups");

    const p = await openAdmin(w);
    assert.deepEqual(
      p.$$(".form-group").map((g) => g.dataset.category),
      ["Database", "Hardware", "general"],
      "defaults to Category grouping when categorized forms exist",
    );
    assert.deepEqual(
      p.$$(".cat-pills button").map((b) => b.textContent),
      ["All (3)", "Database (1)", "Hardware (1)", "General (1)"],
    );

    // Filter by category pill and switch grouping mode to Status.
    p.click('.cat-pills button[data-category="Database"]');
    assert.deepEqual(
      p.$$(".card").map((c) => c.dataset.slug),
      [db.slug],
    );
    p.click('[name="cat-all"]');
    p.click('[name="group-status"]');
    assert.deepEqual(
      p.$$(".form-group").map((g) => g.dataset.status),
      ["open"],
    );
    p.click('[name="group-category"]');

    // Move uncategorized form into a new category in place via More menu.
    const genCard = p.$(`.card[data-slug="${gen.slug}"]`);
    p.click(p.$('[name="move-category"]', genCard));
    await settle(2);
    p.type('[name="move-category-input"]', "Software Eng");
    p.click('dialog[open] [name="save-category"]');
    await settle(12);
    assert.equal(w.admin({ action: "admin.forms.get", id: gen.id }).form.category, "Software Eng");
    assert.deepEqual(
      p.$$(".form-group").map((g) => g.dataset.category),
      ["Database", "Hardware", "Software Eng"],
    );

    // New form creates with a category, and Setup edits it.
    const create = await openAdmin(w, "#/new");
    create.type('[name="title"]', "Networks Lab");
    create.type('[name="category"]', "Networks");
    create.click('[name="create"]');
    await settle(12);
    const made = w
      .admin({ action: "admin.forms.list" })
      .forms.find((f) => f.title === "Networks Lab");
    assert.equal(made.category, "Networks");

    const setup = await openAdmin(w, `#/f/${hw.slug}/settings`);
    setup.type('[name="category"]', "Systems");
    setup.click('[name="save"]');
    await settle(12);
    assert.equal(w.admin({ action: "admin.forms.get", id: hw.id }).form.category, "Systems");
  },
);
