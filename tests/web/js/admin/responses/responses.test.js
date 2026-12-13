const test = require("node:test");
const assert = require("node:assert/strict");
const { openPage, helpers, settle } = require("../../../../harness/dom.js");
const {
  ID,
  boot,
  openAdmin,
  person,
  member,
  submit,
} = require("../../../../harness/admin-page.js");

test(
  "Responses: team blocks show members/links, deduplicate People, preserve " +
    "numbers across delete/search, and save status",
  async () => {
    const w = boot();
    const tasks = w.make("task_submission", "Tasks", {
      rules: {
        uniqueBy: "",
        uniqueAcrossForm: false,
        driveCheck: "off",
        maxSubmissions: null,
        teamSize: { min: 1, max: 5 },
      },
    });
    const link = (c) => `https://docs.google.com/presentation/d/${ID(c)}/edit`;
    submit(
      w,
      tasks,
      person({
        title: "Task 1",
        link: link("a"),
        members: [member("سارة خالد حسن علي", "4230002")],
      }),
    );
    w.advanceDays(0.01);
    submit(
      w,
      tasks,
      person({
        title: "Task 2",
        link: link("b"),
        members: [member("سارة خالد حسن علي", "4230002"), member("منى أشرف كمال فؤاد", "4230003")],
      }),
    );
    w.advanceDays(0.01);
    submit(
      w,
      tasks,
      person({
        leader_code: "4230020",
        leader_name: "ياسر محمود عادل سمير",
        title: "Task 3",
        link: link("c"),
        members: [],
      }),
    );
    const second = w.admin({ action: "admin.submissions", slug: tasks.slug }).submissions[1];
    w.admin({ action: "admin.submission.delete", slug: tasks.slug, submissionId: second.id });

    const p = await openAdmin(w, `#/f/${tasks.slug}`);
    const blocks = p.$$(".block");
    assert.equal(blocks.length, 2);
    assert.deepEqual(
      blocks.map((b) => b.querySelectorAll(".mini tbody tr").length),
      [2, 1],
    );
    assert.ok(blocks[0].querySelector("tr.leader"));
    assert.equal(blocks[0].querySelector(".block-side a").getAttribute("href"), link("a"));
    assert.ok(blocks[0].querySelectorAll(".mini thead th")[2].textContent.includes("Section"));
    assert.deepEqual(
      p.$$(".team-no").map((n) => n.textContent),
      ["Team 1", "Team 3"],
    );
    assert.equal(p.$('[data-stat="people"]').textContent, "3People");

    // Search filters without renumbering or changing form-wide People count; status saves.
    p.type('[name="search"]', "task 3");
    await settle(2);
    assert.equal(p.$$(".block").length, 1);
    assert.deepEqual(
      p.$$(".team-no").map((n) => n.textContent),
      ["Team 3"],
    );
    assert.equal(p.$('[data-stat="people"]').textContent, "3People");
    const sel = p.$(".block select");
    sel.value = "approved";
    p.fire(sel, "change");
    await settle(8);
    const row = w
      .admin({ action: "admin.submissions", slug: tasks.slug })
      .submissions.find((s) => s.title === "Task 3");
    assert.equal(row.status, "approved");
  },
);

test("Responses: small teams are listed by level and marked on their card", async () => {
  const w = boot();
  const f = w.make("team_registration", "Projects");
  const team = (code, title, codes) => {
    w.advanceDays(0.01);
    submit(
      w,
      f,
      person({
        leader_code: code,
        title,
        members: codes.map((c) => member("سارة خالد حسن علي", c)),
      }),
    );
  };
  team("4230001", "Alpha", []);
  team("4230002", "Beta", ["4230011", "4230012"]);
  team("4230003", "Gamma", ["4230013", "4230014", "4230015", "4230016"]);
  let p = await openAdmin(w, `#/f/${f.slug}`);
  assert.equal(p.$(".size-alerts"), null, "nothing until a warning is switched on");
  assert.equal(p.$('[name="size-tag"]'), null);

  w.admin({
    action: "admin.forms.update",
    id: f.id,
    patch: {
      rules: {
        sizeAlerts: {
          critical: { on: true, below: 3 },
          warning: { on: true, below: 5 },
        },
      },
    },
  });
  p = await openAdmin(w, `#/f/${f.slug}`);
  assert.equal(
    p.$('.requests [name="size-alert-critical"]').textContent,
    "Critical: one team has fewer than 3 people: Team 1.",
  );
  assert.equal(
    p.$('.requests [name="size-alert-warning"]').textContent,
    "Warning: one team has fewer than 5 people: Team 2.",
  );
  assert.deepEqual(
    p.$$(".team-card").map((c) => {
      const t = c.querySelector('[name="size-tag"]');
      return t ? t.textContent : "";
    }),
    ["Critical", "Warning", ""],
  );
});

