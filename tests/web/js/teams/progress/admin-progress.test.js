const test = require("node:test");
const assert = require("node:assert/strict");
const { settle } = require("../../../../harness/dom.js");
const { boot, openAdmin, person, member, submit } = require("../../../../harness/admin-page.js");

const values = [
  { value: "m_a", label: { en: "Task 1", ar: "المهمة 1" } },
  { value: "m_b", label: { en: "Task 2", ar: "Task 2" } },
];

function withList(w) {
  const { key } = w.admin({
    action: "admin.lists.create",
    name: "Milestones",
    kind: "milestones",
  });
  w.admin({ action: "admin.lists.set", key, values });
  return key;
}

test(
  "Progress: copies milestones list, updates on demand, and hides student " +
    "view when edit keys are off",
  async () => {
    const w = boot();
    const key = withList(w);
    const f = w.make("team_registration", "Projects");
    const p = await openAdmin(w, `#/f/${f.slug}/settings`);
    const sel = p.$('[name="progress-from"]');
    sel.value = key;
    p.fire(sel, "change");
    await settle();
    assert.deepEqual(
      p.$$(".progress-copy li").map((li) => li.firstChild.textContent),
      ["Task 1", "Task 2"],
    );
    assert.ok(p.$('[name="progress-students"]'));
    p.click('[name="save"]');
    await settle(12);
    const saved = w.admin({ action: "admin.forms.get", id: f.id }).form;
    assert.deepEqual([saved.progress.from, saved.progress.milestones.length], [key, 2]);

    w.admin({
      action: "admin.lists.set",
      key,
      values: [...values, { value: "m_c", label: { en: "Task 3" } }],
    });
    const q = await openAdmin(w, `#/f/${f.slug}/settings`);
    assert.equal(q.$$(".progress-copy li").length, 2);
    assert.ok(q.$(".progress-update").textContent.includes("1 added"));
    q.click('[name="progress-update"]');
    await settle();
    assert.equal(q.$$(".progress-copy li").length, 3);
    assert.equal(q.$('[name="progress-update"]'), null);

    // With edit keys disabled, student progress visibility toggle is hidden.
    w.admin({
      action: "admin.forms.update",
      id: f.id,
      patch: { editKey: { enabled: false, days: 3, allowEdit: true, allowDelete: true } },
    });
    const noKeys = await openAdmin(w, `#/f/${f.slug}/settings`);
    assert.equal(noKeys.$('[name="progress-students"]'), null);
    assert.ok(noKeys.$('[name="progress-students-off"]'));
  },
);

test(
  "Progress: board renders one breakpoint, patches cells/notes in place, and " +
    "persists view mode",
  async () => {
    const w = boot();
    const key = withList(w);
    const f = w.make("team_registration", "Projects", {
      progress: {
        from: key,
        milestones: values.map((v) => ({ id: v.value, label: v.label })),
      },
    });
    submit(w, f, person({ title: "Alpha", members: [member("سارة خالد حسن علي", "4230002")] }));
    const p = await openAdmin(w, `#/f/${f.slug}`);
    assert.ok(p.text().includes("0 of 2 discussed"));
    p.click('[name="view-progress"]');
    await settle();
    assert.ok(p.$(".progress-table"));
    assert.equal(p.$(".progress-phone"), null);
    assert.equal(p.win.sessionStorage.getItem(`progress-view:${f.slug}`), "progress");
    const tableNode = p.$(".progress-table");
    const otherCell = p.$('[name="cell-1-m_b"]');

    let releaseMark;
    const origFetch = p.win.fetch;
    p.win.fetch = async (url, opts) => {
      const body = JSON.parse(opts.body);
      if (body.action === "admin.progress.mark" && releaseMark === "hold") {
        await new Promise((resolve) => {
          releaseMark = resolve;
        });
      }
      return origFetch(url, opts);
    };

    p.click('[name="cell-1-m_a"]');
    await settle();
    const area = p.$('.mark-box [name="teamNote"]');
    releaseMark = "hold";
    p.click('.mark-box [name="state-discussed"]');
    await settle(2);
    area.value = "Good work";
    p.fire(area, "input");
    releaseMark();
    await settle(12);

    assert.equal(p.$(".progress-table"), tableNode);
    assert.equal(p.$('[name="cell-1-m_b"]'), otherCell);
    assert.equal(p.$('.mark-box [name="teamNote"]'), area);
    assert.equal(area.value, "Good work");
    assert.equal(p.$('.mark-box [name="save-teamNote"]').hidden, false);
    assert.equal(p.$('tr[data-team="1"] .pcount').textContent, "1 of 2");
    assert.equal(p.$('[data-milestone-count="m_a"]').textContent, "1 of 1 discussed");

    p.click('.mark-box [name="save-teamNote"]');
    await settle(12);
    p.click('[name="mark-done"]');
    assert.equal(p.$(".mark-box"), null);
    assert.ok(p.$('[name="cell-1-m_a"]').classList.contains("is-discussed"));
    assert.ok(p.$('[name="cell-1-m_a"] .icon-note, [name="cell-1-m_a"] svg'));
    const team = w
      .admin({ action: "admin.submissions", slug: f.slug })
      .submissions.find((s) => s.number === 1);
    assert.equal(team.progress.m_a.s, "discussed");
  },
);

