const test = require("node:test");
const assert = require("node:assert/strict");
const { openPage, settle } = require("../../../harness/dom.js");
const { boot, open, AR_NAME, fillAbout, fillStudy } = require("../../../harness/form-page.js");

test(
  "Form: renders metadata tags, help text, single-major prefill, and " + "closed/missing states",
  async () => {
    const w = boot("team_registration", {
      subject: "CMPn323",
      rules: { majors: ["اتصالات"] },
    });
    const fields = w.admin({ action: "admin.forms.get", id: w.form.id }).form.fields;
    fields.find((x) => x.id === "email").help = {
      en: "Use your university email",
      ar: "إيميل الجامعة",
    };
    w.admin({ action: "admin.forms.update", id: w.form.id, patch: { fields } });

    const p = await open(w);
    assert.equal(p.$("h1").textContent, "Database Team Project Registration Form");
    assert.deepEqual(
      p.$$(".form-head .tag").map((t) => t.textContent),
      ["CMPn323", "Fall 2027"],
    );
    assert.equal(p.$(".audience").textContent, "For Communications students only");
    const desc = p.$('[data-path="email"] .field-desc');
    assert.equal(desc.textContent, "Use your university email");
    assert.equal(desc.previousElementSibling.tagName, "LABEL");
    assert.equal(desc.nextElementSibling.getAttribute("name"), "email");

    await fillAbout(p);
    p.submitForm();
    await settle();
    const radios = p.$$('input[name="major"]');
    assert.equal(radios.length, 1);
    assert.equal(radios[0].checked, true);

    // WhatsApp form displays only batchYear metadata.
    const wa = boot("whatsapp_registration", { batchYear: "2028/2029" });
    const wp = await open(wa);
    assert.equal(
      wp.win.document.title,
      "Database Team Project Registration Form - Batch 2028/2029",
    );
    assert.deepEqual(
      wp.$$(".form-head .tag").map((tag) => tag.textContent),
      ["Batch 2028/2029"],
    );
    assert.equal(wp.$(".form-head .tag-subject"), null);

    // Closed, unknown, and missing forms render friendly messages with no inputs.
    const closed = await open(boot("team_registration", { status: "closed" }));
    assert.ok(closed.text().includes("This form is closed."));
    assert.equal(closed.$('input[name="email"]'), null);
    for (const query of ["?f=nope", ""]) {
      const dom = await openPage("index.html", w, { query });
      dom.window.App.form.init();
      await settle();
      assert.ok(dom.window.document.body.textContent.includes("does not exist"));
    }
  },
);

test(
  "Form: sanitizes live Arabic/digit input, validates steps, persists drafts, " +
    "and updates folder rule",
  async () => {
    const w = boot("team_registration", {
      subject: "CMPn323",
      rules: { folderName: { enabled: true, subject: "Software_Engineering" } },
    });
    const p = await open(w);

    // Empty step blocks Next with required errors.
    p.submitForm();
    await settle();
    assert.equal(p.$(".trail .is-current .trail-label").textContent, "About you");
    assert.ok(p.$$(".field.has-error").length >= 4);
    assert.ok(p.$(".banner").textContent.includes("Fix the highlighted"));
    assert.equal(p.text().includes("Enter a valid email address"), false);

    // Live sanitization for Arabic name and Arabic-Indic code; blur validates 4-part name.
    const nameIn = p.$('[name="leader_name"]');
    assert.deepEqual([nameIn.getAttribute("lang"), nameIn.getAttribute("dir")], ["ar", "rtl"]);
    p.type(nameIn, "Ahmed أحمد 123 محمد");
    assert.equal(nameIn.value, "أحمد محمد");
    assert.ok(p.$('[data-path="leader_name"] .error').textContent.includes("at least 4 names"));
    const codeIn = p.$('[name="leader_code"]');
    p.type(codeIn, "٤٢٣a0999999");
    assert.equal(codeIn.value, "4230999");

    // Draft survives in sessionStorage.
    p.type('[name="email"]', "draft@example.com");
    p.type(nameIn, AR_NAME);
    p.type('[name="phone"]', "01012345678");
    assert.ok(
      p.win.sessionStorage.getItem(`fp_draft_${w.form.slug}`).includes("draft@example.com"),
    );

    // Navigate to Project step and verify live folder-name example uses subject name.
    p.submitForm();
    await settle();
    await fillStudy(p);
    p.submitForm();
    await settle();
    p.pick("team_size", "1");
    await settle();
    p.submitForm();
    await settle();
    p.type('[name="title"]', "Smart Parking");
    assert.ok(
      p
        .$(".folder-rule .folder-rule-text")
        .textContent.includes("Ahmed_Mohamed_Smart_Parking_Software_Engineering"),
    );
  },
);