test(
  "Details: shows/resets/extends student key individually and persists " + "confirmEmail switch",
  async () => {
    const w = boot();
    const f = w.make("team_registration", "Projects");
    const first = submit(w, f, person({ leader_code: "4230001", title: "Alpha", members: [] }));
    submit(w, f, person({ leader_code: "4230002", title: "Library", members: [] }));
    const before = w.admin({ action: "admin.keys.list", slug: f.slug }).keys;
    const p = await openAdmin(w, `#/f/${f.slug}`);
    p.clickText("Details", p.$('[data-ref="' + before[0].ref + '"]'));
    await settle(4);
    assert.ok(p.$(".dialog").textContent.includes(before[0].ref));
    assert.ok(p.$(".detail").textContent.includes("Key works"));

    p.click('[name="show-key"]');
    await settle(6);
    assert.equal(p.$(".key-inline").textContent, first.key);

    p.click('[name="extend-key"]');
    await settle(8);
    assert.equal(p.$('[name="which-all"]'), null);
    p.click('[name="extend-3"]');
    await settle(1);
    p.click('[name="extend-go"]');
    await settle(10);
    const afterExt = w.admin({ action: "admin.keys.list", slug: f.slug }).keys;
    assert.equal(
      Date.parse(afterExt[0].keyExpires) - Date.parse(before[0].keyExpires),
      3 * 86400000,
    );
    assert.equal(afterExt[1].keyExpires, before[1].keyExpires);

    p.clickText("Reset key", p.$(".dialog"));
    await settle(8);
    const fresh = p.$(".key-reveal").textContent;
    assert.match(fresh, /^\d{5}$/);
    assert.equal(w.api({ action: "lookup", slug: f.slug, key: first.key }).error.code, "bad_key");
    assert.equal(w.api({ action: "lookup", slug: f.slug, key: fresh }).ok, true);

    const q = await openAdmin(w, `#/f/${f.slug}/settings`);
    const box = q.$('[name="confirmEmail"]');
    box.checked = false;
    q.fire(box, "change");
    q.click('[name="save"]');
    await settle(12);
    assert.equal(
      w.admin({ action: "admin.forms.get", id: f.id }).form.notifications.confirmEmail,
      false,
    );
  },
);

