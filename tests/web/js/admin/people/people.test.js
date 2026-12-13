const test = require("node:test");
const assert = require("node:assert/strict");
const { openPage, helpers, settle } = require("../../../../harness/dom.js");
const { boot, openAdmin } = require("../../../../harness/admin-page.js");

test(
  "Clients: creates private links with column/size-alert/expiry options, " +
    "rotates or removes keys, and moves expiry",
  async () => {
    const w = boot();
    const f = w.make("reservation", "Seminar");
    const p = await openAdmin(w, "#/clients");

    // Link without access key, hiding Phone and disabling size alerts.
    p.click('[name="newClient"]');
    await settle(2);
    p.type('[name="clientName"]', "Dr. Ahmed");
    const all = p
      .$$(".dialog .check")
      .find((l) => l.textContent.includes("All forms"))
      .querySelector("input");
    all.checked = true;
    p.fire(all, "change");
    const phone = p
      .$$(".dialog .check")
      .find((l) => l.textContent === "Phone")
      .querySelector("input");
    phone.checked = true;
    p.fire(phone, "change");
    assert.deepEqual(
      [p.$('[name="withKey"]').checked, p.$('[name="showSizeAlerts"]').checked],
      [true, true],
    );
    p.$('[name="withKey"]').checked = false;
    p.fire(p.$('[name="withKey"]'), "change");
    p.$('[name="showSizeAlerts"]').checked = false;
    p.fire(p.$('[name="showSizeAlerts"]'), "change");
    p.clickText("Create link", p.$(".dialog"));
    await settle(10);
    assert.equal(p.$('[name="access-key"]'), null);
    const token1 = new URL(p.$(".link-box code").textContent).searchParams.get("t");
    const me1 = w.api({ action: "viewer.me", token: token1 });
    assert.equal(me1.client.name, "Dr. Ahmed");
    assert.deepEqual(
      me1.forms.map((x) => x.slug),
      [f.slug],
    );
    const saved1 = w.admin({ action: "admin.clients.list" }).clients[0];
    assert.deepEqual([saved1.hiddenColumns, saved1.showSizeAlerts], [["phone"], false]);
    p.clickText("Done", p.$(".dialog"));
    await settle(8);

    // Link with access key and 30-day expiry: validates missing date, shows/rotates/removes key,
    // extends expiry.
    w.setNow(Date.now());
    p.click('[name="newClient"]');
    await settle(2);
    p.type('[name="clientName"]', "Dr. Mona");
    const box = p
      .$$(".dialog .check")
      .find((l) => l.textContent.includes("Seminar"))
      .querySelector("input");
    box.checked = true;
    p.fire(box, "change");
    assert.equal(p.$('[name="link-end-none"]').getAttribute("aria-pressed"), "true");
    p.click('[name="link-end-date"]');
    await settle(1);
    p.clickText("Create link", p.$(".dialog"));
    await settle(6);
    assert.equal(w.admin({ action: "admin.clients.list" }).clients.length, 1);
    assert.ok(p.$(".dialog .extend-preview").textContent.includes("Pick the date"));

    p.click('[name="link-end-30"]');
    await settle(1);
    p.clickText("Create link", p.$(".dialog"));
    await settle(10);
    const key = p.$('[name="access-key"]').textContent;
    assert.match(key, /^\d{6}$/);
    const token2 = new URL(p.$(".link-box code").textContent).searchParams.get("t");
    assert.equal(w.api({ action: "viewer.me", token: token2 }).error.code, "key_needed");
    assert.equal(w.api({ action: "viewer.me", token: token2, accessKey: key }).ok, true);
    p.clickText("Done", p.$(".dialog"));
    await settle(8);

    const row2 = p.$$("[data-client]").find((r) => r.textContent.includes("Dr. Mona"));
    const made2 = w
      .admin({ action: "admin.clients.list" })
      .clients.find((c) => c.name === "Dr. Mona");
    assert.equal(Math.round((Date.parse(made2.expires) - Date.now()) / 86400000), 30);
    assert.ok(row2.querySelector('[data-label="Link & expiry"]').textContent.includes("Until"));

    // Show lost key returns same key without link.
    row2.querySelector('[name="show-key"]').click();
    await settle(8);
    assert.equal(p.$('[name="access-key"]').textContent, key);
    assert.equal(p.$(".dialog .link-box"), null);
    p.clickText("Done", p.$(".dialog"));
    await settle(2);

    // Rotate key invalidates old key.
    row2.querySelector('[name="new-key"]').click();
    await settle(2);
    p.clickText("Make new key", p.$("dialog[open]"));
    await settle(10);
    const fresh = p.$('[name="access-key"]').textContent;
    assert.equal(p.$(".dialog .link-box"), null);
    assert.equal(
      w.api({ action: "viewer.me", token: token2, accessKey: key }).error.code,
      "bad_access_key",
    );
    assert.equal(w.api({ action: "viewer.me", token: token2, accessKey: fresh }).ok, true);
    p.clickText("Done", p.$(".dialog"));
    await settle(8);

    // Expiry locks link until end date is cleared; removing key lets link open alone.
    w.setNow(Date.parse(made2.expires) + 86400000);
    p.win.App.admin.render();
    await settle(10);
    assert.equal(
      w.api({ action: "viewer.me", token: token2, accessKey: fresh }).error.code,
      "link_expired",
    );
    const row2Expired = p.$$("[data-client]").find((r) => r.textContent.includes("Dr. Mona"));
    assert.ok(
      row2Expired.querySelector('[data-label="Link & expiry"]').textContent.includes("Ended"),
    );
    row2Expired.querySelector('[name="change-end"]').click();
    await settle(2);
    p.click('[name="link-end-none"]');
    await settle(1);
    p.clickText("Save", p.$(".dialog"));
    await settle(10);
    assert.equal(w.api({ action: "viewer.me", token: token2, accessKey: fresh }).ok, true);

    const row2Open = p.$$("[data-client]").find((r) => r.textContent.includes("Dr. Mona"));
    row2Open.querySelector('[name="remove-key"]').click();
    await settle(2);
    p.clickText("Remove key", p.$("dialog[open]"));
    await settle(10);
    assert.equal(w.api({ action: "viewer.me", token: token2 }).ok, true);
    assert.ok(
      p
        .$$("[data-client]")
        .find((r) => r.textContent.includes("Dr. Mona"))
        .querySelector('[data-label="Access key"]')
        .textContent.includes("Not asked"),
    );
  },
);

