const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld } = require("../../../harness/appsscript-mock.js");

const plain = (v) => JSON.parse(JSON.stringify(v));

test("RequestMemo: operations pass through without caching outside a scope", () => {
  const w = createWorld();
  const { RequestMemo } = w.ctx;
  w.props.set("KEY_A", "one");
  w.resetMetrics();

  let loads = 0;
  const load = () => [{ n: ++loads }];
  RequestMemo.openById(w.registry.getId());
  RequestMemo.openById(w.registry.getId());
  assert.equal(w.metrics.openById, 2);

  assert.equal(RequestMemo.prop("KEY_A"), "one");
  w.props.set("KEY_A", "two");
  assert.equal(RequestMemo.prop("KEY_A"), "two");
  assert.equal(w.metrics.propsGet, 2);

  assert.deepEqual(RequestMemo.getTable("t", load), [{ n: 1 }]);
  assert.deepEqual(RequestMemo.getTable("t", load), [{ n: 2 }]);
  assert.equal(RequestMemo.hasTable("t"), false);

  RequestMemo.markHeaders("h1");
  assert.equal(RequestMemo.hasHeaders("h1"), false);

  RequestMemo.timeZone();
  RequestMemo.timeZone();
  assert.equal(w.metrics.tzGet, 2);
});

test(
  "RequestMemo: memoizes handles, properties, tables, headers and time zone " + "inside a scope",
  () => {
    const w = createWorld();
    const { RequestMemo } = w.ctx;
    w.props.set("A", "alpha");
    w.props.set("EMPTY", "");
    w.resetMetrics();

    let loads = 0;
    RequestMemo.withScope(() => {
      const ss1 = RequestMemo.openById(w.registry.getId());
      const ss2 = RequestMemo.openById(w.registry.getId());
      assert.equal(ss1, ss2);
      assert.equal(w.metrics.openById, 1);

      assert.equal(RequestMemo.prop("A"), "alpha");
      assert.equal(RequestMemo.prop("EMPTY"), "");
      assert.equal(RequestMemo.prop("MISSING"), null);
      assert.equal(RequestMemo.props().A, "alpha");
      assert.equal(w.metrics.propsGetAll, 1);
      assert.equal(w.metrics.propsGet, 0);

      const rows1 = RequestMemo.getTable("forms", () => [{ id: ++loads }]);
      const rows2 = RequestMemo.getTable("forms", () => [{ id: ++loads }]);
      assert.deepEqual(plain(rows1), [{ id: 1 }]);
      assert.deepEqual(plain(rows2), [{ id: 1 }]);
      assert.equal(RequestMemo.hasTable("forms"), true);
      assert.equal(loads, 1);

      RequestMemo.clearTable("forms");
      assert.equal(RequestMemo.hasTable("forms"), false);
      assert.deepEqual(plain(RequestMemo.getTable("forms", () => [{ id: ++loads }])), [{ id: 2 }]);

      assert.equal(RequestMemo.hasHeaders("ss:Forms:id"), false);
      RequestMemo.markHeaders("ss:Forms:id");
      assert.equal(RequestMemo.hasHeaders("ss:Forms:id"), true);
      RequestMemo.clearHeaders("ss:Forms:id");
      assert.equal(RequestMemo.hasHeaders("ss:Forms:id"), false);

      assert.equal(RequestMemo.timeZone(), "Africa/Cairo");
      assert.equal(RequestMemo.timeZone(), "Africa/Cairo");
      assert.equal(w.metrics.tzGet, 1);
    });
  },
);

test("RequestMemo: returns fresh copies from getTable and props so mutations never alias", () => {
  const w = createWorld();
  const { RequestMemo } = w.ctx;
  w.props.set("SITE_URL", "https://example.com");

  RequestMemo.withScope(() => {
    const first = RequestMemo.getTable("clients", () => [
      { id: "c1", forms: ["f1"], nested: { ok: true } },
    ]);
    first[0].forms.push("mutated");
    first[0].nested.ok = false;
    first.push({ id: "extra" });

    const second = RequestMemo.getTable("clients", () => {
      throw new Error("should not reload");
    });
    assert.deepEqual(plain(second), [{ id: "c1", forms: ["f1"], nested: { ok: true } }]);

    const props1 = RequestMemo.props();
    props1.SITE_URL = "https://changed.example";
    assert.equal(RequestMemo.prop("SITE_URL"), "https://example.com");
  });
});