test(
  "Progress: shares one matchMedia listener, prints desktop table from narrow viewports, " +
    "and does not promote unconfirmed note saves",
  async () => {
    const w = boot();
    const key = withList(w);
    const f = w.make("team_registration", "Projects", {
      progress: {
        from: key,
        milestones: values.map((v) => ({ id: v.value, label: v.label })),
      },
    });
    submit(w, f, person({ title: "Alpha", members: [] }));
    const p = await openAdmin(w, `#/f/${f.slug}`);

    let listeners = 0;
    const mq = {
      matches: true,
      onChange: null,
      addEventListener(type, fn) {
        if (type === "change") {
          listeners++;
          this.onChange = fn;
        }
      },
    };
    p.win.matchMedia = () => mq;

    p.click('[name="view-progress"]');
    await settle();
    assert.ok(p.$(".progress-phone"), "narrow viewport starts in phone layout");
    assert.equal(listeners, 1, "shared MediaQueryList registers one listener");

    // Repeated search rebuilds create new boards without adding extra matchMedia listeners.
    p.type('[name="search"]', "Alp");
    p.type('[name="search"]', "Alpha");
    p.type('[name="search"]', "");
    assert.equal(listeners, 1, "re-rendering board never leaks extra matchMedia listeners");

    // beforeprint swaps narrow phone view into the desktop table; afterprint restores phone view.
    p.win.dispatchEvent(new p.win.Event("beforeprint"));
    assert.ok(p.$(".progress-table"), "beforeprint renders full desktop table on narrow viewport");
    assert.equal(p.$(".progress-phone"), null);
    p.win.dispatchEvent(new p.win.Event("afterprint"));
    assert.ok(p.$(".progress-phone"), "afterprint restores phone layout");

    // Unconfirmed in-flight note save is never promoted into `saved` by a concurrent state click.
    mq.matches = false;
    mq.onChange();
    assert.ok(p.$(".progress-table"), "shared matchMedia change repaints connected board");

    let releaseNote;
    const origFetch = p.win.fetch;
    p.win.fetch = async (url, opts) => {
      const body = JSON.parse(opts.body);
      if (body.action === "admin.progress.mark" && body.teamNote !== undefined) {
        await new Promise((r) => {
          releaseNote = r;
        });
        return { json: async () => ({ ok: false, error: { code: "stale", message: "Conflict" } }) };
      }
      return origFetch(url, opts);
    };
    p.click('[name="cell-1-m_a"]');
    await settle();
    const area = p.$('.mark-box [name="teamNote"]');
    p.type(area, "Unsaved draft note");
    p.click('.mark-box [name="save-teamNote"]');
    await settle(2);
    // Concurrent state chip click while note save is still pending must not hide Save note.
    p.click('.mark-box [name="state-submitted"]');
    await settle(2);
    releaseNote();
    await settle(10);
    assert.equal(area.value, "Unsaved draft note", "failed note text stays intact for retry");
    assert.equal(
      p.$('.mark-box [name="save-teamNote"]').hidden,
      false,
      "Save note remains visible after failed note save",
    );
  },
);
