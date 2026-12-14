const test = require("node:test");
const assert = require("node:assert/strict");
const { settle } = require("../../../harness/dom.js");
const { boot, open, AR_NAME, fillAbout, fillStudy } = require("../../../harness/form-page.js");

/**
 * A form that lets a leader ask for a member of another team, with team A (two
 * members) saved.
 */
function bootTransfers() {
  const w = boot();
  const rules = w.admin({ action: "admin.forms.get", id: w.form.id }).form.rules;
  w.admin({
    action: "admin.forms.update",
    id: w.form.id,
    patch: { rules: { ...rules, transfers: true } },
  });
  const mate = (name, code) => ({
    name,
    phone: "01112345678",
    code,
    level: "صفر / الأولى",
    curriculum: "2020",
    section: "4C-TH1",
  });
  w.teamA = w.api({
    action: "submit",
    slug: w.form.slug,
    data: {
      email: "a@example.com",
      leader_name: AR_NAME,
      leader_code: "4230001",
      phone: "01012345678",
      major: "حاسبات",
      level: "صفر / الأولى",
      section: "4C-TH1",
      curriculum: "2020",
      title: "Compiler",
      team_size: "3",
      members: [mate("سارة خالد حسن علي", "4230002"), mate("منى سعيد فؤاد علي", "4230003")],
    },
  });
  return w;
}

/**
 * Registers team B from the page with one member, and stops on the review page.
 */
async function teamBWith(w, code) {
  const p = await open(w);
  await fillAbout(p);
  p.submitForm();
  await settle();
  await fillStudy(p);
  p.submitForm();
  await settle();
  p.pick("team_size", "2");
  await settle();
  p.type('[name="members.0.name"]', "سارة خالد حسن علي");
  p.type('[name="members.0.phone"]', "01112345678");
  p.type('[name="members.0.code"]', code);
  p.submitForm();
  await settle();
  p.type('[name="title"]', "Library System");
  p.submitForm();
  await settle();
  return p;
}

async function openWithKey(w, key) {
  const p = await open(w);
  p.clickText("Edit or cancel with your key");
  await settle();
  p.type("#key-input", key);
  p.submitForm();
  await settle(10);
  return p;
}

test(
  "Transfer: member request decline/confirm, pending cancel, and leader " +
    "defer/approve/reject flow",
  async () => {
    const w = bootTransfers();
    const p = await teamBWith(w, "4230002");
    p.submitForm();
    await settle(12);
    const dialog = p.$("dialog[open].dialog");
    assert.ok(dialog.textContent.includes(w.teamA.ref));
    p.clickText("Go back", dialog);
    await settle(4);
    assert.equal(p.$("#ticket"), null);
    assert.equal(p.$(".trail .is-current .trail-label").textContent, "Team members");

    // Confirm request -> registers without member, shows pending note, and can cancel.
    p.submitForm();
    await settle();
    p.submitForm();
    await settle();
    p.submitForm();
    await settle(12);
    p.clickText("Ask the leader", p.$("dialog[open].dialog"));
    await settle(14);
    assert.ok(p.$("#ticket"));
    assert.ok(p.$('[name="transfer-sent"]').textContent.includes("4230002"));
    const keyB = p
      .$$(".key-digit")
      .map((d) => d.textContent)
      .join("");
    const bCancel = await openWithKey(w, keyB);
    assert.ok(bCancel.$('[data-transfer="pending"]').textContent.includes(w.teamA.ref));
    bCancel.click('[name="transfer-cancel"]');
    await settle(8);
    assert.equal(bCancel.$(".transfer-notes"), null);
    assert.equal(w.admin({ action: "admin.submissions", slug: w.form.slug }).transfers.length, 0);

    // Ask again via edit; leader defers, then approves -> member moves to Team B.
    assert.equal(
      w.api({
        action: "update",
        slug: w.form.slug,
        key: keyB,
        data: {
          ...w.admin({ action: "admin.submissions", slug: w.form.slug }).submissions[1].data,
          team_size: "2",
          members: [
            {
              name: "سارة خالد حسن علي",
              phone: "01112345678",
              code: "4230002",
              level: "صفر / الأولى",
              curriculum: "2020",
              section: "4C-TH1",
            },
          ],
        },
        transfer: ["4230002"],
      }).ok,
      true,
    );
    const a = await openWithKey(w, w.teamA.key);
    assert.ok(a.$("dialog[open].dialog").textContent.includes("4230002"));
    a.click('[name="transfer-later"]');
    await settle(4);
    assert.equal(a.$("dialog[open]"), null);
    assert.ok(a.$('[data-transfer="incoming"]'));
    a.click('[name="transfer-answer"]');
    await settle(4);
    a.click('[name="transfer-approve"]');
    await settle(12);
    assert.equal(a.$(".transfer-notes"), null);
    const rows = w.admin({ action: "admin.submissions", slug: w.form.slug }).submissions;
    assert.deepEqual(
      rows.map((r) => r.data.members.map((m) => m.code)),
      [["4230003"], ["4230002"]],
    );
    const bAfter = await openWithKey(w, keyB);
    assert.ok(bAfter.$('[data-transfer="approved"]').textContent.includes("4230002"));

    // Rejecting keeps the member on Team A.
    const wRej = bootTransfers();
    const pr = await teamBWith(wRej, "4230003");
    pr.submitForm();
    await settle(12);
    pr.clickText("Ask the leader", pr.$("dialog[open].dialog"));
    await settle(14);
    const ar = await openWithKey(wRej, wRej.teamA.key);
    ar.click('[name="transfer-reject"]');
    await settle(12);
    assert.equal(
      wRej.admin({ action: "admin.submissions", slug: wRej.form.slug }).submissions[0].data.members
        .length,
      2,
    );
  },
);