test(
  "WhatsApp & cards: paste/match/review workflow, responsive data-labels, and " +
    "day-sheet split menu",
  async () => {
    const w = boot();
    const f = w.make("whatsapp_registration", "Groups");
    w.api({
      action: "submit",
      slug: f.slug,
      data: {
        email: "a@b.com",
        name: "أحمد محمد محمود أحمد",
        phone: "01012345678",
        code: "4230999",
        level: "صفر / الأولى",
        major: "حاسبات",
        group: "A",
        section: "21",
        schedule: `https://drive.google.com/file/d/${ID("s")}/view`,
      },
    });
    const p = await openAdmin(w, `#/f/${f.slug}`);
    assert.ok(p.$(".split"));
    p.type('[name="paste"]', "Sara Ali +20 10 1234 5678\nStranger 01155555555\nno number here");
    p.click('[name="import"]');
    await settle(12);
    const reqs = p.$$(".req");
    assert.equal(reqs.length, 2);
    assert.ok(reqs[0].textContent.includes("Matched"));
    assert.ok(reqs[1].textContent.includes("No match"));
    p.click(reqs[0]);
    await settle(2);
    assert.ok(p.$(".detail").textContent.includes("4230999"));
    assert.ok(p.$("iframe.preview").getAttribute("src").includes(ID("s")));
    p.click('[name="approve"]');
    await settle(12);
    assert.ok(p.text().includes('Finish "Timetable check" first'));
    assert.equal(
      w.admin({ action: "admin.submissions", slug: f.slug }).submissions[0].review.group,
      "pending",
    );

    const step1 = p.$('.detail select[aria-label^="Timetable check"]');
    step1.value = "approved";
    p.fire(step1, "change");
    await settle(10);
    p.click('[name="approve"]');
    await settle(12);
    assert.deepEqual(w.admin({ action: "admin.submissions", slug: f.slug }).submissions[0].review, {
      schedule: "approved",
      group: "approved",
    });
    p.click('[data-filter="approved"]');
    await settle(2);
    assert.equal(p.$$(".req").length, 1);

    // Responsive data-label attributes, tappable tel: link, live filtered count, and Clear filters.
    p.clickText("All registrations");
    await settle(6);
    const labels = p
      .$$(".data-table.cards tbody tr:first-child td[data-label]")
      .map((c) => c.dataset.label);
    assert.deepEqual(labels.slice(0, 5), ["Code", "Phone", "Group", "Section", "Timetable"]);
    assert.equal(labels[labels.length - 1], "Status");
    assert.match(p.$(".data-table.cards tbody td.tel a").getAttribute("href"), /^tel:/);
    assert.equal(p.$(".toolbar-count").hidden, true, "count hidden when unfiltered");
    p.type('[name="search"]', "no-such-person-xyz");
    assert.equal(p.$(".toolbar-count").hidden, false);
    assert.equal(p.$(".toolbar-count").textContent, "0 of 1");
    assert.ok(p.$('[name="clear-filters"]'), "empty filtered state offers Clear filters");
    p.click('[name="clear-filters"]');
    assert.equal(p.$('[name="search"]').value, "");
    assert.equal(p.$(".toolbar-count").hidden, true);
    assert.equal(p.$$(".data-table.cards tbody tr").length, 1);

    w.admin({
      action: "admin.clients.create",
      name: "Dr. Ahmed",
      forms: [f.slug],
      withKey: false,
    });
    const clients = await openAdmin(w, "#/clients");
    assert.deepEqual(
      clients.$$(".data-table.cards tbody td[data-label]").map((c) => c.dataset.label),
      ["Forms", "Permissions", "Link & expiry", "Access key"],
    );

    // Day-sheet export option appears only once a reservation has days.
    const seminar = w.admin({
      action: "admin.forms.create",
      type: "reservation",
      title: "Seminar",
      term: "Fall 2027",
    }).form;
    assert.equal((await openAdmin(w, `#/f/${seminar.slug}`)).$('[name="export-day-sheet"]'), null);
    w.admin({
      action: "admin.forms.update",
      id: seminar.id,
      patch: {
        slots: {
          days: [{ label: "Sunday", date: "2027-11-14", times: ["12:30 - 12:50"] }],
          capacity: 1,
        },
      },
    });
    const res = await openAdmin(w, `#/f/${seminar.slug}`);
    assert.ok(res.$('.split-action [name="export-day-sheet"]'));
    res.click('[name="export-day-sheet"]');
    await settle(4);
    const dlg = res.$("dialog[open]");
    assert.ok(
      dlg.querySelector("select") &&
        dlg.querySelector('[name="printDay"]') &&
        dlg.querySelector('input[type="checkbox"]'),
    );
  },
);

test(
  "Responses: Download all hides when empty, batches team refs, reports " +
    "missed items, and saves zip",
  async () => {
    const w = boot();
    const f = w.make("task_submission", "Tasks", { rules: { driveCheck: "off" } });
    const empty = await openAdmin(w, "#/f/" + f.slug + "/responses");
    assert.equal(empty.$('[name="download-all"]'), null);

    w.drive.addFile({
      id: ID("a"),
      name: "clean.pdf",
      mime: "application/pdf",
      bytes: "%PDF",
    });
    w.drive.addFile({
      id: ID("b"),
      name: "Quiz",
      mime: "application/vnd.google-apps.form",
    });
    submit(
      w,
      f,
      person({
        leader_code: "4230001",
        title: "Task 1",
        link: `https://drive.google.com/file/d/${ID("a")}/view`,
        members: [],
      }),
    );
    submit(
      w,
      f,
      person({
        leader_code: "4230002",
        title: "Forms",
        link: `https://drive.google.com/file/d/${ID("b")}/view`,
        members: [],
      }),
    );
    w.fetch = (url, opts) => {
      const [, from, to] = /bytes=(\d+)-(\d+)/.exec(opts.headers.Range).map(Number);
      const buf = w.drive.files.get(/files\/([\w-]+)\?/.exec(url)[1]).buf.slice(from, to + 1);
      return { getResponseCode: () => 206, getContent: () => Array.from(buf) };
    };
    const p = await openAdmin(w, "#/f/" + f.slug + "/responses");
    const teamReqs = [];
    const baseFetch = p.win.fetch;
    p.win.fetch = async (url, opts) => {
      const body = JSON.parse(opts.body);
      if (body.action === "admin.download.team") teamReqs.push(body);
      return baseFetch(url, opts);
    };
    const saved = [];
    p.win.URL.createObjectURL = (blob) => {
      saved.push(blob);
      return "blob:zip";
    };
    p.win.URL.revokeObjectURL = () => {};
    p.win.HTMLAnchorElement.prototype.click = function () {};
    p.click('[name="download-all"]');
    await settle(2);
    p.click('[name="download-start"]');
    await settle(30);
    assert.equal(teamReqs.length, 1, "all teams processed in one batched admin.download.team call");
    assert.equal(teamReqs[0].refs.length, 2);
    assert.ok(p.$(".dialog").textContent.includes("1 file packed"));
    assert.ok(p.$(".download-missed").textContent.includes("cannot be downloaded"));
    p.click('[name="save-part-0"]');
    await settle(12);
    assert.equal(saved.length, 1);
    assert.ok(saved[0].size > 100);
  },
);

