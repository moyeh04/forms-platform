/**
 * Client-side in-memory SWR read cache, in-flight request deduplication,
 * seeding, and scoped write invalidation. Private admin/viewer data stays in
 * memory only (SECURITY.md); `public-cache.model.js` adds public `getForm`
 * `localStorage` SWR on the student page.
 */
(function (App) {
  "use strict";

  var READ_ACTIONS = Object.assign(Object.create(null), {
    getForm: true,
    "admin.forms.list": true,
    "admin.lists.get": true,
    "admin.clients.list": true,
    "admin.submissions": true,
    "admin.matching.list": true,
    "admin.forms.get": true,
    "viewer.open": true,
    "viewer.me": true,
    "viewer.data": true,
  });

  var FRESH_TTL_MS = 15000;
  var STALE_TTL_MS = 300000;
  var MAX_MEM_ENTRIES = 40;
  var NO_INVALIDATE = new RegExp(
    "^admin\\.(?:login|keys\\.list|submission\\.key|clients\\.showKey|" +
      "views\\.rebuild|(?:print|download)\\..+)$",
  );
  var FORM_WRITE = /^admin\.(?:submission\.|progress\.|transfer\.|keys\.|matching\.|marks\.)/;
  var VIEWER_FORM_WRITE =
    /^viewer\.(?:marks\.(?:save|config)|review|progress\.mark|team\.acceptSize)$/;
  var PARENT_PROPAGATE = /^admin\.(?:submission\.(?:update|delete)|transfer\.decide)$/;
  var CLIENT_WRITE = /^admin\.clients\./;
  var LIST_WRITE = /^admin\.lists\./;

  var mem = Object.create(null);
  var inflight = Object.create(null);
  var keyGen = Object.create(null);
  var generation = 0;

  /**
   * Tells whether an API action is a cacheable read.
   * @param {string} action The action name.
   * @return {boolean} True when it is in the read allowlist.
   */
  function isRead(action) {
    return !!READ_ACTIONS[action];
  }

  /**
   * Deep-copies a JSON value so callers cannot mutate cached snapshots.
   * @param {*} value The value to copy.
   * @return {*} A detached copy.
   */
  function clone(value) {
    if (value == null || typeof value !== "object") return value;
    return typeof structuredClone === "function"
      ? structuredClone(value)
      : JSON.parse(JSON.stringify(value));
  }

  /**
   * Serializes a plain value with sorted keys for deterministic cache keys.
   * @param {*} value The value to serialize.
   * @return {string} Deterministic JSON representation.
   */
  function stableString(value) {
    if (value == null || typeof value !== "object") return JSON.stringify(value);
    if (Array.isArray(value)) return "[" + value.map(stableString).join(",") + "]";
    var parts = Object.keys(value)
      .sort()
      .filter((k) => value[k] !== undefined)
      .map((k) => JSON.stringify(k) + ":" + stableString(value[k]));
    return "{" + parts.join(",") + "}";
  }

  /** Evicts the oldest in-memory entry when the cache passes its cap. */
  function trimMem() {
    var keys = Object.keys(mem);
    if (keys.length <= MAX_MEM_ENTRIES) return;
    delete mem[keys.reduce((a, b) => (mem[b].at < mem[a].at ? b : a))];
  }

  /** Clears all in-memory cached entries and invalidates in-flight writes. */
  function clear() {
    generation += 1;
    mem = Object.create(null);
    inflight = Object.create(null);
    keyGen = Object.create(null);
  }

  /**
   * Resolves a form slug or id to its cached form id using in-memory entries.
   * @param {string} target Form slug or id.
   * @return {string} Form id when known, or "".
   */
  function cachedFormId(target) {
    if (!target || target.startsWith("f_")) return target || "";
    var keys = Object.keys(mem);
    for (var i = 0; i < keys.length; i++) {
      var d = mem[keys[i]].data;
      if (d?.form?.slug === target && d.form.id) return d.form.id;
      var found = Array.isArray(d?.forms) ? d.forms.find((f) => f.slug === target) : null;
      if (found?.id) return found.id;
    }
    return "";
  }

  /**
   * Drops cached and in-flight entries matching `predicate`.
   * @param {function(!Object, *=): boolean} predicate Tests each entry.
   */
  function invalidate(predicate) {
    if (typeof predicate !== "function") {
      clear();
      return;
    }
    [mem, inflight].forEach((bag) => {
      Object.keys(bag).forEach((k) => {
        if (!predicate(bag[k].payload, bag[k].data)) return;
        keyGen[k] = (keyGen[k] || 0) + 1;
        delete bag[k];
      });
    });
  }

  /**
   * Invalidates cached admin reads affected by a form-scoped write.
   * @param {string} a Action name.
   * @param {!Object} payload Request payload.
   */
  function invalidateForm(a, payload) {
    var target = String(payload?.slug || payload?.id || "");
    var propagate = PARENT_PROPAGATE.test(a);
    var parentId = propagate ? cachedFormId(target) : "";
    invalidate(function (p, data) {
      var act = p.action;
      if (act !== "admin.submissions" && act !== "admin.forms.get" && act !== "admin.matching.list")
        return false;
      var ref = String(p.slug || p.id || "");
      if (!target || target.startsWith("f_") || ref === target || ref.startsWith("f_")) return true;
      if (propagate && !data && (act === "admin.submissions" || act === "admin.forms.get"))
        return true;
      var kbSrc = data?.form?.keyBooking?.source;
      return !!(propagate && kbSrc && (!parentId || kbSrc === parentId));
    });
  }

  /**
   * Invalidates cached viewer reads only for the written form, keeping other
   * forms' cached views and `viewer.me` warm.
   * @param {!Object} payload Request payload.
   */
  function invalidateViewer(payload) {
    var target = String(payload?.slug || "");
    invalidate(function (p, data) {
      if (p.action === "viewer.data") return !target || String(p.slug || "") === target;
      if (p.action === "viewer.open") {
        var openSlug = String(data?.slug || p.slug || "");
        return !target || !openSlug || openSlug === target;
      }
      return false;
    });
  }

  /**
   * Invalidates only the cached entries affected by a mutating request.
   * @param {!Object} payload The mutating request payload.
   */
  function invalidateForWrite(payload) {
    var a = String(payload?.action || "");
    if (NO_INVALIDATE.test(a)) return;
    if (CLIENT_WRITE.test(a)) invalidate((p) => p.action === "admin.clients.list");
    else if (LIST_WRITE.test(a))
      invalidate((p) => p.action === "admin.lists.get" || p.action === "admin.forms.get");
    else if (FORM_WRITE.test(a)) invalidateForm(a, payload);
    else if (VIEWER_FORM_WRITE.test(a)) invalidateViewer(payload);
    else clear();
  }

  /**
   * Seeds the in-memory read cache with a response snapshot.
   * @param {!Object} payload The matching request payload.
   * @param {!Object} data The response data to store.
   * @param {number=} at Optional source fetch timestamp in ms.
   */
  function seed(payload, data, at) {
    if (!isRead(payload?.action) || !data) return;
    var key = stableString(payload);
    var hasAt = typeof at === "number";
    if (hasAt && (!Number.isFinite(at) || at <= 0)) return;
    var stamp = hasAt ? at : Date.now();
    if (hasAt && mem[key] && mem[key].at >= stamp) return;
    keyGen[key] = (keyGen[key] || 0) + 1;
    delete inflight[key];
    mem[key] = { data: clone(data), at: stamp, payload: clone(payload) };
    trimMem();
  }

  /**
   * Returns the cached fetch timestamp of `payload` in ms, or 0 if absent.
   * @param {!Object} payload The request payload.
   * @return {number} Cached timestamp in ms, or 0.
   */
  function fetchedAt(payload) {
    return isRead(payload?.action) && mem[stableString(payload)]
      ? mem[stableString(payload)].at
      : 0;
  }

  /**
   * Says whether `payload` is already fresh in memory or currently in flight.
   * @param {!Object} payload The request payload.
   * @return {boolean} True when a prefetch would be redundant.
   */
  function isFresh(payload) {
    if (!isRead(payload?.action)) return true;
    var key = stableString(payload);
    var hit = mem[key];
    var age = hit ? Date.now() - hit.at : -1;
    return !!(inflight[key] || (hit && age >= 0 && age <= FRESH_TTL_MS));
  }

  /**
   * Runs `loader`, deduplicating concurrent requests and storing the result.
   * @param {!Object} payload The request payload.
   * @param {function(): !Promise<!Object>} loader Performs the network fetch.
   * @param {function(!Object)=} onFresh Callback for background refreshes.
   * @return {!Promise<!Object>} Detached copy of the response.
   */
  function fetchAndStore(payload, loader, onFresh) {
    var key = stableString(payload);
    var [gen, kg] = [generation, keyGen[key] || 0];
    if (!inflight[key]) {
      var req = Promise.resolve()
        .then(loader)
        .then((data) => {
          if (generation === gen && (keyGen[key] || 0) === kg && inflight[key]?.req === req) {
            mem[key] = { data: clone(data), at: Date.now(), payload: clone(payload) };
            trimMem();
          }
          return data;
        })
        .finally(() => {
          if (inflight[key]?.req === req) delete inflight[key];
        });
      inflight[key] = { req, payload: clone(payload) };
    }
    return inflight[key].req.then((data) => {
      var copy = clone(data);
      if (onFresh && generation === gen && (keyGen[key] || 0) === kg) onFresh(copy);
      return copy;
    });
  }

  /**
   * Reads a cacheable action with SWR and in-flight deduplication.
   * @param {!Object} payload The request payload.
   * @param {function(boolean=): !Promise<!Object>} loader Fetches live data.
   * @param {!Object=} opts Optional cache controls (`force`, `waitRefresh`, `onFresh`, `onError`).
   * @return {!Promise<!Object>} The answer.
   */
  function read(payload, loader, opts) {
    if (!isRead(payload.action)) return loader(false);
    var [o, key] = [opts || {}, stableString(payload)];
    if (!o.force && mem[key]) {
      var age = Date.now() - mem[key].at;
      if (age >= 0 && age <= FRESH_TTL_MS) return Promise.resolve(clone(mem[key].data));
      if (age >= 0 && age <= STALE_TTL_MS) {
        if (o.waitRefresh) return fetchAndStore(payload, loader.bind(null, false), o.onFresh);
        void fetchAndStore(payload, loader.bind(null, true), o.onFresh).catch(
          (err) => o.onError && o.onError(err),
        );
        return Promise.resolve(clone(mem[key].data));
      }
      delete mem[key];
    }
    if (o.force) {
      keyGen[key] = (keyGen[key] || 0) + 1;
      delete mem[key];
      delete inflight[key];
    }
    return fetchAndStore(payload, loader.bind(null, false));
  }

  App.readCache = {
    isRead,
    clone,
    read,
    seed,
    fetchedAt,
    isFresh,
    invalidate,
    invalidateForWrite,
    clear,
    FRESH_TTL_MS,
    STALE_TTL_MS,
  };
})(window.App);