test(
  "Transfer: leader handover validates heir/email and instructs key pass-on, " +
    "while lone leader is refused",
  async () => {
    const w = bootTransfers();
    // Lone leader cannot be asked for at all.
    w.api({
      action: "submit",
      slug: w.form.slug,
      data: {
        email: "c@example.com",
        leader_name: AR_NAME,
        leader_code: "4230050",
        phone: "01012345678",
        major: "حاسبات",
        level: "صفر / الأولى",
        section: "4C-TH1",
        curriculum: "2020",
        title: "Parser",
        team_size: "1",
        members: [],
      },
    });
    const loneTry = await teamBWith(w, "4230050");
    loneTry.submitForm();
    await settle(12);
    assert.equal(loneTry.$("dialog[open]"), null);
    assert.ok(loneTry.text().includes("4230050") && loneTry.text().includes("no other member"));

    // Leader with members can be requested and hands over on approval.
    const p = await teamBWith(w, "4230001");
    p.submitForm();
    await settle(12);
    const offer = p.$("dialog[open].dialog");
    assert.ok(offer.textContent.includes(`4230001`) && offer.textContent.includes(w.teamA.ref));
    p.clickText("Ask the leader", offer);
    await settle(14);
    const subs = w.admin({ action: "admin.submissions", slug: w.form.slug }).submissions;
    const refB = subs[subs.length - 1].ref;

    const a = await openWithKey(w, w.teamA.key);
    const dialog = a.$("dialog[open].dialog");
    assert.deepEqual(
      a.$$('[name="handover-leader"]', dialog).map((r) => [r.value, r.checked]),
      [
        ["4230002", false],
        ["4230003", false],
      ],
    );
    a.click('[name="transfer-approve"]');
    await settle(4);
    assert.ok(a.$("dialog[open]"));
    assert.equal(a.$$(".handover .error").length, 2);
    a.pick("handover-leader", "4230003");
    a.type('[name="handover-email"]', "not an email");
    a.click('[name="transfer-approve"]');
    await settle(4);
    assert.equal(a.$('[name="handover-email"]').value, "not an email");

    a.type('[name="handover-email"]', "mona@example.com");
    a.click('[name="transfer-approve"]');
    await settle(12);
    assert.equal(a.$("dialog[open]"), null);
    assert.ok(a.text().includes(refB));
    assert.ok(a.$('[name="moved-note"]').textContent.includes(w.teamA.key));
    const after = w.admin({ action: "admin.submissions", slug: w.form.slug }).submissions;
    assert.deepEqual(
      [after[0].data.leader_code, after[0].data.email, after[0].data.members.map((m) => m.code)],
      ["4230003", "mona@example.com", ["4230002"]],
    );
    assert.deepEqual(
      after[after.length - 1].data.members.map((m) => m.code),
      ["4230001"],
    );
  },
);

test(
  "Transfer: the phone of the other leader shows with a waiting " +
    "request, with Copy, and as a WhatsApp link when the form says so",
  async () => {
    const w = bootTransfers();
    const setRules = (more) =>
      w.admin({
        action: "admin.forms.update",
        id: w.form.id,
        patch: {
          rules: {
            ...w.admin({ action: "admin.forms.get", id: w.form.id }).form.rules,
            ...more,
          },
        },
      });
    setRules({ transferPhones: true });
    const p = await teamBWith(w, "4230002");
    p.submitForm();
    await settle(12);
    assert.equal(p.$("dialog[open] .leader-contact"), null, "no number before the team has asked");
    p.clickText("Ask the leader", p.$("dialog[open].dialog"));
    await settle(14);
    const sent = p.$('[name="transfer-sent"] .leader-contact');
    assert.ok(
      sent.textContent.includes(`Leader of team ${w.teamA.ref}:`) &&
        sent.textContent.includes("01012345678"),
    );
    assert.equal(sent.querySelector("a"), null, "plain text while the WhatsApp switch is off");
    assert.equal(sent.querySelector('[name="copy-phone"]').textContent, "Copy number");
    let copied = "";
    Object.defineProperty(p.win.navigator, "clipboard", {
      value: {
        writeText: async (text) => {
          copied = text;
        },
      },
      configurable: true,
    });
    p.click('[name="copy-phone"]');
    await settle(4);
    assert.equal(copied, "01012345678");
    assert.ok(p.$(".toast").textContent.includes("Copied"));

    setRules({ transferWhatsapp: true });
    const refB = w.admin({ action: "admin.submissions", slug: w.form.slug }).submissions[1].ref;
    const a = await openWithKey(w, w.teamA.key);
    const inDialog = a.$("dialog[open].dialog .leader-contact");
    assert.ok(inDialog.textContent.includes(`Leader of team ${refB}:`));
    assert.equal(inDialog.querySelector("a").getAttribute("href"), "https://wa.me/201012345678");
    assert.ok(inDialog.querySelector('[name="copy-phone"]'), "Copy stays next to the link");
    a.click('[name="transfer-later"]');
    await settle(4);
    assert.ok(
      a.$('[data-transfer="incoming"] .leader-contact a'),
      "the line above the registration has it too",
    );
    a.click('[name="transfer-answer"]');
    await settle(4);
    a.click('[name="transfer-reject"]');
    await settle(12);
    assert.equal(a.$(".leader-contact"), null, "an answered request no longer shows the number");
  },
);
