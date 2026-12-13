const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const config = require("../../../../scripts/checks/config.json");
const {
  check,
  checkSource,
  checkGraph,
  compile,
} = require("../../../../scripts/checks/code/check-layers.js");

const SAMPLE_FILES = [
  "backend/platform/sheets/table.js",
  "backend/platform/sheets/lock.js",
  "backend/platform/sheets/sheet-cache.js",
  "backend/platform/sheets/request-memo.js",
  "backend/platform/security/properties.js",
  "backend/platform/mail/mailer.js",
  "backend/platform/drive/drive.js",
  "backend/platform/http/fetch.js",
  "backend/platform/triggers/triggers.js",
  "backend/platform/archive/zip.js",
  "backend/platform/config/access.js",
  "backend/features/catalog/registry/registry.repository.js",
  "backend/features/catalog/forms/forms.repository.js",
  "backend/features/catalog/forms/forms.rules.js",
  "backend/features/catalog/forms/forms.service.js",
  "backend/features/catalog/forms/forms.controller.js",
  "backend/features/access/clients/clients.repository.js",
  "backend/features/outputs/sheet-views/sheet-views.builder.js",
];

const RULES = compile(config.layers.rules, SAMPLE_FILES);
const problems = (file, source) =>
  checkSource(file, source, RULES).map((f) => `${f.line} ${f.message}`);

test("Layer check: platform and controller forbidden reads are reported", () => {
  const controller = "backend/features/catalog/forms/forms.controller.js";
  assert.deepEqual(problems(controller, "FormsRepository.readForms();\nLock.withLock(fn);\n"), [
    "1 FormsRepository is in backend/features/catalog/forms/forms.repository.js; " +
      "a controller asks a service, which owns locking and repository reads",
    "2 Lock is in backend/platform/sheets/lock.js; " +
      "a controller asks a service, which owns locking and repository reads",
  ]);
  assert.deepEqual(problems("backend/platform/sheets/table.js", "FormsService.save();\n"), [
    "1 FormsService is in backend/features/catalog/forms/forms.service.js; " +
      "platform code serves every feature and reads none",
  ]);
});

test("Layer check: allowed reads pass", () => {
  const controller = "backend/features/catalog/forms/forms.controller.js";
  assert.deepEqual(problems(controller, "FormsService.save(Table.x);\n"), []);
  assert.deepEqual(
    problems("backend/features/catalog/forms/forms.service.js", "FormsRepository.readForms();\n"),
    [],
  );
  assert.deepEqual(problems("backend/platform/sheets/table.js", "Lock.withLock();\n"), []);
  assert.deepEqual(
    problems("backend/platform/sheets/table.js", "SpreadsheetApp.getActiveSpreadsheet();\n"),
    [],
  );
});

test("Layer check: feature rules stay pure and repositories stay isolated", () => {
  const rulesFile = "backend/features/catalog/forms/forms.rules.js";
  const rulesFound = problems(
    rulesFile,
    "FormsRepository.readForms();\n" +
      "FormsService.listForms();\n" +
      "Lock.isLocked();\n" +
      "SheetCache.getJson();\n" +
      "RequestMemo.getTable();\n" +
      "Properties.getProp('x');\n" +
      "Mailer.send({});\n" +
      "Drive.getFileById('x');\n" +
      "Fetch.fetchAuthorized('https://docs.google.com/x');\n" +
      "Triggers.bookRun();\n" +
      "Zip.sleep(1);\n",
  );
  assert.equal(rulesFound.length, 11);

  const repoFile = "backend/features/access/clients/clients.repository.js";
  assert.deepEqual(problems(repoFile, "RegistryRepository.registry();\n"), []);
  const repoFound = problems(
    repoFile,
    "FormsRepository.readForms();\n" +
      "FormsService.listForms();\n" +
      "FormsController.getForm();\n" +
      "FormsRules.normalizeRules();\n" +
      "Lock.withLock(fn);\n",
  );
  assert.equal(repoFound.length, 5);
});

test("Layer check: core features cannot depend on outputs or raw GAS globals", () => {
  const coreFile = "backend/features/catalog/forms/forms.service.js";
  const coreFound = problems(
    coreFile,
    "SheetViewsBuilder.VIEW_BUILDERS;\nDriveApp.getFileById('x');\nMailApp.sendEmail({});\n",
  );
  assert.equal(coreFound.length, 3);
  assert.ok(coreFound[0].includes("core features never depend on outputs"));
  assert.ok(coreFound[1].includes("raw Apps Script global"));
  assert.ok(coreFound[2].includes("raw Apps Script global"));

  const outFile = "backend/features/outputs/sheet-views/sheet-views.builder.js";
  assert.deepEqual(problems(outFile, "FormsService.listForms();\n"), []);
  assert.equal(
    problems(
      outFile,
      "SpreadsheetApp.flush();\nLockService.getScriptLock();\n" +
        "Session.getScriptTimeZone();\nContentService.createTextOutput('');\n",
    ).length,
    4,
  );
});

