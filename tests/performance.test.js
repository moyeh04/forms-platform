/**
 * Performance regression guards: enforce published bundle size and request
 * count ceilings, backend Google Sheets / lock RPC budgets, and frontend
 * round-trip ceilings on every CI run.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const { buildSite } = require("../scripts/build/build-site.js");
const { bundleSource } = require("../scripts/build/bundle-backend.js");
const { createWorld } = require("./harness/appsscript-mock.js");
const { openPage, helpers, settle } = require("./harness/dom.js");

const DUMMY_API =
  "https://script.google.com/macros/s/AKfycbDummyPerfBudget0000000000000000000/exec";
const KIB = 1024;
const PIN = "4321";
const SEED_TEAMS = 20;

const ASSET_BUDGETS = {
  maxSiteFiles: 40,
  maxCodeGsBytes: 220 * KIB,
  pages: {
    "index.html": { maxCss: 2, maxBlockingCss: 1, maxJs: 1, maxGz: 60 * KIB },
    "admin.html": { maxCss: 2, maxBlockingCss: 1, maxJs: 1, maxGz: 100 * KIB },
    "viewer.html": { maxCss: 2, maxBlockingCss: 1, maxJs: 1, maxGz: 35 * KIB },
  },
};

const RPC_BUDGETS = {
  warmGetFormRes: { openById: 0, getValues: 0, formatOps: 0, lockWait: 0, propsGetAll: 1 },
  warmGetFormTeam: { openById: 0, getValues: 0, formatOps: 0, lockWait: 0, propsGetAll: 1 },
  submit: {
    openById: 1,
    getValues: 2,
    setValues: 1,
    formatOps: 1,
    lockWait: 1,
    propsGetAll: 2,
    tzGet: 1,
  },
  lookup: { openById: 1, getValues: 1, formatOps: 0, lockWait: 1, propsGetAll: 2 },
  warmFormsList: { openById: 0, getValues: 0, formatOps: 0, lockWait: 1, propsGetAll: 1 },
  warmFormsGet: { openById: 0, getValues: 0, formatOps: 0, lockWait: 1, propsGetAll: 1 },
  warmClientsList: { openById: 0, getValues: 0, formatOps: 0, lockWait: 1, propsGetAll: 1 },
  warmListsGet: { openById: 0, getValues: 0, formatOps: 0, lockWait: 1, propsGetAll: 1 },
  warmSubmissions: { openById: 1, getValues: 1, formatOps: 0, lockWait: 1, propsGetAll: 1 },
  warmKeyBookingSubmissions: {
    openById: 2,
    getValues: 2,
    setValues: 0,
    formatOps: 0,
    lockWait: 1,
    propsGetAll: 1,
  },
  warmViewerOpen: { openById: 1, getValues: 1, formatOps: 0, lockWait: 1, lockHoldOps: 4 },
  warmKeyBookingViewerOpen: {
    openById: 2,
    getValues: 2,
    setValues: 0,
    formatOps: 0,
    lockWait: 1,
    lockHoldOps: 4,
    propsGetAll: 1,
  },
  marksSave: {
    openById: 2,
    getValues: 3,
    setValue: 1,
    setValues: 0,
    formatOps: 0,
    lockWait: 2,
    propsGetAll: 1,
  },
  extendKeys: { openById: 1, getValues: 3, setValues: 2, lockHoldOps: 8 },
  printTeamList: { openById: 1, getValues: 1, setValue: 2, setValues: 3, formatOps: 85 },
  printMarks: {
    openById: 2,
    getValues: 2,
    setValue: 1,
    setValues: 2,
    formatOps: 110,
    lockWait: 1,
    propsGetAll: 1,
  },
  rebuildViews: { openById: 3, getValues: 4, setValue: 0, setFormula: 0, setFormulas: 1 },
};

/**
 * Recursively collects relative file paths under a directory.
 *
 * @param {string} root The root directory.
 * @param {string=} rel Current relative prefix.
 * @return {!Array<string>} Forward-slash relative file paths.
 */
function walkFiles(root, rel = "") {
  const out = [];
  for (const entry of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
    const next = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...walkFiles(root, next));
    else out.push(next);
  }
  return out;
}