test("Clients SWR: New private link dialog sees forms added during onFresh", async (t) => {
  const w = boot();
  w.make("reservation", "First Form");
  const dom = await openPage("admin.html", w, { hash: "#/clients" });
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
    if (body.action === "admin.clients.list" && releaseBg === "hold") {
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

  w.make("team_registration", "Freshly Added Form");
  clock += dom.window.App.readCache.FRESH_TTL_MS + 1000;
  releaseBg = "hold";
  await dom.window.App.admin.render();
  await settle(4);
  releaseBg();
  await settle(8);

  p.click('[name="newClient"]');
  await settle(2);
  assert.ok(
    p.$(".dialog").textContent.includes("Freshly Added Form"),
    "New private link dialog reads updated forms list after SWR onFresh",
  );
});

test(
  "Clients switchboard: 6-col table, category-grouped form picker, " +
    "role=switch permissions, and capability badges",
  async () => {
    const w = boot();
    w.make("reservation", "Seminar", { category: "Database" });
    w.make("team_registration", "HW Projects", { category: "Hardware" });
    const p = await openAdmin(w, "#/clients");

    p.click('[name="newClient"]');
    await settle(2);
    assert.deepEqual(
      p.$$(".dialog .client-form-group-title").map((n) => n.textContent),
      ["Database", "Hardware"],
      "groups form checkboxes by category when two or more categories exist",
    );
    p.type('[name="clientName"]', "Dr. Salma");
    const all = p
      .$$(".dialog .check")
      .find((l) => l.textContent.includes("All forms"))
      .querySelector("input");
    all.checked = true;
    p.fire(all, "change");
    const phone = p
      .$$(".dialog .check")
      .find((l) => l.textContent === "Phone")
      .querySelector("input");
    phone.checked = true;
    p.fire(phone, "change");

    // Permission switches use accessible role="switch" and save new capability flags.
    for (const name of [
      "canReview",
      "canConfigureMarks",
      "canAcceptSmallTeams",
      "showSizeAlerts",
    ]) {
      assert.equal(p.$(`.dialog [name="${name}"]`).getAttribute("role"), "switch", name);
    }
    for (const name of ["canReview", "canConfigureMarks", "canAcceptSmallTeams"]) {
      const sw = p.$(`.dialog [name="${name}"]`);
      sw.checked = true;
      p.fire(sw, "change");
    }
    p.$('.dialog [name="withKey"]').checked = false;
    p.fire(p.$('.dialog [name="withKey"]'), "change");

    // Progress access uses segmented radiogroup with arrow-key roving focus.
    const viewBtn = p.$('.dialog [name="progress-see"]');
    assert.equal(viewBtn.getAttribute("aria-checked"), "true");
    viewBtn.dispatchEvent(new p.win.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    assert.equal(p.$('.dialog [name="progress-mark"]').getAttribute("aria-checked"), "true");
    assert.equal(p.$('.dialog [name="progress"]').value, "mark");

    p.clickText("Create link", p.$(".dialog"));
    await settle(10);
    p.clickText("Done", p.$(".dialog"));
    await settle(8);

    const saved = w.admin({ action: "admin.clients.list" }).clients[0];
    assert.deepEqual(
      [saved.canReview, saved.canConfigureMarks, saved.canAcceptSmallTeams, saved.progress],
      [true, true, true, "mark"],
    );
    assert.equal(p.$$("thead th").length, 6, "consolidated 6-column Clients table");
    const row = p.$("[data-client]");
    const perms = row.querySelector('[data-label="Permissions"]').textContent;
    assert.ok(perms.includes("Reviews & marks"));
    assert.ok(perms.includes("Configures marks"));
    assert.ok(perms.includes("Accepts small teams"));
    assert.ok(perms.includes("Small-team alerts"));
    assert.ok(perms.includes("Progress: Mark"));
    assert.ok(perms.includes("Hides: phone"));
  },
);
