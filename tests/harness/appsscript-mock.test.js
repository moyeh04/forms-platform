const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld } = require("./appsscript-mock.js");

test("Harness: loads bundle, controlled clock, seeded determinism, and SHA-256 digest", () => {
  const w = createWorld({ now: Date.parse("2027-09-01T00:00:00Z") });
  assert.equal(w.ctx.Rules.normalizePhone("+201012345678"), "01012345678");
  const d = w.ctx.Utilities.computeDigest(w.ctx.Utilities.DigestAlgorithm.SHA_256, "abc");
  assert.equal(d.length, 32);
  assert.ok(d.every((b) => b >= -128 && b <= 127));

  const cache = w.ctx.CacheService.getScriptCache();
  cache.put("k", "v", 60);
  assert.equal(cache.get("k"), "v");
  w.advanceDays(1);
  assert.equal(cache.get("k"), null);
  assert.equal(new w.ctx.Date().toISOString(), "2027-09-02T00:00:00.000Z");

  const run = (seed) => {
    const seeded = createWorld({ seed });
    seeded.call("setup");
    return [seeded.props.get("REGISTRY_ID"), seeded.props.get("PEPPER"), seeded.ctx.Math.random()];
  };
  assert.deepEqual(run(7), run(7));
  assert.notDeepEqual(run(7), run(8));
});

test("Harness: sheets support append, deleteRow(s), setFormulas, and getRangeList borders", () => {
  const w = createWorld();
  const ss = w.ctx.SpreadsheetApp.create("T");
  const sh = ss.insertSheet("Data");
  sh.appendRow(["a", 1]);
  sh.appendRow(["b", 2]);
  sh.getRange(3, 1, 1, 2).setValues([["c", 3]]);
  assert.equal(sh.getLastRow(), 3);
  sh.deleteRow(2);
  assert.deepEqual(sh.getDataRange().getValues(), [
    ["a", 1],
    ["c", 3],
  ]);
  sh.getRange(1, 1).setBackground("#fff").setFontWeight("bold");

  const rows = ss.insertSheet("Rows");
  rows.getRange(1, 1, 5, 2).setValues([
    ["r1", 1],
    ["r2", 2],
    ["r3", 3],
    ["r4", 4],
    ["r5", 5],
  ]);
  rows.getRange(4, 1).setNumberFormat("@").setBackground("#eeeeee");
  rows.deleteRows(2, 2);
  assert.deepEqual(rows.rows(), [
    ["r1", 1],
    ["r4", 4],
    ["r5", 5],
  ]);
  assert.equal(rows.getRange(2, 1).getBackground(), "#eeeeee");
  assert.equal(rows.formats.get("2,1"), "@");
  assert.throws(() => rows.deleteRows(0, 1), /out of bounds/);
  assert.throws(() => rows.deleteRows(1, 0), /at least 1/);

  w.resetMetrics();
  const calc = ss.insertSheet("Calc");
  calc.getRange(2, 1, 2, 2).setFormulas([
    ['=HYPERLINK("https://example.com/1","One")', "=1+1"],
    ['=HYPERLINK("https://example.com/2","Two")', "=2+2"],
  ]);
  assert.deepEqual(calc.getRange(2, 1, 2, 2).getValues(), [
    ['=HYPERLINK("https://example.com/1","One")', "=1+1"],
    ['=HYPERLINK("https://example.com/2","Two")', "=2+2"],
  ]);
  assert.equal(w.metrics.setFormulas, 1);
  assert.equal(w.metrics.setValues, 0);

  const blocks = ss.insertSheet("Blocks");
  w.resetMetrics();
  const list = blocks.getRangeList(["A2:D3", "A4:D6", "AA1:AB2", "B5"]);
  const returned = list.setBorder(
    true,
    true,
    true,
    true,
    false,
    false,
    "#2F2418",
    w.ctx.SpreadsheetApp.BorderStyle.SOLID_THICK,
  );
  assert.equal(returned, list);
  assert.equal(w.metrics.formatOps, 1, "one batched formatOps RPC for the whole RangeList");
  assert.deepEqual(
    blocks.borders.map(({ r, c, nr, nc, color, style }) => ({ r, c, nr, nc, color, style })),
    [
      { r: 2, c: 1, nr: 2, nc: 4, color: "#2F2418", style: "SOLID_THICK" },
      { r: 4, c: 1, nr: 3, nc: 4, color: "#2F2418", style: "SOLID_THICK" },
      { r: 1, c: 27, nr: 2, nc: 2, color: "#2F2418", style: "SOLID_THICK" },
      { r: 5, c: 2, nr: 1, nc: 1, color: "#2F2418", style: "SOLID_THICK" },
    ],
  );
  const ranges = list.getRanges();
  assert.equal(ranges.length, 4);
  assert.deepEqual(
    [ranges[2].getRow(), ranges[2].getColumn(), ranges[2].getNumRows(), ranges[2].getNumColumns()],
    [1, 27, 2, 2],
  );
  blocks.clear();
  assert.equal(blocks.borders.length, 0);
  assert.throws(() => blocks.getRangeList([]), /empty/);
  assert.throws(() => blocks.getRangeList(["not-a-range"]), /Invalid A1/);
});

