/**
 * Public-only `getForm` `localStorage` SWR cache for the student page.
 * Persists only public form definitions (never live `taken` slot counts,
 * admin data, PINs, or student PII) under build-versioned LRU-capped keys.
 */
(function (App) {
  "use strict";

  var PUBLIC_PREFIX = "fp_form_swr:";
  var PUBLIC_TTL_MS = 600000;
  var PUBLIC_CAP = 5;

  /**
   * Returns `localStorage` when available, or null when blocked.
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
   * @return {string} The prefix ending in `:`.
   */
  function versionPrefix() {
    return PUBLIC_PREFIX + String(window.APP_CONFIG?.VERSION || "dev") + ":";
  }

  /**
   * Validates a parsed `localStorage` public form entry and its TTL.
   * @param {*} entry The parsed entry.
   * @param {number} now Current epoch milliseconds.
   * @return {boolean} True when valid and unexpired.
   */
  function validPublicEntry(entry, now) {
    var f = entry?.data?.form;
    if (!entry || typeof entry.at !== "number" || !Number.isFinite(entry.at)) return false;
    if (now < entry.at || now - entry.at > PUBLIC_TTL_MS) return false;
    if (!f || typeof f !== "object" || Array.isArray(f)) return false;
    if (typeof f.slug !== "string" || typeof f.title !== "string") return false;
    return (
      (f.fields === undefined || Array.isArray(f.fields)) &&
      (f.steps === undefined || Array.isArray(f.steps))
    );
  }

  /**
   * Removes one cached public `getForm` entry from `localStorage`.
   * @param {string} slug The form slug.
   */
  function removePublicForm(slug) {
    var store = local();
    if (!store || !slug) return;
    try {
      store.removeItem(versionPrefix() + slug);
    } catch {
      /* storage locked */
    }
  }

  /**
   * Reads a cached public `getForm` definition from `localStorage` when fresh.
   * @param {string} slug The form slug.
   * @return {?Object} `{ok: true, form, state}` or null.
   */
  function readPublicForm(slug) {
    var store = local();
    if (!store || !slug) return null;
    var key = versionPrefix() + slug;
    var now = Date.now();
    var entry;
    try {
      var raw = store.getItem(key);
      if (!raw) return null;
      entry = JSON.parse(raw);
      if (!validPublicEntry(entry, now)) {
        store.removeItem(key);
        return null;
      }
    } catch {
      removePublicForm(slug);
      return null;
    }
    var copy = App.readCache.clone(entry.data.form);
    var out = { ok: true, form: copy, state: String(entry.data.state || "") };
    try {
      entry.used = now;
      store.setItem(key, JSON.stringify(entry));
    } catch {
      /* quota exceeded or read-only storage */
    }
    return out;
  }

  /**
   * Prunes expired, stale-version, and least-recently-used public form entries.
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
        if (!validPublicEntry(entry, now)) store.removeItem(k);
        else {
          active.push({
            key: k,
            used: Number.isFinite(entry.used) ? entry.used : entry.at,
          });
        }
      } catch {
        store.removeItem(k);
      }
    }
    active.sort((a, b) => a.used - b.used);
    while (active.length >= PUBLIC_CAP) store.removeItem(active.shift().key);
  }

  /**
   * Persists a public `getForm` definition (without live `taken` counts) into
   * `localStorage` with an LRU cap and versioned key.
   * @param {string} slug The form slug.
   * @param {?Object} res The `getForm` response.
   */
  function writePublicForm(slug, res) {
    var store = local();
    if (!store || !slug || !res?.form) return;
    var key = versionPrefix() + slug;
    var now = Date.now();
    var safe = {
      ok: true,
      form: App.readCache.clone(res.form),
      state: String(res.state || ""),
    };
    try {
      prunePublicForms(store, key);
      store.setItem(key, JSON.stringify({ at: now, used: now, data: safe }));
    } catch {
      /* quota exceeded or storage locked */
    }
  }

  Object.assign(App.readCache, {
    readPublicForm,
    writePublicForm,
    removePublicForm,
    PUBLIC_TTL_MS,
    PUBLIC_CAP,
  });
})(window.App);
