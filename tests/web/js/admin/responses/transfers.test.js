const test = require("node:test");
const assert = require("node:assert/strict");
const { settle } = require("../../../../harness/dom.js");
const { boot: bootWorld, openAdmin } = require("../../../../harness/admin-page.js");

function boot(rules = {}) {
  const w = bootWorld();
  const f = w.make("team_registration", "Projects");
  const base = w.admin({ action: "admin.forms.get", id: f.id }).form.rules;
  w.admin({
    action: "admin.forms.update",
    id: f.id,
    patch: {
      rules: {
        ...base,
        transfers: true,
        transferEmails: true,
        teamSize: { min: 2, max: 3 },
        ...rules,
      },
    },
  });
  w.slug = f.slug;
  return w;
}

const NAMES = {
  4230002: "سارة خالد حسن علي",
  4230003: "منى سعيد فؤاد علي",
  4230004: "هدى سمير نبيل علي",
};
const member = (code) => ({
  name: NAMES[code] || "ليلى أحمد محمود علي",
  phone: "01112345678",
  code: String(code),
  level: "صفر / الأولى",
  curriculum: "2020",
  section: "4C-TH1",
});
const team = (leader, codes, extra = {}) => ({
  action: "submit",
  slug: undefined,
  ...extra,
  data: {
    email: `l${leader}@b.com`,
    leader_name: "أحمد محمد محمود أحمد",
    leader_code: String(leader),
    phone: "01012345678",
    major: "حاسبات",
    level: "صفر / الأولى",
    section: "4C-TH1",
    curriculum: "2020",
    title: "Library",
    team_size: String(codes.length + 1),
    members: codes.map(member),
  },
});
const send = (w, req) => w.api({ ...req, slug: w.slug });
const rows = (w) => w.admin({ action: "admin.submissions", slug: w.slug });
const codesOf = (r) => r.data.members.map((m) => m.code);

/**
 * Team A (leader 4230001) holds 4230002 and 4230003; team B (leader 4230011)
 * asks for the leader of A.
 */
function leaderAsked(w) {
  const a = send(w, team(4230001, [4230002, 4230003]));
  const refused = send(w, team(4230011, [4230001]));
  const b = send(w, team(4230011, [4230001], { transfer: ["4230001"] }));
  return {
    a,
    b,
    refused,
    request: send(w, { action: "lookup", key: a.key }).transfers.incoming[0],
  };
}

const hidden = (el) => Boolean(el.closest("[hidden]"));

test(
  "Transfer dashboard: dependent transfer switches save cleanly and Responses " +
    "approves waiting requests",
  async () => {
    const w = boot({ transfers: false, transferEmails: undefined });
    const set = await openAdmin(w, `#/f/${w.slug}/settings`);
    set.click('[data-panel="Limits and checks"] .panel-head');
    assert.equal(hidden(set.$('[name="transfers"]')), false);
    const one = set.$('[name="uniqueAcrossForm"]');
    one.checked = false;
    set.fire(one, "change");
    assert.equal(hidden(set.$('[name="transfers"]')), true);
    one.checked = true;
    set.fire(one, "change");
    assert.equal(hidden(set.$('[name="transferEmails"]')), true);

    const box = set.$('[name="transfers"]');
    box.checked = true;
    set.fire(box, "change");
    const mail = set.$('[name="transferEmails"]');
    const phones = set.$('[name="transferPhones"]');
    const whatsapp = set.$('[name="transferWhatsapp"]');
    assert.deepEqual(
      [hidden(mail), mail.checked, phones.checked, hidden(whatsapp)],
      [false, false, false, true],
    );
    phones.checked = true;
    set.fire(phones, "change");
    assert.equal(hidden(whatsapp), false);
    whatsapp.checked = true;
    set.fire(whatsapp, "change");
    set.click('[name="save"]');
    await settle(12);
    const saved = w.admin({ action: "admin.forms.get", id: w.slug }).form.rules;
    assert.deepEqual(
      [
        saved.transfers,
        saved.transferEmails === true,
        saved.transferPhones,
        saved.transferWhatsapp,
      ],
      [true, false, true, true],
    );
    w.admin({
      action: "admin.forms.update",
      id: w.slug,
      patch: { rules: { ...saved, transferPhones: false, transferWhatsapp: false } },
    });

    const a = send(w, team(4230001, [4230002]));
    const b = send(w, team(4230011, [4230002, 4230004], { transfer: ["4230002"] }));
    const p = await openAdmin(w, `#/f/${w.slug}`);
    const row = p.$(".request-row");
    assert.ok(row.textContent.includes(NAMES[4230002]));
    assert.ok(row.textContent.includes(a.ref) && row.textContent.includes(b.ref));
    assert.equal(p.$('[name="under-min"]'), null);
    p.click('[name="transfer-approve"]');
    await settle(14);
    assert.equal(p.$(".request-row"), null);
    assert.ok(p.$('[name="under-min"]').textContent.includes(a.ref));
    assert.deepEqual(codesOf(rows(w).submissions[1]), ["4230004", "4230002"]);
  },
);

