const test = require("node:test");
const assert = require("node:assert/strict");
const { openPage, helpers, settle } = require("../../../../harness/dom.js");
const { boot, openAdmin } = require("../../../../harness/admin-page.js");

test(
  "Lists: edits plain chips and named rows with savebar, validation, " +
    "form-limit warning, and leave guard",
  async () => {
    const w = boot();
    w.make("team_registration", "Projects", { rules: { majors: ["حاسبات"] } });
    const open = w.make("team_registration", "Open");
    const p = await openAdmin(w, "#/lists");
    assert.ok(p.$(".lists") && !p.$(".lists").classList.contains("picked"));
    assert.ok(p.$('[name="pick-sections"]').textContent.includes("4C-TH1"));

    p.click('[name="pick-groups"]');
    await settle(2);
    assert.ok(p.$(".lists").classList.contains("picked"));
    assert.equal(p.win.location.hash, "#/lists/groups");
    assert.ok(p.$(".value-chips"));
    assert.equal(p.$('[name="new-en"]'), null);
    assert.ok(p.$(".savebar").hidden);

    p.type('[name="new-value"]', "C");
    p.$('[name="new-value"]').dispatchEvent(
      new p.win.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
    assert.equal(p.$(".savebar").hidden, false);
    p.click('[name="remove-2"]');
    assert.ok(p.$(".savebar").hidden);
    p.type('[name="new-value"]', "C");
    p.click('[name="add-choice"]');
    p.click('[name="save-list"]');
    await settle(8);
    assert.deepEqual(
      w.admin({ action: "admin.lists.get" }).lists.groups.map((o) => o.value),
      ["A", "B", "C"],
    );
    assert.ok(p.$(".savebar").hidden);

    // Empty list refuses save and prompts before leaving unsaved changes.
    p.click('[name="remove-0"]');
    p.click('[name="remove-0"]');
    p.click('[name="remove-0"]');
    assert.ok(p.text().includes("at least one choice"));
    p.click('[name="pick-majors"]');
    await settle(2);
    assert.ok(p.text().includes("Leave without saving?"));
    p.clickText("Leave", p.$("dialog[open]"));
    await settle(4);

    // Named list rows validate duplicates, warn on limited forms,
    // reorder, and propagate to getForm.
    assert.ok(p.$('[name="en-0"]'));
    assert.equal(p.$('[name="ar-0"]'), null);
    assert.ok(p.$(".used-by").textContent.includes("Projects"));
    p.type('[name="value-1"]', "حاسبات");
    assert.ok(p.$('.choice[data-i="1"]').classList.contains("bad"));
    p.click('[name="save-list"]');
    await settle(8);
    assert.equal(w.admin({ action: "admin.lists.get" }).lists.majors[1].value, "اتصالات");
    p.click('[name="discard"]');
    p.click('[name="remove-0"]');
    assert.ok(p.$(".savebar-warn").textContent.includes("Projects"));
    p.click('[name="discard"]');

    p.type('[name="new-value"]', "كهرباء");
    p.type('[name="new-en"]', "Power");
    p.click('[name="add-choice"]');
    p.click('.choice[data-i="5"] [aria-label="Move up"]');
    p.click('[name="save-list"]');
    await settle(8);
    const major = w
      .api({ action: "getForm", slug: open.slug })
      .form.fields.find((x) => x.id === "major");
    assert.deepEqual(
      major.options.map((o) => o.label.en),
      ["Computers", "Communications", "Architecture", "Mechanical", "Power", "Civil"],
    );
    p.click('[name="all-lists"]');
    assert.equal(p.win.location.hash, "#/lists");
  },
);

test(
  "Lists: sections manage year groups, custom kinds, non-standard codes, and " +
    "numeric range steppers",
  async () => {
    const w = boot();
    w.make("team_registration", "Projects", { rules: { sections: ["4C-O3"] } });
    const p = await openAdmin(w, "#/lists/sections");
    assert.deepEqual(
      [p.$('[name="count-4C-TH"]').value, p.$('[name="count-4C-O"]').value],
      ["8", "3"],
    );
    p.click('[name="add-group-open"]');
    assert.equal(p.$('[name="add-group"]'), null);
    p.click('[name="group-year-3"]');
    p.click('[name="group-letter-add"]');
    p.type('[name="group-letter-new"]', "l");
    p.type('[name="draft-count-TH"]', "6");
    p.type('[name="draft-count-T"]', "3");
    assert.equal(p.$('[name="add-group"]').textContent, "Add 3L");
    p.$('[name="draft-count-T"]').dispatchEvent(
      new p.win.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
    assert.deepEqual(
      p.$$("[data-group]").map((g) => g.dataset.group),
      ["3L", "4C"],
    );
    assert.equal(p.$('[name="count-3L-O"]'), null);
    p.click('[name="count-4C-O-down"]');
    assert.ok(p.$(".savebar-warn").textContent.includes("Projects"));
    p.click('[name="add-group-open"]');
    p.click('[name="group-year-4"]');
    p.click('[name="group-letter-C"]');
    p.type('[name="draft-count-TH"]', "1");
    assert.equal(p.$('[name="add-group"]'), null);
    p.click('[name="add-group-cancel"]');
    p.click('[name="save-list"]');
    await settle(8);
    const saved = w.admin({ action: "admin.lists.get" }).lists.sections.map((o) => o.value);
    assert.equal(saved.length, 22);
    assert.deepEqual(saved.slice(0, 2), ["3L-TH1", "3L-TH2"]);

    // Custom kinds, leading-zero preservation, and minimum count of 1.
    w.admin({
      action: "admin.lists.set",
      key: "sections",
      values: ["4C-TH1", "4C-TH2", "4C-T1", "4C-TH01"],
    });
    const k = await openAdmin(w, "#/lists/sections");
    assert.ok(k.text().includes("4C-TH01"));
    assert.equal(k.$('[name="count-4C-T-down"]').disabled, true);
    k.type('[name="count-4C-T"]', "0");
    assert.equal(k.$('[name="count-4C-T"]').value, "1");
    k.click('[name="kind-4C-add"]');
    k.type('[name="kind-4C-new"]', "t");
    k.click('[name="kind-4C-take"]');
    assert.ok(k.$("#kind-4C-err").textContent.includes("already"));
    k.type('[name="kind-4C-new"]', "lab");
    k.click('[name="kind-4C-take"]');
    assert.equal(k.$('[name="count-4C-LAB"]').value, "1");
    k.click('[name="remove-kind-4C-T"]');
    k.click('[name="remove-kind-4C-TH"]');
    assert.equal(k.$('[name="remove-kind-4C-LAB"]'), null);
    k.click('[name="save-list"]');
    await settle(8);
    assert.deepEqual(
      w.admin({ action: "admin.lists.get" }).lists.sections.map((o) => o.value),
      ["4C-LAB1", "4C-TH01"],
    );

    // Numeric range steppers for WhatsApp sections.
    const r = await openAdmin(w, "#/lists/wa_sections");
    assert.equal(r.$('[name="range-to"]').value, "33");
    r.click('[name="range-to-down"]');
    r.click('[name="range-from-up"]');
    const to = r.$('[name="range-to"]');
    to.value = "40";
    r.fire(to, "change");
    r.click('[name="save-list"]');
    await settle(8);
    const wa = w.admin({ action: "admin.lists.get" }).lists.wa_sections.map((o) => o.value);
    assert.deepEqual([wa[0], wa[wa.length - 1], wa.length], ["2", "40", 39]);
  },
);

test(
  "Lists: custom section list binds to forms, guards in-use/builtin deletes, " +
    "renames, and rejects unknown keys",
  async () => {
    const w = boot();
    const f = w.make("team_registration", "Projects");
    const p = await openAdmin(w, "#/lists");
    p.click('[name="new-list"]');
    await settle(2);
    assert.equal(p.$('[name="create-list"]'), null);
    p.type('[name="list-name"]', "Sections");
    p.click('[name="copy-none"]');
    p.click('[name="create-list"]');
    await settle(8);
    assert.ok(p.text().includes("Another list has that name"));
    p.type('[name="list-name"]', "Third year");
    p.click('[name="create-list"]');
    await settle(8);
    assert.equal(p.win.location.hash, "#/lists/third_year");
    assert.ok(p.$('[name="delete-list"]'));

    p.click('[name="add-group-open"]');
    p.click('[name="group-year-3"]');
    p.click('[name="group-letter-add"]');
    p.type('[name="group-letter-new"]', "L");
    p.click('[name="draft-count-TH-up"]');
    p.type('[name="draft-count-T"]', "2");
    p.click('[name="add-group"]');
    p.click('[name="save-list"]');
    await settle(8);
    assert.deepEqual(
      w.admin({ action: "admin.lists.get" }).lists.third_year.map((o) => o.value),
      ["3L-TH1", "3L-T1", "3L-T2"],
    );

    const q = await openAdmin(w, `#/f/${f.slug}/questions`);
    assert.equal(q.$('[name="list-level"]'), null);
    const pick = q.$('[name="list-section"]');
    pick.value = "third_year";
    q.fire(pick, "change");
    q.click(`[href="#/f/${f.slug}/settings"]`);
    await settle(4);
    assert.ok(q.$('[name="section-3L-T2"]'));
    q.click('[name="section-3L-T1"]');
    q.click('[name="save"]');
    await settle(12);
    const saved = w.admin({ action: "admin.forms.get", id: f.id }).form;
    assert.equal(saved.fields.find((x) => x.id === "section").list, "third_year");
    assert.equal(
      saved.fields.find((x) => x.role === "members").fields.find((x) => x.id === "section").list,
      "third_year",
    );
    assert.deepEqual(
      w
        .api({ action: "getForm", slug: f.slug })
        .form.fields.find((x) => x.id === "section")
        .options.map((o) => o.value),
      ["3L-T1"],
    );

    const r = await openAdmin(w, "#/lists/third_year");
    assert.equal(r.$('[name="delete-list"]'), null);
    assert.equal(
      w.admin({ action: "admin.lists.delete", key: "third_year" }).error.code,
      "list_in_use",
    );
    assert.equal(
      w.admin({ action: "admin.lists.delete", key: "sections" }).error.code,
      "list_builtin",
    );
    r.click('[name="rename-list"]');
    r.type('[name="rename-input"]', "Year 3 sections");
    r.click('[name="rename-save"]');
    await settle(6);
    assert.ok(r.$(".list-title h2").textContent.includes("Year 3 sections"));

    // Server refuses unknown list keys and reserved _info key.
    assert.equal(
      w.admin({ action: "admin.lists.set", key: "nope", values: ["A"] }).error.code,
      "list_not_found",
    );
    assert.equal(
      w.admin({ action: "admin.lists.set", key: "_info", values: ["A"] }).error.code,
      "list_not_found",
    );
    const badFields = saved.fields.map((x) => (x.id === "section" ? { ...x, list: "nope" } : x));
    assert.equal(
      w.admin({ action: "admin.forms.update", id: f.id, patch: { fields: badFields } }).error.code,
      "list_not_found",
    );
    assert.equal(
      Object.keys(w.admin({ action: "admin.lists.get" }).lists).includes("_info"),
      false,
    );
  },
);

test(
  "Lists: a list of milestones is named rows with hidden ids that stay " +
    "when a milestone is renamed or moved",
  async () => {
    const w = boot();
    const p = await openAdmin(w, "#/lists");
    p.click('[name="new-list"]');
    await settle(2);
    p.type('[name="list-name"]', "Project milestones");
    p.click('[name="kind-milestones"]');
    p.click('[name="create-list"]');
    await settle(8);
    assert.equal(p.win.location.hash, "#/lists/project_milestones");
    assert.ok(p.text().includes("A form copies these milestones"));
    assert.equal(p.$('[name="new-en"]'), null, "a milestone is its name");
    for (const name of ["Task 1", "Task 2"]) {
      p.type('[name="new-value"]', name);
      p.click('[name="add-choice"]');
    }
    assert.equal(p.$('[name="value-0"]'), null, "the id is never shown");
    assert.ok(p.$('[name="ar-0"]'), "a milestone has an Arabic name");
    p.type('[name="ar-1"]', "المهمة 2");
    p.click('[name="save-list"]');
    await settle(8);
    const saved = () => w.admin({ action: "admin.lists.get" }).lists.project_milestones;
    const first = saved();
    assert.deepEqual(
      first.map((o) => [o.label.en, o.label.ar]),
      [
        ["Task 1", "Task 1"],
        ["Task 2", "المهمة 2"],
      ],
      "a missing Arabic name repeats the English one, not the id",
    );
    assert.ok(first.every((o) => /^m_[a-z0-9]+$/.test(o.value)));
    assert.notEqual(first[0].value, first[1].value);

    p.type('[name="en-0"]', "Proposal");
    p.click('.choice[data-i="1"] [aria-label="Move up"]');
    p.type('[name="en-1"]', "");
    p.click('[name="save-list"]');
    await settle(4);
    assert.ok(
      p.text().includes("Milestone 2 has no English name."),
      "a milestone with no name is refused",
    );
    assert.equal(p.$('[name="ar-1"]').value, "", "the row stays as typed");
    p.type('[name="en-1"]', "Proposal");
    p.click('[name="save-list"]');
    await settle(8);
    assert.deepEqual(
      saved().map((o) => [o.value, o.label.en]),
      [
        [first[1].value, "Task 2"],
        [first[0].value, "Proposal"],
      ],
      "renamed and moved, each keeps its id",
    );

    const paste = p.$('[name="paste-list"]');
    paste.value = "Task 3 | المهمة 3\nTask 4";
    p.fire(paste, "input");
    p.click('[name="paste-add"]');
    assert.equal(p.$('[name="en-2"]').value, "Task 3");
    assert.equal(p.$('[name="ar-2"]').value, "المهمة 3");
    p.click('[name="remove-3"]');
    p.click('[name="remove-2"]');
    assert.ok(p.$(".savebar").hidden, "back to the saved milestones");
  },
);

test("Lists SWR: guards choice adder input and falls back on deleted list", async (t) => {
  const w = boot();
  const created = w.admin({ action: "admin.lists.create", name: "Custom List", kind: "choices" });
  assert.equal(created.ok, true);
  const dom = await openPage("admin.html", w, { hash: "#/lists/" + created.key });
  t.after(() => dom.window.close());
  const p = helpers(dom.window);
  let clock = dom.window.Date.now();
  const realNow = dom.window.Date.now;
  dom.window.Date.now = () => clock;
  t.after(() => {
    dom.window.Date.now = realNow;
  });

  let releaseBg = null;
  dom.window.fetch = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    if (body.action === "admin.lists.get" && releaseBg === "hold") {
      return {
        json: () =>
          new Promise((r) => {
            releaseBg = () => r(w.api(body));
          }),
      };
    }
    return { json: async () => w.api(body) };
  };

  dom.window.App.api.setPin("4321");
  await dom.window.App.admin.start();
  await settle(8);

  // Server updates the list while client enters stale window and user types into new-value.
  assert.equal(
    w.admin({ action: "admin.lists.set", key: created.key, values: ["Server Item"] }).ok,
    true,
  );
  clock += dom.window.App.readCache.FRESH_TTL_MS + 1000;
  releaseBg = "hold";
  await dom.window.App.admin.render();
  await settle(4);
  assert.equal(typeof releaseBg, "function");

  p.type('[name="new-value"]', "Unsaved Entry");
  releaseBg();
  await settle(6);
  assert.equal(
    p.$('[name="new-value"]').value,
    "Unsaved Entry",
    "onFresh must not wipe uncommitted adder input",
  );

  // Deleting the open custom list elsewhere makes a clean SWR refresh fall back to #/lists.
  assert.equal(w.admin({ action: "admin.lists.delete", key: created.key }).ok, true);
  p.type('[name="new-value"]', "");
  clock += dom.window.App.readCache.FRESH_TTL_MS + 1000;
  releaseBg = "hold";
  await dom.window.App.admin.render();
  await settle(4);
  releaseBg();
  await settle(8);
  assert.equal(dom.window.location.hash, "#/lists", "deleted open list falls back to #/lists");
  assert.notEqual(
    p.$(".list-pane").dataset.list,
    "custom_list",
    "pane no longer renders deleted list key",
  );
});
