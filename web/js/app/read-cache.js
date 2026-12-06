/**
 * Client-side in-memory SWR read cache, in-flight request deduplication, and
 * public-only `getForm` `localStorage` SWR cache. Admin data, PINs, keys,
 * viewer rows and submissions never touch persistent storage (SECURITY.md).
 */
(function (App) {
  "use strict";

  /** Read actions safe to cache in memory and deduplicate in flight. */
  var READ_ACTIONS = {
    getForm: true,
    "admin.forms.list": true,
    "admin.lists.get": true,
    "admin.clients.list": true,
    "admin.submissions": true,
    "admin.forms.get": true,
    "viewer.open": true,
    "viewer.me": true,
    "viewer.data": true,
  };

  var FRESH_TTL_MS = 15000;
  var STALE_TTL_MS = 60000;
  var MAX_MEM_ENTRIES = 40;
  var PUBLIC_PREFIX = "fp_form_swr:";
  var PUBLIC_TTL_MS = 600000;
  var PUBLIC_CAP = 5;

  var mem = Object.create(null);
  var inflight = Object.create(null);
  var generation = 0;

  /**
   * Tells whether an API action is a cacheable read.
   *
   * @param {string} action The action name.
   * @return {boolean} True when it is in the read allowlist.
   */
  function isRead(action) {
    return !!READ_ACTIONS[action];
  }

  /**
   * Deep-copies a JSON value so callers cannot mutate cached snapshots.
   *
   * @param {*} value The value to copy.
   * @return {*} A detached copy.
   */
  function clone(value) {
    if (value == null || typeof value !== "object") return value;
    if (typeof structuredClone === "function") return structuredClone(value);
    return JSON.parse(JSON.stringify(value));
  }

  /**
   * Serializes a plain value with sorted keys for deterministic cache keys.
   *
   * @param {*} value The value to serialize.
   * @return {string} Deterministic JSON representation.
   */
  function stableString(value) {
    if (value == null || typeof value !== "object") return JSON.stringify(value);
    if (Array.isArray(value)) return "[" + value.map(stableString).join(",") + "]";
    var keys = Object.keys(value).sort();
    var parts = [];
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (value[k] !== undefined) parts.push(JSON.stringify(k) + ":" + stableString(value[k]));
    }
    return "{" + parts.join(",") + "}";
  }

  /** Evicts the oldest in-memory entry when the cache passes its cap. */
  function trimMem() {
    var keys = Object.keys(mem);
    if (keys.length <= MAX_MEM_ENTRIES) return;
    var oldest = keys[0];
    for (var i = 1; i < keys.length; i++) {
      if (mem[keys[i]].at < mem[oldest].at) oldest = keys[i];
    }
    delete mem[oldest];
  }

  /** Clears all in-memory cached entries and invalidates in-flight writes. */
  function clear() {
    generation += 1;
    mem = Object.create(null);
    inflight = Object.create(null);
  }

  /**
   * Runs `loader`, deduplicating concurrent requests and storing the result
   * when no invalidation happened while in flight.
   *
   * @param {string} key The deterministic cache key.
   * @param {function(): !Promise<!Object>} loader Performs the network fetch.
   * @param {function(!Object)=} onFresh Callback for background refreshes.
   * @return {!Promise<!Object>} Detached copy of the response.
   */
  function fetchAndStore(key, loader, onFresh) {
    if (!inflight[key]) {
      var gen = generation;
      var req = Promise.resolve()
        .then(loader)
        .then(function (data) {
          if (generation === gen) {
            mem[key] = { data: clone(data), at: Date.now() };
            trimMem();
          }
          return data;
        })
        .finally(function () {
          if (inflight[key] === req) delete inflight[key];
        });
      inflight[key] = req;
    }
    return inflight[key].then(function (data) {
      var copy = clone(data);
      if (onFresh) onFresh(copy);
      return copy;
    });
  }

  /**
   * Reads a cacheable action with SWR and in-flight deduplication.
   *
   * @param {!Object} payload The request payload.
   * @param {function(): !Promise<!Object>} loader Fetches live data on miss.
   * @param {{force: (boolean|undefined), onFresh: (function(!Object)|undefined)}=} opts
   *     Optional cache controls.
   * @return {!Promise<!Object>} The answer.
   */
  function read(payload, loader, opts) {
    if (!isRead(payload.action)) return loader();
    var o = opts || {};
    var key = stableString(payload);
    if (!o.force && mem[key]) {
      var age = Date.now() - mem[key].at;
      if (age <= FRESH_TTL_MS) return Promise.resolve(clone(mem[key].data));
      if (age <= STALE_TTL_MS) {
        void fetchAndStore(key, loader, o.onFresh).catch(function () {
          /* keep stale view on background refresh error */
        });
        return Promise.resolve(clone(mem[key].data));
      }
      delete mem[key];
    }
    if (o.force) delete mem[key];
    return fetchAndStore(key, loader);
  }

  /**
   * Returns `localStorage` when available, or null when blocked.
   *
   * @return {?Storage} The storage object, or null.
   */
  function local() {
    try {
      return window.localStorage;
    } catch {
      return null;
    }
  }

  /**
   * Returns the build-versioned prefix for public `getForm` SWR keys.
   *
   * @return {string} The prefix ending in `:`.
   */
  function versionPrefix() {
    return PUBLIC_PREFIX + String(window.APP_CONFIG?.VERSION || "dev") + ":";
  }

  /**
   * Reads a cached public `getForm` definition from `localStorage` when fresh.
   * Never includes live `taken` slot counts.
   *
   * @param {string} slug The form slug.
   * @return {?Object} `{ok: true, form, state}` or null.
   */
  function readPublicForm(slug) {
    var store = local();
    if (!store || !slug) return null;
    var key = versionPrefix() + slug;
    try {
      var raw = store.getItem(key);
      if (!raw) return null;
      var entry = JSON.parse(raw);
      if (!entry?.data?.form || Date.now() - entry.at > PUBLIC_TTL_MS) {
        store.removeItem(key);
        return null;
      }
      entry.used = Date.now();
      store.setItem(key, JSON.stringify(entry));
      return clone(entry.data);
    } catch {
      return null;
    }
  }

  /**
   * Prunes expired, stale-version, and least-recently-used public form entries.
   *
   * @param {!Storage} store The `localStorage` instance.
   * @param {string} keepKey The key being written now.
   */
  function prunePublicForms(store, keepKey) {
    var prefix = versionPrefix();
    var now = Date.now();
    var active = [];
    for (var i = store.length - 1; i >= 0; i--) {
      var k = store.key(i);
      if (!k || k.indexOf(PUBLIC_PREFIX) !== 0 || k === keepKey) continue;
      if (k.indexOf(prefix) !== 0) {
        store.removeItem(k);
        continue;
      }
      try {
        var entry = JSON.parse(store.getItem(k) || "");
        if (!entry?.data?.form || now - entry.at > PUBLIC_TTL_MS) store.removeItem(k);
        else active.push({ key: k, used: entry.used || entry.at || 0 });
      } catch {
        store.removeItem(k);
      }
    }
    active.sort(function (a, b) {
      return a.used - b.used;
    });
    while (active.length >= PUBLIC_CAP) store.removeItem(active.shift().key);
  }

  /**
   * Persists a public `getForm` definition (without live `taken` counts) into
   * `localStorage` with an LRU cap and versioned key.
   *
   * @param {string} slug The form slug.
   * @param {?Object} res The `getForm` response.
   */
  function writePublicForm(slug, res) {
    var store = local();
    if (!store || !slug || !res?.form) return;
    var key = versionPrefix() + slug;
    var now = Date.now();
    var safe = { ok: true, form: clone(res.form), state: res.state };
    try {
      prunePublicForms(store, key);
      store.setItem(key, JSON.stringify({ at: now, used: now, data: safe }));
    } catch {
      /* quota exceeded or storage locked */
    }
  }

  App.readCache = {
    isRead: isRead,
    read: read,
    clear: clear,
    readPublicForm: readPublicForm,
    writePublicForm: writePublicForm,
    FRESH_TTL_MS: FRESH_TTL_MS,
    STALE_TTL_MS: STALE_TTL_MS,
    PUBLIC_TTL_MS: PUBLIC_TTL_MS,
    PUBLIC_CAP: PUBLIC_CAP,
  };
})(window.App);