/**
 * Asserts every metric key in `limits` stays at or below its ceiling.
 *
 * @param {string} label Operation name for failure messages.
 * @param {!Object<string, number>} actual Observed metrics.
 * @param {!Object<string, number>} limits Maximum allowed values.
 */
function assertWithin(label, actual, limits) {
  for (const [key, max] of Object.entries(limits)) {
    assert.ok(actual[key] <= max, `${label}: ${key} was ${actual[key]}, budget <= ${max}`);
  }
}

/**
 * Seeds a world with reservation, team, and WhatsApp forms plus 20 teams each.
 *
 * @return {!Object} Seeded world, forms, edit key, and client credentials.
 */
function seedPerfWorld() {
  const w = createWorld({ now: Date.parse("2027-09-05T05:00:00Z") });
  w.call("setup");
  w.call("setAdminPin", PIN);
  const admin = (b) => w.api({ ...b, admin: { pin: PIN } });

  const resForm = admin({
    action: "admin.forms.create",
    type: "reservation",
    title: "Oral Slots",
    term: "Fall 2027",
  }).form;
  admin({
    action: "admin.forms.update",
    id: resForm.id,
    patch: {
      status: "open",
      slots: {
        days: [
          {
            label: "Week 1 - Sunday",
            date: "2027-09-05",
            times: ["10:00 - 10:30", "11:00 - 11:30"],
          },
          { label: "Week 1 - Monday", date: "2027-09-06", times: ["10:00 - 10:30"] },
        ],
        capacity: 40,
      },
    },
  });

  const teamForm = admin({
    action: "admin.forms.create",
    type: "team_registration",
    title: "Project Teams",
    term: "Fall 2027",
  }).form;
  admin({ action: "admin.forms.update", id: teamForm.id, patch: { status: "open" } });

  const waForm = admin({
    action: "admin.forms.create",
    type: "whatsapp_registration",
    title: "Group Requests",
    term: "Fall 2027",
  }).form;
  admin({ action: "admin.forms.update", id: waForm.id, patch: { status: "open" } });

  let sampleKey = "";
  for (let i = 1; i <= SEED_TEAMS; i++) {
    const suffix = String(10000000 + i).slice(-8);
    const res = w.api({
      action: "submit",
      slug: resForm.slug,
      data: {
        slot: {
          day: i <= SEED_TEAMS / 2 ? "week-1-sunday" : "week-1-monday",
          time: "10:00 - 10:30",
        },
        team_size: "2",
        email: `res${i}@example.com`,
        leader_name: "أحمد محمد محمود أحمد",
        leader_code: String(4230000 + i * 2),
        phone: `+2010${suffix}`,
        major: "حاسبات",
        level: "صفر / الأولى",
        section: "4C-TH1",
        curriculum: "2020",
        members: [
          {
            name: "سارة خالد حسن علي",
            phone: `011${suffix}`,
            code: String(4230000 + i * 2 + 1),
            level: "صفر / الأولى",
            curriculum: "2020",
            section: "4C-TH1",
          },
        ],
        title: `Booking ${i}`,
      },
    });
    assert.equal(res.ok, true);
    if (!sampleKey) sampleKey = res.key;

    const tm = w.api({
      action: "submit",
      slug: teamForm.slug,
      data: {
        team_size: "2",
        email: `team${i}@example.com`,
        leader_name: "أحمد محمد محمود أحمد",
        leader_code: String(4250000 + i * 2),
        phone: `+2010${String(20000000 + i).slice(-8)}`,
        major: "حاسبات",
        level: "صفر / الأولى",
        section: "4C-TH1",
        curriculum: "2020",
        members: [
          {
            name: "سارة خالد حسن علي",
            phone: `011${String(20000000 + i).slice(-8)}`,
            code: String(4250000 + i * 2 + 1),
            level: "صفر / الأولى",
            curriculum: "2020",
            section: "4C-TH1",
          },
        ],
        title: `Team ${i}`,
      },
    });
    assert.equal(tm.ok, true);

    const wa = w.api({
      action: "submit",
      slug: waForm.slug,
      data: {
        email: `wa${i}@example.com`,
        name: "أحمد محمد محمود أحمد",
        code: String(4240000 + i),
        phone: `+2012${suffix}`,
        major: "حاسبات",
        level: "صفر / الأولى",
        group: "A",
        section: "21",
        schedule: `https://drive.google.com/file/d/${"w".repeat(33)}/view`,
      },
    });
    assert.equal(wa.ok, true);
  }

  const client = admin({
    action: "admin.clients.create",
    name: "Reviewer",
    forms: [resForm.slug, teamForm.slug],
    withKey: true,
  });
  w.fetch = () => ({
    getResponseCode: () => 200,
    getBlob: () => w.ctx.Utilities.newBlob("PDF", "application/pdf", "out.pdf"),
  });
  return { w, admin, resForm, teamForm, waForm, sampleKey, client };
}