test(
  "Form: full team registration advances trail, shows accessible ticket, " +
    "prints, and honors confirmEmail off",
  async () => {
    const w = boot("team_registration", {
      notifications: { confirmEmail: false, alertEmail: "" },
    });
    const p = await open(w);
    const shipStyle = () => p.$(".trail-sea .trail-ship").getAttribute("style");
    const initialShip = shipStyle();
    await fillAbout(p);
    p.submitForm();
    await settle();
    assert.notEqual(shipStyle(), initialShip, "ship advances across steps");
    await fillStudy(p);
    p.submitForm();
    await settle();
    assert.equal(p.$(".trail .is-current .trail-label").textContent, "Team members");
    p.pick("team_size", "2");
    await settle();
    assert.equal(p.$('[name="members.0.level"]').value, "صفر / الأولى");
    p.type('[name="members.0.name"]', "سارة خالد حسن علي");
    p.type('[name="members.0.phone"]', "01112345678");
    p.type('[name="members.0.code"]', "4230998");
    p.submitForm();
    await settle();
    p.type('[name="title"]', "Library System");
    p.submitForm();
    await settle();
    assert.equal(p.$(".step-title").textContent, "Check your details");
    p.submitForm();
    await settle(12);

    const t = p.$("#ticket");
    assert.ok(t);
    const key = p
      .$$(".key-digit", t)
      .map((d) => d.textContent)
      .join("");
    assert.match(key, /^\d{5}$/);
    assert.equal(p.$(".key-digits .sr-only", t).textContent, key.split("").join(" "));
    assert.equal(p.$(".key-digits", t).getAttribute("role"), null);
    assert.ok(t.textContent.includes("TR-2027-0001") && t.textContent.includes("Save this key"));
    assert.equal(p.text().includes("A copy was sent"), false, "no false email promise");
    assert.equal(w.sheet(w.form.sheetId, "Responses").rows()[1][8], "4230999");

    p.clickText("Save as PDF");
    assert.equal(p.win.__printed, true);
  },
);

test("Form: a duplicate code explains itself and offers the key flow", async () => {
  const w = boot("team_registration");
  w.api({
    action: "submit",
    slug: w.form.slug,
    data: {
      email: "a@b.com",
      leader_name: AR_NAME,
      leader_code: "4230999",
      phone: "01012345678",
      major: "حاسبات",
      level: "صفر / الأولى",
      section: "4C-TH1",
      curriculum: "2020",
      team_size: "1",
      members: [],
      title: "Library System",
    },
  });
  const second = await open(w);
  await fillAbout(second);
  second.submitForm();
  await settle();
  await fillStudy(second);
  second.submitForm();
  await settle();
  second.pick("team_size", "1");
  await settle();
  second.submitForm();
  await settle();
  second.type('[name="title"]', "Another");
  second.submitForm();
  await settle();
  second.submitForm();
  await settle(12);
  assert.ok(second.$(".banner").textContent.includes("already registered"));
  assert.equal(second.$(".trail .is-current .trail-label").textContent, "About you");
  assert.equal(second.$$(".banner button").length, 1);
});