test(
  "Responses: uses form from admin.submissions without calling admin.forms.get " +
    "and caches matching tab toggles",
  async () => {
    const w = boot();
    const f = w.make("whatsapp_registration", "Groups");
    const dom = await openPage("admin.html", w, { hash: `#/f/${f.slug}` });
    const actions = [];
    dom.window.fetch = async (_url, opts) => {
      const body = JSON.parse(opts.body);
      actions.push(body.action);
      const res = w.api(body);
      if (body.action === "admin.submissions") {
        res.form = w.admin({ action: "admin.forms.get", id: body.slug }).form;
      }
      return { json: async () => res };
    };
    dom.window.App.api.setPin("4321");
    await dom.window.App.admin.start();
    await settle(10);
    const p = helpers(dom.window);
    assert.equal(actions.includes("admin.forms.get"), false, "no separate admin.forms.get call");
    assert.equal(
      actions.filter((a) => a === "admin.matching.list").length,
      0,
      "matching hydrates from inline admin.submissions payload with zero extra calls",
    );
    p.click('[name="tab-list"]');
    await settle(4);
    p.click('[name="tab-matching"]');
    await settle(4);
    assert.equal(
      actions.filter((a) => a === "admin.matching.list").length,
      0,
      "toggling back to Matching reuses cached matching data",
    );
    dom.window.close();
  },
);

test(
  "Responses: syncs Matching and All registrations in both directions " +
    "and refreshes toolbar and errors on reload",
  async () => {
    const w = boot();
    const f = w.make("whatsapp_registration", "Groups");
    w.api({
      action: "submit",
      slug: f.slug,
      data: {
        email: "a@b.com",
        name: "أحمد محمد محمود أحمد",
        phone: "01012345678",
        code: "4230999",
        level: "صفر / الأولى",
        major: "حاسبات",
        group: "A",
        section: "21",
        schedule: `https://drive.google.com/file/d/${ID("s")}/view`,
      },
    });
    const p = await openAdmin(w, `#/f/${f.slug}`);
    p.type('[name="paste"]', "Student A 01012345678");
    p.click('[name="import"]');
    await settle(10);
    p.click(p.$(".req"));
    await settle(2);

    // Edit review step 1 in Matching detail, then switch to All registrations: stays synced.
    const matchSel = p.$('.detail select[aria-label^="Timetable check"]');
    matchSel.value = "approved";
    p.fire(matchSel, "change");
    await settle(8);
    p.click('[name="tab-list"]');
    await settle(4);
    assert.equal(
      p.$('tbody select[aria-label^="Timetable check"]').value,
      "approved",
      "Matching review edit synced into All registrations",
    );

    // Edit review step 1 inside All registrations: must invalidate Matching cache.
    let matchingListCalls = 0;
    const baseFetch = p.win.fetch;
    p.win.fetch = async (url, opts) => {
      const body = JSON.parse(opts.body);
      if (body.action === "admin.matching.list") matchingListCalls++;
      return baseFetch(url, opts);
    };
    const listSel = p.$('tbody select[aria-label^="Timetable check"]');
    listSel.value = "rejected";
    p.fire(listSel, "change");
    await settle(8);
    p.click('[name="tab-matching"]');
    await settle(8);
    assert.equal(matchingListCalls, 1, "All registrations review edit invalidated Matching cache");

    // Refresh error shows toast via A.fail cleanly without unhandled rejection.
    p.win.fetch = async () => ({
      json: async () => ({ ok: false, error: { code: "server_error", message: "Refresh failed" } }),
    });
    p.clickText("Refresh");
    await settle(8);
    assert.ok(p.$(".toast-err"), "failed Refresh surfaces toast error");
    assert.ok(p.$(".toast-err").textContent.includes("Refresh failed"));

    // Toolbar refreshes Download all visibility when empty state flips across delete and Refresh.
    const teamForm = w.make("team_registration", "Projects");
    submit(w, teamForm, person({ title: "Project 1", members: [] }));
    const tp = await openAdmin(w, `#/f/${teamForm.slug}`);
    assert.ok(tp.$('[name="download-all"]'), "Download all shown with 1 team");
    tp.click('[name="details"]');
    await settle(2);
    tp.clickText("Cancel team", tp.$(".dialog"));
    await settle(2);
    tp.click("dialog[open] .btn-danger");
    await settle(10);
    assert.equal(tp.$('[name="download-all"]'), null, "Download all hidden once last team deleted");

    submit(w, teamForm, person({ leader_code: "4230005", title: "Project 2", members: [] }));
    tp.clickText("Refresh");
    await settle(10);
    assert.ok(tp.$('[name="download-all"]'), "Download all reappears after Refresh loads a team");
  },
);