test("Layer check: catches aliases, destructuring, bare identifiers, and globalThis", () => {
  const controller = "backend/features/catalog/forms/forms.controller.js";
  const bypasses = problems(
    controller,
    "var repo = FormsRepository;\n" +
      "var { withLock } = Lock;\n" +
      "var bag = { Lock };\n" +
      "Object.values(FormsRepository);\n" +
      "globalThis.DriveApp.getFileById('x');\n" +
      "this.MailApp.sendEmail({});\n" +
      "self['SpreadsheetApp'].flush();\n" +
      "var { UrlFetchApp } = globalThis;\n" +
      "({ ['LockService']: ls } = this);\n",
  );
  assert.equal(bypasses.length, 9);

  // Non-reference positions (property keys, member names, params) must not trigger false hits.
  assert.deepEqual(
    problems(
      controller,
      "var obj = { Lock: 1, FormsRepository: 2 };\n" +
        "obj.Lock;\n" +
        "function fn(Lock, DriveApp) {}\n" +
        "try {} catch (Lock) {}\n",
    ),
    [],
  );

  // Cycle formed via alias and bare identifier is still caught by buildGraphs.
  const aliasCycle = checkGraph(
    [
      {
        file: "backend/features/catalog/forms/forms.service.js",
        source: "var FormsService = { go: () => Object.values(FormsPatch) };\n",
      },
      {
        file: "backend/features/catalog/forms/forms.patch.js",
        source: "var FormsPatch = { run: () => { var s = FormsService; return s; } };\n",
      },
    ],
    config.layers,
  );
  assert.equal(aliasCycle.length, 1);
  assert.ok(aliasCycle[0].message.includes("circular file dependency (2 files)"));
});

test("Layer check: check() runs end-to-end across all files and respects --staged", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fp-layers-"));
  const write = (rel, src) => {
    const full = path.join(tmp, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, src);
  };
  try {
    const fA = "backend/features/catalog/forms/forms.service.js";
    const fB = "backend/features/catalog/forms/forms.patch.js";
    const fC = "backend/features/catalog/lists/lists.controller.js";
    write(fA, "var FormsService = { a: () => FormsPatch.b() };\n");
    write(fB, "var FormsPatch = { b: () => FormsService.a() };\n");
    write(fC, "var ListsController = { ok: () => 1 };\n");
    const tracked = [fA, fB, fC];

    const all = check(tmp, tracked, { ...config, run: { staged: false } }, tracked);
    assert.equal(all.length, 1);
    assert.ok(all[0].message.includes("circular file dependency"));

    // Staging an unrelated clean file skips cycles outside its scope.
    const stagedClean = check(tmp, [fC], { ...config, run: { staged: true } }, tracked);
    assert.deepEqual(stagedClean, []);

    // Staging one participant of a cycle still sees the full graph and flags the cycle.
    const stagedCycle = check(tmp, [fA], { ...config, run: { staged: true } }, tracked);
    assert.equal(stagedCycle.length, 1);
    assert.ok(stagedCycle[0].message.includes("circular file dependency"));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("Layer check: namespace parity reports mismatched names and exempts entry files", () => {
  const findings = checkGraph(
    [
      { file: "backend/routes.js", source: "var Routes = {};\n" },
      {
        file: "backend/features/catalog/forms/forms.service.js",
        source: "var FormsService = {};\n",
      },
      {
        file: "backend/features/intake/transfers/transfers.decision.js",
        source: "var TransferDecision = {};\n",
      },
    ],
    config.layers,
  );
  assert.deepEqual(
    findings.map((f) => `${f.file}: ${f.message}`),
    [
      "backend/features/intake/transfers/transfers.decision.js: " +
        "must declare top-level namespace TransfersDecision matching filename",
    ],
  );
});

test("Layer check: Tarjan SCC catches file-level and feature-level cycles", () => {
  const fileCycle = checkGraph(
    [
      {
        file: "backend/features/catalog/forms/forms.service.js",
        source: "var FormsService = { go: () => FormsPatch.x };\n",
      },
      {
        file: "backend/features/catalog/forms/forms.patch.js",
        source: "var FormsPatch = { x: () => FormsService.go() };\n",
      },
    ],
    config.layers,
  );
  assert.equal(fileCycle.length, 1);
  assert.ok(fileCycle[0].message.includes("circular file dependency (2 files)"));

  // Feature-level cycle with zero file-level cycles:
  // forms.service -> lists.service, and lists.rules -> forms.rules.
  const featureCycle = checkGraph(
    [
      {
        file: "backend/features/catalog/forms/forms.service.js",
        source: "var FormsService = { a: () => ListsService.b() };\n",
      },
      {
        file: "backend/features/catalog/forms/forms.rules.js",
        source: "var FormsRules = { ok: true };\n",
      },
      {
        file: "backend/features/catalog/lists/lists.service.js",
        source: "var ListsService = { b: () => 1 };\n",
      },
      {
        file: "backend/features/catalog/lists/lists.rules.js",
        source: "var ListsRules = { c: () => FormsRules.ok };\n",
      },
    ],
    config.layers,
  );
  assert.equal(featureCycle.length, 1);
  assert.ok(featureCycle[0].message.includes("circular feature dependency (2 features)"));

  const acyclic = checkGraph(
    [
      {
        file: "backend/features/catalog/lists/lists.service.js",
        source: "var ListsService = { b: () => 1 };\n",
      },
      {
        file: "backend/features/catalog/forms/forms.service.js",
        source: "var FormsService = { a: () => ListsService.b() };\n",
      },
    ],
    config.layers,
  );
  assert.deepEqual(acyclic, []);
});