test(
  "Language & Theme: flips RTL/LTR, respects locked language, and persists " + "dark theme",
  async () => {
    const w = boot("team_registration");
    const p = await open(w);
    assert.equal(p.win.document.documentElement.dir, "ltr");
    p.clickText("العربية");
    await settle();
    assert.deepEqual(
      [p.win.document.documentElement.dir, p.win.document.documentElement.lang],
      ["rtl", "ar"],
    );
    assert.ok(p.text().includes("البريد الإلكتروني"));
    p.clickText("English");
    await settle();
    assert.equal(p.win.document.documentElement.dir, "ltr");

    p.click(".topbar button[aria-label]");
    assert.equal(p.win.document.documentElement.getAttribute("data-theme"), "dark");
    assert.equal(p.win.localStorage.getItem("fp_theme"), "dark");
    p.click(".topbar button[aria-label]");
    assert.equal(p.win.document.documentElement.getAttribute("data-theme"), "light");

    const locked = await open(
      boot("team_registration", { lang: { default: "ar", allowSwitch: false } }),
    );
    assert.equal(locked.win.document.documentElement.lang, "ar");
    assert.equal(locked.$$(".topbar button").length, 1);
  },
);

test(
  "Form safety: setVal blocks prototype keys, blocked draft storage never throws, " +
    "and saveImage enforces html2canvas SRI and cleanup",
  async (t) => {
    const w = boot();
    const p = await open(w);
    const P = p.win.App.formPage;
    P.setVal("__proto__.polluted", "yes");
    P.setVal("constructor.prototype.polluted", "yes");
    P.setVal("a.prototype.bad", "yes");
    assert.equal({}.polluted, undefined, "prototype pollution paths are rejected");

    // Draft storage throwing QuotaExceededError never blocks step navigation.
    const origSet = p.win.Storage.prototype.setItem;
    const origRemove = p.win.Storage.prototype.removeItem;
    p.win.Storage.prototype.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    p.win.Storage.prototype.removeItem = () => {
      throw new Error("SecurityError");
    };
    t.after(() => {
      p.win.Storage.prototype.setItem = origSet;
      p.win.Storage.prototype.removeItem = origRemove;
    });
    await fillAbout(p);
    p.submitForm();
    await settle();
    assert.equal(p.$(".trail .is-current .trail-label").textContent, "Study details");
    P.clearDraft();

    // saveImage sets SRI + referrerPolicy, cleans up on error, and rejects missing global.
    const target = p.win.document.createElement("div");
    const firstErr = p.win.App.ticket.saveImage(target, "ticket");
    const script1 = p.win.document.head.querySelector('script[src*="html2canvas"]');
    assert.ok(script1, "html2canvas script tag injected");
    assert.equal(
      script1.integrity,
      "sha512-BNaRQnYJYiPSqHHDb58B0yaPfCu+Wgds8Gp/gU33kqBtgNS4t" +
        "SPHuGibyoeqMV/TJlSKda6FXzoEyYGjTe+vXA==",
    );
    assert.equal(script1.referrerPolicy, "no-referrer");
    script1.dispatchEvent(new p.win.Event("error"));
    await assert.rejects(() => firstErr);
    assert.equal(
      p.win.document.head.querySelector('script[src*="html2canvas"]'),
      null,
      "failed script tag is removed so retries start clean",
    );

    const badLoad = p.win.App.ticket.saveImage(target, "ticket");
    const script2 = p.win.document.head.querySelector('script[src*="html2canvas"]');
    assert.ok(script2, "retry creates a fresh script tag after error reset");
    script2.dispatchEvent(new p.win.Event("load"));
    await assert.rejects(() => badLoad, /html2canvas failed to load/);
    assert.equal(
      p.win.document.head.querySelector('script[src*="html2canvas"]'),
      null,
      "script tag without window.html2canvas is removed",
    );
  },
);