test(
  "Transfer dashboard: leader handover validates heir/email and lone-leader " +
    "approval cancels empty team",
  async () => {
    const w = boot();
    const { a, b } = leaderAsked(w);
    const p = await openAdmin(w, `#/f/${w.slug}`);
    assert.ok(p.$(".request-row").textContent.includes(a.ref));
    assert.ok(p.$(".request-row").textContent.includes(b.ref));
    p.click('[name="transfer-approve"]');
    await settle(6);
    assert.ok(p.$("dialog[open].dialog"));
    p.click('[name="confirm-yes"]');
    await settle(4);
    assert.equal(p.$$(".handover .error").length, 2);
    assert.equal(rows(w).transfers.length, 1);
    p.pick("handover-leader", "4230003");
    p.type('[name="handover-email"]', "new@b.com");
    p.click('[name="confirm-yes"]');
    await settle(14);
    assert.equal(p.$("dialog[open]"), null);
    assert.equal(p.$(".request-row"), null);
    const [teamA, teamB] = rows(w).submissions;
    assert.deepEqual(
      [teamA.data.leader_code, teamA.data.email, codesOf(teamA)],
      ["4230003", "new@b.com", ["4230002"]],
    );
    assert.deepEqual(codesOf(teamB), ["4230001"]);

    const lone = boot();
    const asked = leaderAsked(lone);
    lone.admin({
      action: "admin.forms.update",
      id: lone.slug,
      patch: {
        rules: {
          ...lone.admin({ action: "admin.forms.get", id: lone.slug }).form.rules,
          teamSize: { min: 1, max: 3 },
        },
      },
    });
    send(lone, { action: "update", key: asked.a.key, data: team(4230001, []).data });
    const q = await openAdmin(lone, `#/f/${lone.slug}`);
    assert.ok(q.$(".request-row").textContent.includes(asked.a.ref));
    assert.ok(q.$('[name="transfer-approve"]').textContent.includes("cancel"));
    q.click('[name="transfer-approve"]');
    await settle(4);
    q.click('[name="confirm-yes"]');
    await settle(14);
    const live = rows(lone).submissions;
    assert.deepEqual(
      live.map((r) => [r.ref, codesOf(r)]),
      [[asked.b.ref, ["4230001"]]],
    );
  },
);

test(
  "Transfer dashboard: stale decision errors reload the transfer list " +
    "after toasting the reason",
  async () => {
    for (const code of ["transfer_empty_confirm", "transfer_heir", "transfer_gone"]) {
      const w = boot();
      const { a } = leaderAsked(w);
      const p = await openAdmin(w, `#/f/${w.slug}`);
      const A = p.win.App.admin;
      const R = A.responses;
      let reloads = 0;
      const origCall = A.call;
      A.call = async (action, extra, opts) => {
        if (action === "admin.transfer.decide") {
          const err = new Error("Stale transfer state: " + code);
          err.code = code;
          throw err;
        }
        return origCall(action, extra, opts);
      };
      const container = p.win.document.createElement("div");
      const [transfer] = rows(w).transfers;
      const page = {
        form: w.admin({ action: "admin.forms.get", id: w.slug }).form,
        all: rows(w).submissions,
        transfers: [transfer],
        needsBox: container,
        reload: () => {
          reloads++;
        },
      };
      R.paintNeeds(page);
      container.querySelector('[name="transfer-reject"]').click();
      await settle(8);
      assert.equal(reloads, 1, `${code} triggers page reload to clear stale row`);
      assert.ok(p.text().includes("Stale transfer state: " + code), `${code} shows error toast`);
      assert.ok(a.ok);
    }
  },
);