test("RequestMemo: nested scopes stay isolated and pop cleanly even on thrown errors", () => {
  const w = createWorld();
  const { RequestMemo } = w.ctx;
  w.props.set("MODE", "outer");

  RequestMemo.withScope(() => {
    assert.equal(RequestMemo.prop("MODE"), "outer");
    assert.deepEqual(
      RequestMemo.getTable("k", () => ["outer-val"]),
      ["outer-val"],
    );
    RequestMemo.markHeaders("h-outer");

    assert.throws(() => {
      RequestMemo.withScope(() => {
        w.props.set("MODE", "inner");
        assert.equal(RequestMemo.prop("MODE"), "inner");
        assert.equal(RequestMemo.hasTable("k"), false);
        assert.equal(RequestMemo.hasHeaders("h-outer"), false);
        assert.deepEqual(
          RequestMemo.getTable("k", () => ["inner-val"]),
          ["inner-val"],
        );
        RequestMemo.clearTables();
        throw new Error("inner boom");
      });
    }, /inner boom/);

    // Outer frame stayed intact after the inner scope threw and popped.
    assert.equal(RequestMemo.prop("MODE"), "outer");
    assert.deepEqual(
      RequestMemo.getTable("k", () => ["reloaded"]),
      ["outer-val"],
    );
    assert.equal(RequestMemo.hasHeaders("h-outer"), true);
  });

  // Back outside all scopes: no residual frame on the stack.
  assert.equal(RequestMemo.hasHeaders("h-outer"), false);
  assert.equal(RequestMemo.hasTable("k"), false);
});

test(
  "RequestMemo: Lock.withLock clears tables and props on entry while keeping " + "handles and tz",
  () => {
    const w = createWorld();
    const { RequestMemo, Properties, Lock } = w.ctx;
    w.props.set("VER", "1");
    w.resetMetrics();

    let tableLoads = 0;
    RequestMemo.withScope(() => {
      RequestMemo.openById(w.registry.getId());
      RequestMemo.timeZone();
      assert.equal(RequestMemo.prop("VER"), "1");
      Properties.setProp("LOCAL", "1");
      assert.equal(RequestMemo.prop("LOCAL"), "1");
      assert.equal(w.metrics.propsGetAll, 1);
      assert.deepEqual(
        RequestMemo.getTable("forms", () => [++tableLoads]),
        [1],
      );

      // External writer modifies state just before the lock is acquired.
      w.beforeLock = () => {
        w.props.set("VER", "2");
      };

      Lock.withLock(() => {
        // Tables and props were invalidated at the lock boundary.
        assert.equal(RequestMemo.prop("VER"), "2");
        assert.equal(RequestMemo.prop("LOCAL"), "1");
        assert.deepEqual(
          RequestMemo.getTable("forms", () => [++tableLoads]),
          [2],
        );
        // Nested lock entry does NOT clear again while LOCK_DEPTH_ > 0.
        Lock.withLock(() => {
          assert.deepEqual(
            RequestMemo.getTable("forms", () => [++tableLoads]),
            [2],
          );
        });
        // Spreadsheet handles and time zone survived lock acquisition.
        RequestMemo.openById(w.registry.getId());
        RequestMemo.timeZone();
      });
    });

    assert.equal(tableLoads, 2);
    assert.equal(w.metrics.openById, 1);
    assert.equal(w.metrics.tzGet, 1);
    assert.equal(w.metrics.propsGetAll, 2);
  },
);

test(
  "RequestMemo: Properties.setProp and Properties.deleteProp update the " +
    "cached snapshot in place",
  () => {
    const w = createWorld();
    const { RequestMemo, Properties } = w.ctx;
    w.props.set("SITE_URL", "https://old.example");
    w.props.set("OTHER", "keep");
    w.props.set("STALE", "bye");
    w.resetMetrics();

    // Outside any scope, setProp and deleteProp are safe no-ops.
    RequestMemo.setProp("NOOP", "1");
    RequestMemo.deleteProp("NOOP");
    assert.equal(w.metrics.propsGetAll, 0);

    // Writing before loading leaves frame.props null so the first read loads all props.
    RequestMemo.withScope(() => {
      Properties.setProp("EARLY", "yes");
      Properties.deleteProp("STALE");
      assert.equal(w.metrics.propsGetAll, 0, "unloaded snapshot stays null until first read");
      assert.equal(Properties.getProp("OTHER"), "keep");
      assert.equal(Properties.getProp("EARLY"), "yes");
      assert.equal(Properties.getProp("STALE"), null);
      assert.equal(w.metrics.propsGetAll, 1, "first read loads full snapshot once");

      // Subsequent writes and deletes update the loaded snapshot in place with 0 reloads.
      assert.equal(Properties.getProp("SITE_URL"), "https://old.example");
      Properties.setProp("SITE_URL", "https://new.example");
      Properties.setProp("COUNT", 42);
      Properties.setProps({ BATCH_A: "one", BATCH_B: 2 });
      assert.equal(Properties.getProp("SITE_URL"), "https://new.example");
      assert.equal(Properties.getProp("COUNT"), "42");
      assert.equal(Properties.getProp("BATCH_A"), "one");
      assert.equal(Properties.getProp("BATCH_B"), "2");
      assert.equal(Properties.getAllProps().SITE_URL, "https://new.example");
      Properties.deleteProp("SITE_URL");
      assert.equal(Properties.getProp("SITE_URL"), null);
      assert.equal("SITE_URL" in Properties.getAllProps(), false);
      assert.equal(Properties.getProp("OTHER"), "keep");
      assert.equal(
        w.metrics.propsGetAll,
        1,
        "in-place setProp/setProps/deleteProp trigger 0 reloads",
      );
      assert.equal(w.metrics.propsGet, 0);
    });
  },
);