test(
  "Form: a duplicate Drive link jumps to the link field, keeps the link, " +
    "translates on language switch, and hides the key button in edit mode or with keys off",
  async () => {
    const fileId = "k".repeat(33);
    const secondId = "m".repeat(33);
    const w = boot("task_submission", {
      rules: { uniqueBy: "", uniqueLink: true },
    });
    const baseData = (title, link) => ({
      email: "s1@example.com",
      leader_name: AR_NAME,
      leader_code: "4230999",
      phone: "01012345678",
      major: "حاسبات",
      level: "صفر / الأولى",
      section: "4C-TH1",
      curriculum: "2020",
      team_size: "1",
      members: [],
      title,
      link,
    });
    const sub1 = w.api({
      action: "submit",
      slug: w.form.slug,
      data: baseData("Task 1", `https://docs.google.com/presentation/d/${fileId}/edit?usp=sharing`),
    });
    w.api({
      action: "submit",
      slug: w.form.slug,
      data: baseData("Task 2", `https://docs.google.com/presentation/d/${secondId}/edit`),
    });

    const dupUrl = `https://drive.google.com/file/d/${fileId}/view`;
    const runAttempt = async () => {
      const p = await open(w);
      await fillAbout(p);
      p.submitForm();
      await settle();
      await fillStudy(p);
      p.submitForm();
      await settle();
      p.pick("team_size", "1");
      await settle();
      p.submitForm();
      await settle();
      p.type('[name="title"]', "Task 3");
      p.type('[name="link"]', dupUrl);
      p.submitForm();
      await settle();
      p.submitForm();
      await settle(12);
      return p;
    };

    const first = await runAttempt();
    assert.equal(first.$(".trail .is-current .trail-label").textContent, "Task");
    assert.equal(first.$('[name="link"]').value, dupUrl, "the typed link stays in its field");
    assert.ok(first.$('[data-path="link"] .error').textContent.includes("Google Drive link"));
    assert.ok(first.$(".banner").textContent.includes("Google Drive link"));
    assert.equal(first.$$(".banner button").length, 1, "offers the key page while keys are on");
    first.clickText("العربية");
    await settle();
    assert.ok(first.$('[data-path="link"] .error').textContent.includes("لينك Google Drive"));
    assert.ok(
      first.$(".banner").textContent.includes("لينك Google Drive"),
      "banner text switches to Arabic",
    );
    assert.ok(
      first.$(".banner button").textContent.includes("المفتاح"),
      "key button switches to Arabic",
    );

    // Editing an existing submission never shows the key-entry button on duplicate_link.
    const edit = await open(w);
    edit.clickText("Already registered? Edit or cancel with your key");
    await settle();
    edit.type("#key-input", sub1.key);
    edit.submitForm();
    await settle(10);
    const changeBtns = edit.$$("button").filter((b) => b.textContent.trim() === "Change");
    edit.click(changeBtns[changeBtns.length - 1]);
    await settle();
    edit.type('[name="link"]', `https://drive.google.com/file/d/${secondId}/view`);
    edit.submitForm();
    await settle();
    edit.clickText("Save changes");
    await settle(12);
    assert.equal(edit.$("#step-title").textContent, "Task");
    assert.ok(edit.$('[data-path="link"] .error').textContent.includes("Google Drive link"));
    assert.equal(
      edit.$$('.banner[role="alert"] button').length,
      0,
      "edit mode hides the key-entry button on duplicate_link",
    );

    w.admin({
      action: "admin.forms.update",
      id: w.form.id,
      patch: { editKey: { enabled: false, days: 7, allowEdit: false, allowDelete: false } },
    });
    const noKeys = await runAttempt();
    assert.equal(noKeys.$(".trail .is-current .trail-label").textContent, "Task");
    assert.equal(noKeys.$$(".banner button").length, 0, "no key button when keys are turned off");
  },
);

