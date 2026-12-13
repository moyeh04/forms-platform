const test = require("node:test");
const assert = require("node:assert/strict");
const { settle } = require("../../../harness/dom.js");
const { boot, open, fillAbout, fillStudy } = require("../../../harness/form-page.js");

test(
  "Team size: chips enforce range, auto-select fixed size, preserve values " +
    "across add/remove/undo, and submit members",
  async () => {
    const goMembers = async (w) => {
      const p = await open(w);
      await fillAbout(p);
      p.submitForm();
      await settle();
      await fillStudy(p);
      p.submitForm();
      await settle();
      return p;
    };

    // Custom admin range and fixed-size auto-selection.
    const ranged = await goMembers(
      boot("task_submission", { rules: { teamSize: { min: 2, max: 3 } } }),
    );
    assert.deepEqual(
      ranged.$$(".size-chips input").map((i) => i.value),
      ["2", "3"],
    );
    const fixed = await goMembers(
      boot("team_registration", { rules: { teamSize: { min: 3, max: 3 } } }),
    );
    assert.equal(fixed.$$(".member").length, 2);

    // Default range: required check, add/remove/undo, value retention, bounds, and 3-member submit.
    const w = boot();
    const p = await goMembers(w);
    assert.equal(p.$$(".member").length, 0);
    assert.deepEqual(
      p.$$(".size-chips input").map((i) => i.value),
      ["1", "2", "3", "4", "5", "6"],
    );
    p.submitForm();
    await settle();
    assert.ok(p.$('[data-path="team_size"] .error').textContent.includes("required"));

    p.pick("team_size", "3");
    await settle();
    assert.equal(p.$$(".member").length, 2);
    p.type('[name="members.0.name"]', "سارة خالد حسن علي");
    p.type('[name="members.1.name"]', "منى أشرف كمال فؤاد");
    p.click('[name="remove-member-0"]');
    await settle();
    assert.equal(p.$('[name="members.0.name"]').value, "منى أشرف كمال فؤاد");
    assert.equal(p.$('.size-chips input[value="2"]').checked, true);
    p.click('[name="undo-remove"]');
    await settle();
    assert.deepEqual(
      [0, 1].map((i) => p.$(`[name="members.${i}.name"]`).value),
      ["سارة خالد حسن علي", "منى أشرف كمال فؤاد"],
    );

    p.click('[name="add-member"]');
    await settle();
    assert.equal(p.$('.size-chips input[value="4"]').checked, true);
    p.pick("team_size", "6");
    await settle();
    assert.equal(p.$('[name="add-member"]'), null);
    p.pick("team_size", "1");
    await settle();
    assert.equal(p.$$(".member").length, 0);
    assert.equal(p.$('[name^="remove-member"]'), null);

    // Pick size 3 again: first member still requires filling second, then full submit stores both.
    p.pick("team_size", "3");
    await settle();
    p.type('[name="members.0.name"]', "سارة خالد حسن علي");
    p.type('[name="members.0.phone"]', "01112345678");
    p.type('[name="members.0.code"]', "4230998");
    p.submitForm();
    await settle();
    assert.ok(p.$('[data-path="members"] .error, [data-path="members.1.name"] .error'));
    p.type('[name="members.1.name"]', "منى أشرف كمال فؤاد");
    p.type('[name="members.1.phone"]', "01212345678");
    p.type('[name="members.1.code"]', "4230997");
    p.submitForm();
    await settle();
    p.type('[name="title"]', "Library System");
    p.submitForm();
    await settle();
    p.submitForm();
    await settle(12);
    assert.ok(p.$("#ticket"));
    const row = w.sheet(w.form.sheetId, "Responses").rows()[1];
    assert.ok(row[13].includes("4230998") && row[13].includes("4230997"));
  },
);

test(
  "Size note: picking a size with a note " + "shows it under the chips and on the review",
  async () => {
    const w = boot("team_registration", {
      rules: {
        teamSize: {
          min: 1,
          max: 5,
          notice: {
            sizes: [3, 4],
            text: {
              en: "Others will be added to reach {max}.",
              ar: "هيتضاف طلاب لحد {max}",
            },
          },
        },
      },
    });
    const p = await open(w);
    await fillAbout(p);
    p.submitForm();
    await settle();
    await fillStudy(p);
    p.submitForm();
    await settle();
    p.pick("team_size", "2");
    await settle();
    assert.equal(p.$(".size-notice"), null, "no note for 2");
    p.pick("team_size", "3");
    await settle();
    assert.equal(p.$(".size-notice").textContent, "Others will be added to reach 5.");
    p.pick("team_size", "5");
    await settle();
    assert.equal(p.$(".size-notice"), null, "no note for 5");
  },
);

test(
  "In-place DOM updates: step errors and member changes " + "keep the route trail intact",
  async () => {
    const w = boot();
    const p = await open(w);
    await fillAbout(p);
    p.submitForm();
    await settle();
    await fillStudy(p);
    p.submitForm();
    await settle();
    const trail = p.$(".trail-sea");
    p.submitForm();
    await settle();
    assert.equal(p.$(".trail-sea"), trail, "validation errors keep the same trail node");
    assert.ok(p.$(".banner").textContent.includes("Fix the highlighted"));
    p.pick("team_size", "2");
    await settle();
    assert.equal(p.$(".trail-sea"), trail, "picking team size keeps the same trail node");
    p.click('[name="add-member"]');
    await settle();
    assert.equal(p.$(".trail-sea"), trail, "adding a member keeps the same trail node");
    assert.equal(p.$$(".member").length, 2);
    p.click('[name="remove-member-0"]');
    await settle();
    assert.equal(p.$(".trail-sea"), trail, "removing a member keeps the same trail node");
    assert.ok(p.$('[name="undo-remove"]'));
  },
);