test("Performance: published site bundles and Code.gs stay within asset budgets", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fp-perf-budget-"));
  try {
    buildSite({ API_URL: DUMMY_API }, tmp);
    const files = walkFiles(tmp);
    assert.ok(
      files.length <= ASSET_BUDGETS.maxSiteFiles,
      `_site/ has ${files.length} files, budget <= ${ASSET_BUDGETS.maxSiteFiles}`,
    );
    assert.equal(
      files.some((f) => f.startsWith("assets/img/") && f.endsWith(".txt")),
      false,
      "no base64 .txt images in _site/assets/img/",
    );

    for (const [page, limit] of Object.entries(ASSET_BUDGETS.pages)) {
      const html = fs.readFileSync(path.join(tmp, page), "utf8");
      const cssTags = [
        ...html.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="([^"?#]+)(?:\?[^"]*)?"[^>]*>/g),
      ];
      const jsTags = [...html.matchAll(/<script\b[^>]*src="([^"?#]+)(?:\?[^"]*)?"[^>]*>/g)];
      const localCss = cssTags.filter((m) => !/^https?:\/\//.test(m[1]));
      const blockingCss = localCss.filter((m) => !/media="print"/.test(m[0]));
      const localJs = jsTags.filter((m) => !/^https?:\/\//.test(m[1]));
      const blockingJs = localJs.filter((m) => !/\bdefer\b/.test(m[0]));

      const noNoscript = html.replace(/<noscript>[\s\S]*?<\/noscript>/gi, "");
      const extBlockingCss = [
        ...noNoscript.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="(https?:\/\/[^"]+)"[^>]*>/g),
      ];
      assert.equal(extBlockingCss.length, 0, `${page}: zero external render-blocking stylesheets`);
      assert.ok(localCss.length <= limit.maxCss, `${page}: local CSS count`);
      assert.equal(blockingCss.length, limit.maxBlockingCss, `${page}: render-blocking CSS`);
      assert.equal(localJs.length, limit.maxJs, `${page}: local JS count`);
      assert.equal(blockingJs.length, 0, `${page}: zero parser-blocking JS`);

      const screenGzip = [...blockingCss, ...localJs].reduce((sum, m) => {
        const buf = fs.readFileSync(path.join(tmp, m[1]));
        return sum + zlib.gzipSync(buf, { level: 9 }).length;
      }, 0);
      assert.ok(
        screenGzip <= limit.maxGz,
        `${page}: screen CSS+JS gzip is ${screenGzip} B, budget <= ${limit.maxGz} B`,
      );
    }

    const codeBytes = Buffer.byteLength(bundleSource().code, "utf8");
    assert.ok(
      codeBytes <= ASSET_BUDGETS.maxCodeGsBytes,
      `Code.gs is ${codeBytes} B, budget <= ${ASSET_BUDGETS.maxCodeGsBytes} B`,
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("Performance: core backend endpoints stay within Sheets and lock RPC budgets", () => {
  const { w, admin, resForm, teamForm, waForm, sampleKey, client } = seedPerfWorld();
  // Warm SheetCache entries for Forms, Lists, Clients, and per-form stats.
  assert.equal(w.api({ action: "getForm", slug: resForm.slug }).ok, true);
  assert.equal(
    w.api({ action: "viewer.open", token: client.token, accessKey: client.accessKey }).ok,
    true,
  );
  assert.equal(admin({ action: "admin.forms.get", id: resForm.slug }).ok, true);
  assert.equal(admin({ action: "admin.forms.get", id: teamForm.slug }).ok, true);
  assert.equal(admin({ action: "admin.forms.get", id: waForm.slug }).ok, true);

  w.resetMetrics();
  assert.equal(w.api({ action: "getForm", slug: resForm.slug }).ok, true);
  assertWithin("warm getForm (reservation)", w.metrics, RPC_BUDGETS.warmGetFormRes);

  w.resetMetrics();
  assert.equal(w.api({ action: "getForm", slug: teamForm.slug }).ok, true);
  assertWithin("warm getForm (team)", w.metrics, RPC_BUDGETS.warmGetFormTeam);

  w.resetMetrics();
  assert.equal(admin({ action: "admin.forms.get", id: teamForm.slug }).ok, true);
  assertWithin("warm admin.forms.get (team)", w.metrics, RPC_BUDGETS.warmFormsGet);

  w.resetMetrics();
  assert.equal(admin({ action: "admin.forms.get", id: resForm.slug }).ok, true);
  assertWithin("warm admin.forms.get (reservation)", w.metrics, RPC_BUDGETS.warmFormsGet);

  w.resetMetrics();
  assert.equal(admin({ action: "admin.forms.get", id: waForm.slug }).ok, true);
  assertWithin("warm admin.forms.get (whatsapp)", w.metrics, RPC_BUDGETS.warmFormsGet);

  w.resetMetrics();
  const sub = w.api({
    action: "submit",
    slug: resForm.slug,
    data: {
      slot: { day: "week-1-sunday", time: "11:00 - 11:30" },
      team_size: "2",
      email: "fresh@example.com",
      leader_name: "أحمد محمد محمود أحمد",
      leader_code: "4290001",
      phone: "+201099000001",
      major: "حاسبات",
      level: "صفر / الأولى",
      section: "4C-TH1",
      curriculum: "2020",
      members: [
        {
          name: "سارة خالد حسن علي",
          phone: "01199000002",
          code: "4290002",
          level: "صفر / الأولى",
          curriculum: "2020",
          section: "4C-TH1",
        },
      ],
      title: "Fresh Slot",
    },
  });
  assert.equal(sub.ok, true);
  assertWithin("submit", w.metrics, RPC_BUDGETS.submit);

  w.resetMetrics();
  assert.equal(w.api({ action: "lookup", slug: resForm.slug, key: sampleKey }).ok, true);
  assertWithin("lookup", w.metrics, RPC_BUDGETS.lookup);

  w.resetMetrics();
  assert.equal(admin({ action: "admin.forms.list" }).ok, true);
  assertWithin("warm admin.forms.list", w.metrics, RPC_BUDGETS.warmFormsList);

  const afterResGet = admin({ action: "admin.forms.get", id: resForm.slug });
  assert.equal(afterResGet.ok, true);
  assert.equal(
    afterResGet.taken["week-1-sunday|11:00 - 11:30"],
    1,
    "submit invalidates cached slot counts",
  );
  assert.equal(
    afterResGet.teammateCounts["0"],
    SEED_TEAMS + 1,
    "submit invalidates cached form stats",
  );

  w.resetMetrics();
  const clientsRes = admin({ action: "admin.clients.list" });
  assert.equal(clientsRes.ok, true);
  assert.equal(Array.isArray(clientsRes.forms), true);
  assertWithin("warm admin.clients.list", w.metrics, RPC_BUDGETS.warmClientsList);

  w.resetMetrics();
  const listsRes = admin({ action: "admin.lists.get" });
  assert.equal(listsRes.ok, true);
  assert.equal(Array.isArray(listsRes.forms), true);
  assertWithin("warm admin.lists.get", w.metrics, RPC_BUDGETS.warmListsGet);

  w.resetMetrics();
  const subs = admin({ action: "admin.submissions", slug: teamForm.slug });
  assert.equal(subs.ok, true);
  assert.equal(subs.form.slug, teamForm.slug);
  assertWithin("warm admin.submissions", w.metrics, RPC_BUDGETS.warmSubmissions);

  w.resetMetrics();
  const waSubs = admin({ action: "admin.submissions", slug: waForm.slug });
  assert.equal(waSubs.ok, true);
  assert.equal(waSubs.form.slug, waForm.slug);
  assert.ok(Array.isArray(waSubs.matching.requests), "WhatsApp submissions includes matching");
  assertWithin("warm admin.submissions (whatsapp)", w.metrics, RPC_BUDGETS.warmSubmissions);

  w.resetMetrics();
  const opened = w.api({
    action: "viewer.open",
    token: client.token,
    accessKey: client.accessKey,
    slug: resForm.slug,
    mode: "all",
  });
  assert.equal(opened.ok, true);
  assertWithin("warm viewer.open", w.metrics, RPC_BUDGETS.warmViewerOpen);
});

test("Performance: bulk key extension, matching, print and view rebuilds scale cleanly", () => {
  const { w, admin, resForm, teamForm, waForm } = seedPerfWorld();
  assert.equal(w.api({ action: "getForm", slug: resForm.slug }).ok, true);

  w.resetMetrics();
  const ext = admin({ action: "admin.keys.extend", slug: resForm.slug, which: "all", days: 7 });
  assert.equal(ext.ok, true);
  assert.equal(ext.changed, SEED_TEAMS, "all 20 keys were extended");
  assertWithin("admin.keys.extend (20 keys)", w.metrics, RPC_BUDGETS.extendKeys);

  const lines = Array.from(
    { length: SEED_TEAMS },
    (_, i) => `+20 12 ${String(10000000 + i).slice(-8)}`,
  ).join("\n");
  w.resetMetrics();
  const imp = admin({ action: "admin.matching.import", slug: waForm.slug, text: lines });
  assert.equal(imp.ok, true);
  assert.equal(imp.added, SEED_TEAMS, "all 20 matching requests were imported");
  assert.ok(w.metrics.setValues <= 2, "matching import batches rows");

  const ids = admin({ action: "admin.matching.list", slug: waForm.slug }).requests.map((r) => r.id);
  assert.equal(ids.length, SEED_TEAMS);
  w.resetMetrics();
  const rem = admin({ action: "admin.matching.remove", slug: waForm.slug, requestIds: ids });
  assert.equal(rem.ok, true);
  assert.equal(rem.removed, SEED_TEAMS, "all 20 matching requests were removed");
  assert.equal(w.metrics.deleteRow, 0, "bulk matching remove avoids single deleteRow");
  assert.equal(w.metrics.deleteRows, 1, "bulk matching remove coalesces contiguous deleteRows");

  w.resetMetrics();
  assert.equal(admin({ action: "admin.print.teamList", slug: teamForm.slug }).ok, true);
  assertWithin("admin.print.teamList (20 teams)", w.metrics, RPC_BUDGETS.printTeamList);

  w.resetMetrics();
  w.call("processDirtyViews");
  assert.equal(w.metrics.setFormulas, 1, "WhatsApp registrations view batches hyperlink formulas");
  assertWithin("processDirtyViews (20 teams)", w.metrics, RPC_BUDGETS.rebuildViews);
});

test(
  "Performance: key-booking reads, marks save, and marks print " + "stay within RPC budgets",
  () => {
    const w = createWorld({ now: Date.parse("2027-09-05T05:00:00Z") });
    w.call("setup");
    w.call("setAdminPin", PIN);
    const admin = (b) => w.api({ ...b, admin: { pin: PIN } });

    const teamForm = admin({
      action: "admin.forms.create",
      type: "team_registration",
      title: "Project Teams",
      term: "Fall 2027",
    }).form;
    admin({ action: "admin.forms.update", id: teamForm.id, patch: { status: "open" } });

    const keys = [];
    for (let i = 1; i <= SEED_TEAMS; i++) {
      const suffix = String(20000000 + i).slice(-8);
      const leader = String(4250000 + i * 2);
      const mate = String(4250000 + i * 2 + 1);
      const tm = w.api({
        action: "submit",
        slug: teamForm.slug,
        data: {
          team_size: "2",
          email: `team${i}@example.com`,
          leader_name: "أحمد محمد محمود أحمد",
          leader_code: leader,
          phone: `+2010${suffix}`,
          major: "حاسبات",
          level: "صفر / الأولى",
          section: "4C-TH1",
          curriculum: "2020",
          members: [
            {
              name: "سارة خالد حسن علي",
              phone: `011${suffix}`,
              code: mate,
              level: "صفر / الأولى",
              curriculum: "2020",
              section: "4C-TH1",
            },
          ],
          title: `Team ${i}`,
        },
      });
      assert.equal(tm.ok, true);
      keys.push({ key: tm.key, leader, mate });
    }

    const kbForm = admin({
      action: "admin.forms.create",
      type: "reservation",
      title: "Key Oral Slots",
      term: "Fall 2027",
    }).form;
    assert.equal(
      admin({
        action: "admin.forms.update",
        id: kbForm.id,
        patch: {
          status: "open",
          slots: {
            days: [
              {
                label: "Week 1 - Sunday",
                date: "2027-09-05",
                times: ["10:00 - 10:30", "11:00 - 11:30"],
              },
              { label: "Week 1 - Monday", date: "2027-09-06", times: ["10:00 - 10:30"] },
            ],
            capacity: 40,
          },
          keyBooking: { enabled: true, source: teamForm.id },
          marks: {
            enabled: true,
            criteria: [
              { id: "c_demo", name: "Demo", scope: "team", max: 10 },
              { id: "c_qa", name: "Q&A", scope: "individual", max: 5 },
            ],
          },
        },
      }).ok,
      true,
    );

    for (let i = 0; i < SEED_TEAMS; i++) {
      assert.equal(
        w.api({
          action: "submit",
          slug: kbForm.slug,
          sourceKey: keys[i].key,
          data: {
            slot: {
              day: i < SEED_TEAMS / 2 ? "week-1-sunday" : "week-1-monday",
              time: "10:00 - 10:30",
            },
          },
        }).ok,
        true,
      );
    }

    const client = admin({
      action: "admin.clients.create",
      name: "KB Reviewer",
      forms: [kbForm.slug, teamForm.slug],
      canReview: true,
      withKey: true,
    });
    w.fetch = () => ({
      getResponseCode: () => 200,
      getBlob: () => w.ctx.Utilities.newBlob("PDF", "application/pdf", "out.pdf"),
    });

    // Warm SheetCache entries for forms, lists, and clients.
    assert.equal(admin({ action: "admin.forms.get", id: kbForm.slug }).ok, true);
    assert.equal(
      w.api({
        action: "viewer.open",
        token: client.token,
        accessKey: client.accessKey,
        slug: kbForm.slug,
        mode: "all",
      }).ok,
      true,
    );

    w.resetMetrics();
    const subs = admin({ action: "admin.submissions", slug: kbForm.slug });
    assert.equal(subs.ok, true);
    assert.equal(subs.submissions.length, SEED_TEAMS);
    assert.deepEqual(subs.unbooked, [], "exposes unbooked list on key-booked reservation");
    assert.equal(subs.parentForm.id, teamForm.id, "exposes parentForm metadata");
    assert.equal(subs.submissions[0].teamMembers.length, 2, "hydrates parent team members");
    assertWithin(
      "warm admin.submissions (keyBooking 20)",
      w.metrics,
      RPC_BUDGETS.warmKeyBookingSubmissions,
    );

    w.resetMetrics();
    const opened = w.api({
      action: "viewer.open",
      token: client.token,
      accessKey: client.accessKey,
      slug: kbForm.slug,
      mode: "all",
    });
    assert.equal(opened.ok, true);
    assert.equal(opened.data.rows.length, SEED_TEAMS);
    assert.equal(opened.data.rows[0].mark.members.length, 2, "hydrates parent mark members");
    assertWithin(
      "warm viewer.open (keyBooking 20)",
      w.metrics,
      RPC_BUDGETS.warmKeyBookingViewerOpen,
    );

    const revSlotsBefore = w.props.get("REV_SLOTS");
    assert.ok(revSlotsBefore, "REV_SLOTS initialized before marks save");
    w.resetMetrics();
    const saved = admin({
      action: "admin.marks.save",
      slug: kbForm.slug,
      submissionId: subs.submissions[0].id,
      baseAt: "",
      team: { c_demo: 8 },
      members: { [keys[0].leader]: { c_qa: 4 }, [keys[0].mate]: { c_qa: 5 } },
    });
    assert.equal(saved.ok, true);
    assert.equal(w.metrics.setValue, 1, "marks save writes exactly one mark cell");
    assert.equal(w.metrics.setValues, 0, "marks save never rewrites full row");
    assert.equal(w.props.get("REV_SLOTS"), revSlotsBefore, "marks save does not bump REV_SLOTS");
    assertWithin("admin.marks.save", w.metrics, RPC_BUDGETS.marksSave);

    w.resetMetrics();
    assert.equal(admin({ action: "admin.print.marks", slug: kbForm.slug }).ok, true);
    assertWithin("admin.print.marks (20 teams)", w.metrics, RPC_BUDGETS.printMarks);
  },
);

test("Performance: viewer and admin Responses boot in one API round-trip", async (t) => {
  const { w, teamForm, client } = seedPerfWorld();
  const calls = [];
  const origApi = w.api;
  w.api = (body) => {
    calls.push(body.action);
    return origApi(body);
  };

  const vdom = await openPage("viewer.html", w, { query: `?t=${client.token}` });
  t.after(() => vdom.window.close());
  vdom.window.sessionStorage.setItem(`fp_viewer_key_${client.token}`, client.accessKey);
  calls.length = 0;
  await vdom.window.App.viewer.start();
  await settle(6);
  assert.deepEqual(calls, ["viewer.open"], "viewer boots with one viewer.open call");

  calls.length = 0;
  const vh = helpers(vdom.window);
  vh.clickText("Today");
  await settle(4);
  vh.clickText("All");
  await settle(4);
  assert.equal(calls.length, 0, "viewer day-mode switches make zero network calls");

  const adom = await openPage("admin.html", w, { hash: `#/f/${teamForm.slug}` });
  t.after(() => adom.window.close());
  adom.window.App.api.setPin(PIN);
  calls.length = 0;
  await adom.window.App.admin.start();
  await settle(8);
  assert.deepEqual(
    calls,
    ["admin.submissions"],
    "admin Responses loads form and submissions in one call",
  );
});

test("Performance: admin login, Clients, Lists, WhatsApp boot in one call", async (t) => {
  const { w, waForm } = seedPerfWorld();
  const calls = [];
  const origApi = w.api;
  w.api = (body) => {
    calls.push(body.action);
    return origApi(body);
  };

  // 1. Login paints the Forms list in a single admin.login call.
  const loginDom = await openPage("admin.html", w, { hash: "#/" });
  t.after(() => loginDom.window.close());
  await loginDom.window.App.admin.start();
  await settle(4);
  const lh = helpers(loginDom.window);
  calls.length = 0;
  lh.type("#pin", PIN);
  lh.submitForm("form");
  await settle(10);
  assert.deepEqual(calls, ["admin.login"], "login renders Forms list in one round-trip");
  assert.ok(loginDom.window.document.querySelector(".card"), "form cards rendered after login");

  // 2. Clients loads in one call and seeds admin.forms.list for instant Forms nav.
  const clientsDom = await openPage("admin.html", w, { hash: "#/clients" });
  t.after(() => clientsDom.window.close());
  clientsDom.window.App.api.setPin(PIN);
  calls.length = 0;
  await clientsDom.window.App.admin.start();
  await settle(8);
  assert.deepEqual(calls, ["admin.clients.list"], "Clients loads in one round-trip");
  calls.length = 0;
  clientsDom.window.location.hash = "#/";
  await settle(8);
  assert.deepEqual(calls, [], "returning to Forms reuses inline-seeded forms list");

  // 3. Lists loads in one call and seeds admin.forms.list.
  const listsDom = await openPage("admin.html", w, { hash: "#/lists" });
  t.after(() => listsDom.window.close());
  listsDom.window.App.api.setPin(PIN);
  calls.length = 0;
  await listsDom.window.App.admin.start();
  await settle(8);
  assert.deepEqual(calls, ["admin.lists.get"], "Lists loads in one round-trip");

  // 4. WhatsApp Responses loads submissions + matching in one call.
  const waDom = await openPage("admin.html", w, { hash: `#/f/${waForm.slug}` });
  t.after(() => waDom.window.close());
  waDom.window.App.api.setPin(PIN);
  calls.length = 0;
  await waDom.window.App.admin.start();
  await settle(10);
  assert.deepEqual(
    calls,
    ["admin.submissions"],
    "WhatsApp Responses hydrates matching inline in one round-trip",
  );
});