test(
  "Bylaw 2018: filters section options to -T#, hints on clear, and validates " + "418-420 codes",
  async () => {
    const w = boot("team_registration");
    w.admin({
      action: "admin.lists.set",
      key: "sections",
      values: ["4C-TH1", "4C-TH2", "4C-O1", "4C-T1", "4C-T2"],
    });
    const p = await open(w);
    await fillAbout(p, "4230999");
    p.submitForm();
    await settle();

    // Picking Bylaw 2018 clears non-T# section, narrows options to -T#, and shows inline hint.
    p.pick("major", "حاسبات");
    p.pick("level", "صفر / الأولى");
    p.pick("section", "4C-TH1");
    p.pick("curriculum", "2018");
    await settle(2);
    const opts2018 = [...p.$('select[name="section"]').options].map((o) => o.value).filter(Boolean);
    assert.deepEqual(opts2018, ["4C-T1", "4C-T2"]);
    assert.equal(p.$('select[name="section"]').value, "");
    assert.ok(p.$('[data-path="section"] .hint').textContent.includes("-T"));

    // Switching back to 2020 restores all options cleanly.
    p.pick("curriculum", "2020");
    await settle(2);
    const opts2020 = [...p.$('select[name="section"]').options].map((o) => o.value).filter(Boolean);
    assert.deepEqual(opts2020, ["4C-TH1", "4C-TH2", "4C-O1", "4C-T1", "4C-T2"]);

    // Bylaw 2018 with 423xxxx code blocks with friendly EN/AR error; 419xxxx passes.
    p.pick("curriculum", "2018");
    p.pick("section", "4C-T1");
    p.submitForm();
    await settle();
    p.click('input[name="team_size"][value="1"]');
    p.submitForm();
    await settle();
    p.type('[name="title"]', "Bylaw Project");
    p.submitForm();
    await settle();
    p.submitForm();
    await settle(8);
    assert.equal(p.$(".trail .is-current .trail-label").textContent, "About you");
    assert.ok(p.$('[data-path="leader_code"] .error').textContent.includes("418, 419, or 420"));

    // Switch to Arabic to confirm localized error copy, then enter valid 419xxxx code and submit.
    p.clickText("العربية");
    await settle(2);
    p.fire(p.$('[name="leader_code"]'), "blur");
    assert.ok(p.$('[data-path="leader_code"] .error').textContent.includes("2018"));
    p.type('[name="leader_code"]', "4190123");
    p.fire(p.$('[name="leader_code"]'), "blur");
    assert.equal(p.$('[data-path="leader_code"] .error').textContent, "");

    // Teammate Bylaw 2018 live filtering, blur validation, and stale error clearing.
    p.clickText("English");
    await settle(2);
    p.submitForm();
    await settle();
    p.submitForm();
    await settle();
    p.click('input[name="team_size"][value="2"]');
    await settle(2);
    p.pick("members.0.section", "4C-TH1");
    p.pick("members.0.curriculum", "2018");
    await settle(2);
    const mateOpts = [...p.$('select[name="members.0.section"]').options]
      .map((o) => o.value)
      .filter(Boolean);
    assert.deepEqual(mateOpts, ["4C-T1", "4C-T2"], "teammate section filters to -T#");
    assert.equal(p.$('select[name="members.0.section"]').value, "");
    p.type('[name="members.0.code"]', "4230777");
    p.fire(p.$('[name="members.0.code"]'), "blur");
    assert.ok(
      p.$('[data-path="members.0.code"] .error').textContent.includes("418, 419, or 420"),
      "teammate code validated on blur for Bylaw 2018",
    );
    p.pick("members.0.curriculum", "2020");
    await settle(2);
    assert.equal(
      p.$('[data-path="members.0.code"] .error').textContent,
      "",
      "switching teammate curriculum off 2018 clears stale bylaw_2018_code error",
    );
    p.click('input[name="team_size"][value="1"]');
    await settle(2);
    p.submitForm();
    await settle();
    p.submitForm();
    await settle();
    p.submitForm();
    await settle(10);
    assert.ok(p.$(".ticket"), "valid Bylaw 2018 registration completes with ticket");

    // Stale bylaw_2018_code clears even when section list has zero -T# options.
    const wNoT = boot("team_registration");
    wNoT.admin({
      action: "admin.lists.set",
      key: "sections",
      values: ["4C-TH1", "4C-TH2"],
    });
    const p2 = await open(wNoT);
    await fillAbout(p2, "4230999");
    p2.submitForm();
    await settle();
    p2.pick("major", "حاسبات");
    p2.pick("level", "صفر / الأولى");
    p2.pick("section", "4C-TH1");
    p2.pick("curriculum", "2018");
    p2.win.App.formPage.S.errors.leader_code = { error: "bylaw_2018_code" };
    p2.pick("curriculum", "2020");
    assert.equal(
      p2.win.App.formPage.S.errors.leader_code,
      undefined,
      "bylaw_2018_code clears even when section lacks -T# options",
    );
  },
);
