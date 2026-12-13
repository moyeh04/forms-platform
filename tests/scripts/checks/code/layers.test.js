const test = require("node:test");
const assert = require("node:assert/strict");
const config = require("../../../../scripts/checks/config.json");
const {
  checkSource,
  checkGraph,
  compile,
} = require("../../../../scripts/checks/code/check-layers.js");

const SAMPLE_FILES = [
  "backend/platform/sheets/table.js",
  "backend/platform/sheets/lock.js",
  "backend/platform/sheets/sheet-cache.js",
  "backend/platform/sheets/request-memo.js",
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
      "Lock.isLocked();\n" +
      "SheetCache.getJson();\n" +
      "RequestMemo.getTable();\n",
  );
  assert.equal(rulesFound.length, 4);

  const repoFile = "backend/features/access/clients/clients.repository.js";
  assert.deepEqual(problems(repoFile, "RegistryRepository.registry();\n"), []);
  const repoFound = problems(repoFile, "FormsRepository.readForms();\nLock.withLock(fn);\n");
  assert.equal(repoFound.length, 2);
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
  assert.equal(problems(outFile, "SpreadsheetApp.flush();\n").length, 1);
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
