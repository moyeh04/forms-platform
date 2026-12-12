/**
 * The state of the instructor page and its calls, with no drawing: the link
 * and form in the address, per-form cached data with local day filtering,
 * monotonic load sequencing, and pre-indexed Arabic-aware search.
 */
(function (App) {
  "use strict";

  var V = {};
  App.viewer = V;

  /**
   * Page state: link token, open form slug, viewer profile, currently filtered
   * view data, cached full per-form data (`allData`), monotonic `loadSeq`,
   * booking mode/day, search query, progress views, errors and access key.
   */
  V.state = {
    token: "",
    slug: "",
    me: null,
    data: null,
    allData: {},
    loadSeq: 0,
    mode: "auto",
    dayId: "",
    q: "",
    views: {},
    board: {},
    error: "",
    key: "",
    askKey: false,
    keyError: "",
  };
  var S = V.state;

  /** The access key is kept for this tab only, under the link it opens. */
  var KEY_STORE = "fp_viewer_key_";

  /** Arabic diacritics and tatweel removed when indexing and querying. */
  var AR_MARKS = /[ً-ٰٟـ]/g;

  /** The errors that mean the link needs its key, or a right one. */
  V.KEY_ERRORS = ["key_needed", "bad_access_key", "key_locked"];

  /** Pre-indexed normalized search text per row/group object. */
  var searchIndex = new WeakMap();

  /**
   * Normalizes text for case-insensitive, Arabic-tolerant search.
   *
   * @param {*} text Any string or value.
   * @return {string} Normalized lower-case string.
   */
  function normalizeSearch(text) {
    return Rules.latinDigits(text)
      .replace(AR_MARKS, "")
      .replace(/[إأآٱ]/g, "ا")
      .replace(/ى/g, "ي")
      .replace(/ة/g, "ه")
      .toLowerCase();
  }

  /**
   * Collects leaf text values from a row or team group object.
   *
   * @param {*} value The value to walk.
   * @param {!Array<string>} out Output buffer.
   */
  function collectText(value, out) {
    if (value == null || typeof value === "boolean") return;
    if (typeof value !== "object") {
      out.push(String(value));
      return;
    }
    if (Array.isArray(value)) {
      for (var i = 0; i < value.length; i++) collectText(value[i], out);
      return;
    }
    var keys = Object.keys(value);
    for (var j = 0; j < keys.length; j++) collectText(value[keys[j]], out);
  }

  /**
   * Indexes one row or group object for O(1) search lookups.
   *
   * @param {!Object} obj The row or group.
   * @return {string} The indexed normalized string.
   */
  V.reindex = function (obj) {
    var parts = [];
    collectText(obj, parts);
    if (obj?.time) parts.push(Rules.formatSlotLabel(obj, obj.time));
    var indexed = normalizeSearch(parts.join(" "));
    searchIndex.set(obj, indexed);
    return indexed;
  };

  /**
   * Pre-indexes every row or group in a loaded viewer payload.
   *
   * @param {?Object} d The viewer data payload.
   */
  function indexData(d) {
    if (!d) return;
    var items = d.kind === "team" ? d.groups : d.rows;
    if (!Array.isArray(items)) return;
    for (var i = 0; i < items.length; i++) V.reindex(items[i]);
  }

  /**
   * Reads the key kept for this link in this tab.
   *
   * @return {string} The key, or '' when none is kept or storage is off.
   */
  V.storedKey = function () {
    try {
      return window.sessionStorage.getItem(KEY_STORE + S.token) || "";
    } catch {
      return "";
    }
  };

  /** Clears cached viewer datasets, profile, read cache, and boot entries. */
  V.clearSession = function () {
    if (App.readCache) App.readCache.clear();
    if (App.api?.clearBoot) App.api.clearBoot();
    S.allData = {};
    S.data = null;
    S.me = null;
  };

  /**
   * Keeps the key for this link in this tab, or forgets it and clears cached
   * viewer data.
   *
   * @param {string} k The key, or '' to forget it.
   */
  V.storeKey = function (k) {
    try {
      if (k) window.sessionStorage.setItem(KEY_STORE + S.token, k);
      else window.sessionStorage.removeItem(KEY_STORE + S.token);
    } catch {
      /* storage off */
    }
    if (!k) V.clearSession();
  };

  /**
   * Calls the server as the link. Every call carries the key when set.
   *
   * @param {string} action The action.
   * @param {!Object=} extra What the action needs.
   * @param {!Object=} opts Optional cache controls.
   * @return {!Promise<!Object>} The answer.
   */
  V.call = function (action, extra, opts) {
    return App.api.viewer(
      action,
      S.token,
      Object.assign({ accessKey: S.key || undefined }, extra || {}),
      opts,
    );
  };

  /**
   * Reads the link (`t`) and the form (`f`) from the address.
   *
   * @return {{t: string, f: string}} The link and the form.
   */
  V.params = function () {
    var u = new URLSearchParams(window.location.search);
    return { t: u.get("t") || "", f: u.get("f") || "" };
  };

  /**
   * Whether a booking form has a day dated today.
   *
   * @param {!Object} d The data of the form.
   * @return {boolean} True when today is one of its days.
   */
  function hasToday(d) {
    if (d.kind !== "reservation") return false;
    var dayHit = (d.days || []).some(function (x) {
      return x.date && x.date === d.today;
    });
    if (dayHit) return true;
    return (d.rows || []).some(function (r) {
      return r.effectiveDate && r.effectiveDate === d.today;
    });
  }

  /**
   * Computes `S.data` from the cached full dataset for the active form and
   * reservation mode (`today`, `day`, or `all`) with zero network calls.
   */
  V.applyView = function () {
    var raw = S.allData[S.slug];
    if (!raw) {
      S.data = null;
      return;
    }
    if (raw.kind !== "reservation") {
      S.data = raw;
      return;
    }
    if (S.mode === "auto") S.mode = hasToday(raw) ? "today" : "all";
    var rows = raw.rows || [];
    if (S.mode === "today") {
      rows = rows.filter(function (r) {
        return (
          (r.date && r.date === raw.today) || (r.effectiveDate && r.effectiveDate === raw.today)
        );
      });
    } else if (S.mode === "day") {
      rows = rows.filter(function (r) {
        return r.dayId === S.dayId;
      });
    }
    S.data = Object.assign({}, raw, { rows: rows });
  };

  /**
   * Stores a full `mode: "all"` payload for a form, indexes its rows, and
   * applies the active view filter.
   *
   * @param {string} slug The form slug.
   * @param {?Object} data The full viewer data payload.
   */
  V.takeData = function (slug, data) {
    indexData(data);
    if (slug && data) S.allData[slug] = data;
    V.applyView();
  };

  /**
   * Loads the open form's full dataset (`mode: "all"`), reusing the in-memory
   * copy unless `force` is true and discarding stale out-of-order answers.
   *
   * @param {boolean=} force True to bypass the per-form cache and refetch.
   * @return {!Promise<boolean>} True if this load updated `S.data`.
   */
  V.load = async function (force) {
    S.loadSeq += 1;
    if (!force && S.allData[S.slug]) {
      V.applyView();
      return true;
    }
    var seq = S.loadSeq;
    var slug = S.slug;
    var res = await V.call(
      "viewer.data",
      { slug: slug, mode: "all" },
      force ? { force: true } : undefined,
    );
    if (seq !== S.loadSeq) return false;
    V.takeData(slug, res);
    return true;
  };

  /**
   * Says whether the open form shows its teams or their progress.
   *
   * @return {string} 'teams' or 'progress'.
   */
  V.view = function () {
    if (!S.views[S.slug]) S.views[S.slug] = App.progress.savedView(S.slug);
    return S.views[S.slug];
  };

  /**
   * Whether a row or group matches the active search query using its
   * pre-indexed normalized text.
   *
   * @param {!Object} obj The row or group.
   * @return {boolean} True when it matches, or nothing is searched.
   */
  V.matches = function (obj) {
    var q = normalizeSearch(S.q.trim());
    if (!q) return true;
    var hay = searchIndex.has(obj) ? searchIndex.get(obj) : V.reindex(obj);
    return hay.indexOf(q) !== -1;
  };
})(window.App);