test("Responses SWR: preserves WhatsApp paste input and syncs form header", async (t) => {
  const w = boot();
  const wa = w.make("whatsapp_registration", "Group A");
  const dom = await openPage("admin.html", w, { hash: `#/f/${wa.slug}` });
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
    if (body.action === "admin.submissions" && releaseBg === "hold") {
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

  // Server closes form while local cache is stale and admin pastes join numbers.
  w.admin({ action: "admin.forms.update", id: wa.id, patch: { status: "closed" } });
  clock += dom.window.App.readCache.FRESH_TTL_MS + 1000;
  releaseBg = "hold";
  await dom.window.App.admin.render();
  await settle(4);
  assert.equal(typeof releaseBg, "function");

  p.type('[name="paste"]', "01012345678");
  releaseBg();
  await settle(6);
  assert.equal(
    p.$('[name="paste"]').value,
    "01012345678",
    "onFresh must not wipe pasted WhatsApp numbers",
  );

  // Clearing paste box and refreshing updates the mounted formHead status selector.
  p.type('[name="paste"]', "");
  clock += dom.window.App.readCache.FRESH_TTL_MS + 1000;
  releaseBg = "hold";
  await dom.window.App.admin.render();
  await settle(4);
  releaseBg();
  await settle(8);
  assert.equal(
    p.$('select[name="status"]').value,
    "closed",
    "onFresh replaces formHead so Status reflects latest server form",
  );
});

test("Responses: admin accepts and undoes small teams in place", async () => {
  const w = boot();
  const f = w.make("team_registration", "Projects", {
    rules: {
      teamSize: { min: 1, max: 5 },
      sizeAlerts: { critical: { on: true, below: 2 }, warning: { on: true, below: 4 } },
    },
  });
  submit(w, f, person({ title: "Solo Team", members: [] }));

  const p = await openAdmin(w, `#/f/${f.slug}`);
  assert.ok(p.$('[name="size-tag"]'));
  assert.ok(p.$(".requests"), "small-team alert banner shown before approval");
  const blockBefore = p.$(".block");

  p.click('[name="size-accept"]');
  await settle(10);
  assert.equal(p.$(".block"), blockBefore, "card updates in place without rerendering list");
  assert.ok(p.$('[name="size-accepted"]').textContent.includes("Small team accepted"));
  assert.equal(p.$(".requests"), null, "banner clears once small team accepted");
  assert.equal(
    w.admin({ action: "admin.submissions", slug: f.slug }).submissions[0].sizeAccepted.by,
    "admin",
  );

  p.click('[name="size-accept-undo"]');
  await settle(10);
  assert.ok(p.$('[name="size-tag"]'));
  assert.ok(p.$(".requests"), "banner returns when acceptance is undone");
  assert.equal(
    w.admin({ action: "admin.submissions", slug: f.slug }).submissions[0].sizeAccepted,
    null,
  );
});

test("Cancel team: team card header Cancel warns about codes and linked bookings", async () => {
  const w = boot();
  const teamForm = w.make("team_registration", "Projects");
  submit(w, teamForm, person({ title: "Alpha Project", members: [] }));
  const p = await openAdmin(w, `#/f/${teamForm.slug}`);
  assert.equal(p.$$(".block").length, 1);
  p.click('[name="cancel-submission"]');
  await settle(2);
  const dlg = p.$("dialog[open]");
  assert.ok(dlg.textContent.includes("Cancel team"));
  assert.ok(dlg.textContent.includes("frees every member's student code"));
  assert.ok(dlg.textContent.includes("cancels any linked bookings"));
  p.click("dialog[open] .btn-danger");
  await settle(10);
  assert.equal(p.$$(".block").length, 0);
});