test(
  "Harness: CacheService and PropertiesService enforce GAS batch methods and " + "UTF-8 quotas",
  () => {
    const w = createWorld({ now: Date.parse("2027-09-01T00:00:00Z") });
    const cache = w.ctx.CacheService.getScriptCache();
    cache.putAll({ a: "1", b: "2", c: "3" }, 120);
    assert.deepEqual(cache.getAll(["a", "b", "missing"]), { a: "1", b: "2" });
    cache.removeAll(["a", "c"]);
    assert.deepEqual(cache.getAll(["a", "b", "c"]), { b: "2" });
    w.setNow(w.nowMs + 121 * 1000);
    assert.deepEqual(cache.getAll(["b"]), {});

    assert.throws(() => cache.put("k".repeat(251), "v"), /key/);
    assert.throws(() => cache.put("big", "a".repeat(100 * 1024 + 1)), /102400/);
    assert.throws(() => cache.put("utf8", "أ".repeat(50 * 1024 + 1)), /102400/);
    assert.throws(() => cache.put("ttl", "v", 21601), /21600/);
    assert.throws(() => cache.putAll({ ok: "1", bad: "x".repeat(100 * 1024 + 1) }, 60), /102400/);
    assert.equal(cache.get("ok"), null, "a rejected putAll writes nothing");

    const store = w.ctx.PropertiesService.getScriptProperties();
    store.setProperty("ok", "a".repeat(9 * 1024));
    assert.throws(() => store.setProperty("tooBig", "a".repeat(9 * 1024 + 1)), /9216/);
    assert.throws(() => store.setProperty("arabicBig", "أ".repeat(4609)), /9216/);
    assert.equal(store.getProperty("tooBig"), null);

    const chunk = "x".repeat(9 * 1024);
    for (let i = 0; i < 54; i++) store.setProperty("p" + i, chunk);
    assert.throws(() => store.setProperty("overflow", chunk), /512000/);
    assert.equal(store.getProperty("overflow"), null);
  },
);

test("Harness: world.metrics tracks RPC counters, lockHoldOps and resets cleanly", () => {
  const w = createWorld();
  w.resetMetrics();
  const ss = w.ctx.SpreadsheetApp.openById(w.registry.getId());
  const sh = ss.getSheets()[0];
  sh.getRange(1, 1, 1, 2).setValues([["a", "b"]]);
  sh.getRange(2, 1).setValue("c");
  sh.getRange(2, 2).setFormula("=1");
  sh.getRange(3, 1, 1, 1).setFormulas([["=2"]]);
  sh.getRange(1, 1).setFontWeight("bold").setNumberFormat("@");
  sh.setFrozenRows(1);
  sh.getRange(1, 1, 2, 2).getValues();
  sh.deleteRow(3);
  sh.deleteRows(2, 1);
  w.ctx.PropertiesService.getScriptProperties().getProperty("k");
  w.ctx.PropertiesService.getScriptProperties().getProperties();
  w.ctx.CacheService.getScriptCache().put("c", "1", 60);
  w.ctx.CacheService.getScriptCache().get("c");
  w.ctx.CacheService.getScriptCache().remove("c");
  w.ctx.Session.getScriptTimeZone();
  w.ctx.ScriptApp.getProjectTriggers();
  const lock = w.ctx.LockService.getScriptLock();
  lock.waitLock(1000);
  w.ctx.CacheService.getScriptCache().get("c");
  w.ctx.PropertiesService.getScriptProperties().getProperty("k");
  lock.releaseLock();

  assert.deepEqual(w.metrics, {
    openById: 1,
    getValues: 1,
    setValues: 1,
    setValue: 1,
    setFormula: 1,
    setFormulas: 1,
    formatOps: 3,
    deleteRow: 1,
    deleteRows: 1,
    lockWait: 1,
    lockHoldOps: 2,
    propsGet: 2,
    propsGetAll: 1,
    cacheGet: 2,
    cachePut: 1,
    cacheRemove: 1,
    tzGet: 1,
    triggersGet: 1,
  });
  sh.rows();
  assert.equal(w.metrics.getValues, 1);
  w.resetMetrics();
  assert.equal(w.metrics.openById, 0);
  assert.equal(w.metrics.lockHoldOps, 0);
});
