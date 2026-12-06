/**
 * Per-request memoization for Sheets handles, script properties, parsed
 * tables, verified headers and the script time zone.
 *
 * Caching is active only inside `withScope(fn)`, which maintains a frame
 * stack so nested calls (for example, re-entrant test hooks) stay isolated
 * and calls outside any scope pass straight through with no caching.
 */

var RequestMemo = (function () {
  /** Active scope frames, innermost last. */
  var stack_ = [];

  /**
   * Returns the innermost active scope frame, or null outside any scope.
   *
   * @return {?Object} The active frame.
   */
  function frame_() {
    return stack_.length ? stack_[stack_.length - 1] : null;
  }

  /**
   * Says whether an object has a key of its own.
   *
   * @param {!Object} obj The object.
   * @param {string} key The key.
   * @return {boolean} True when the key is own.
   */
  function hasOwn_(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  /**
   * Copies plain values deeply so mutating a memoized row never corrupts the
   * cached entry.
   *
   * @param {*} v The value to copy.
   * @return {*} A fresh copy.
   */
  function cloneValue_(v) {
    if (!v || typeof v !== "object") return v;
    if (v instanceof Date || Object.prototype.toString.call(v) === "[object Date]") {
      return new Date(v.getTime());
    }
    if (Array.isArray(v)) return v.map(cloneValue_);
    var out = {};
    var keys = Object.keys(v);
    var i;
    for (i = 0; i < keys.length; i++) out[keys[i]] = cloneValue_(v[keys[i]]);
    return out;
  }

  /**
   * Runs `fn` inside a fresh memoization scope, popping it even on error.
   *
   * @param {function(): T} fn The work.
   * @return {T} What `fn` returns.
   * @template T
   */
  function withScope(fn) {
    stack_.push({ handles: {}, props: null, tables: {}, headers: {}, tz: null });
    try {
      return fn();
    } finally {
      stack_.pop();
    }
  }

  /**
   * Opens a spreadsheet by id, memoized within the active scope.
   *
   * @param {string} id The spreadsheet id.
   * @return {!SpreadsheetApp.Spreadsheet} The spreadsheet handle.
   */
  function openById(id) {
    var f = frame_();
    if (!f) return SpreadsheetApp.openById(id);
    if (!hasOwn_(f.handles, id)) f.handles[id] = SpreadsheetApp.openById(id);
    return f.handles[id];
  }

  /**
   * Reads every script property once per active scope.
   *
   * @return {!Object<string, string>} A copy of the script properties map.
   */
  function props() {
    var f = frame_();
    if (!f) return PropertiesService.getScriptProperties().getProperties();
    if (!f.props) f.props = PropertiesService.getScriptProperties().getProperties();
    return Object.assign({}, f.props);
  }

  /**
   * Reads one script property from the scope's batched snapshot, or directly
   * outside any scope.
   *
   * @param {string} key The property key.
   * @return {?string} The value, or null when missing.
   */
  function prop(key) {
    var f = frame_();
    if (!f) return PropertiesService.getScriptProperties().getProperty(key);
    if (!f.props) f.props = PropertiesService.getScriptProperties().getProperties();
    return hasOwn_(f.props, key) ? f.props[key] : null;
  }

  /**
   * Updates one cached script property in place when the active scope has
   * already loaded its property snapshot, leaving an unloaded snapshot null.
   *
   * @param {string} key The property key.
   * @param {*} val The new value, stored as a string like PropertiesService.
   */
  function setProp(key, val) {
    var f = frame_();
    if (f && f.props) f.props[key] = String(val);
  }

  /**
   * Removes one cached script property in place when the active scope has
   * already loaded its property snapshot, leaving an unloaded snapshot null.
   *
   * @param {string} key The property key.
   */
  function deleteProp(key) {
    var f = frame_();
    if (f && f.props) delete f.props[key];
  }

  /** Drops the cached script properties in the active scope. */
  function clearProps() {
    var f = frame_();
    if (f) f.props = null;
  }

  /**
   * Reads a memoized table value in the active scope, returning a fresh copy
   * so caller mutations never alias the cache.
   *
   * @param {string} key The cache key.
   * @param {function(): T} loader Runs on cache miss or outside any scope.
   * @return {T} A fresh copy of the table value.
   * @template T
   */
  function getTable(key, loader) {
    var f = frame_();
    if (!f) return loader();
    if (!hasOwn_(f.tables, key)) f.tables[key] = loader();
    return cloneValue_(f.tables[key]);
  }

  /**
   * Returns the cached array length of a table key without cloning it, or -1
   * when the key is not cached in the active scope.
   *
   * @param {string} key The cache key.
   * @return {number} The array length, or -1 when missing.
   */
  function tableLength(key) {
    var f = frame_();
    if (!f || !hasOwn_(f.tables, key) || !Array.isArray(f.tables[key])) return -1;
    return f.tables[key].length;
  }

  /**
   * Says whether a table key is currently cached in the active scope.
   *
   * @param {string} key The cache key.
   * @return {boolean} True when cached in the active scope.
   */
  function hasTable(key) {
    var f = frame_();
    return !!(f && hasOwn_(f.tables, key));
  }

  /**
   * Drops one cached table entry in the active scope.
   *
   * @param {string} key The cache key.
   */
  function clearTable(key) {
    var f = frame_();
    if (f) delete f.tables[key];
  }

  /** Drops every cached table entry in the active scope. */
  function clearTables() {
    var f = frame_();
    if (f) f.tables = {};
  }

  /**
   * Says whether a tab's headers were already verified in the active scope.
   *
   * @param {string} key The `(spreadsheetId, tabName, headerKey)` key.
   * @return {boolean} True when already verified.
   */
  function hasHeaders(key) {
    var f = frame_();
    return !!(f && hasOwn_(f.headers, key));
  }

  /**
   * Records a tab's headers as verified in the active scope.
   *
   * @param {string} key The `(spreadsheetId, tabName, headerKey)` key.
   */
  function markHeaders(key) {
    var f = frame_();
    if (f) f.headers[key] = true;
  }

  /**
   * Drops verified header state in the active scope, for one key or all.
   *
   * @param {string=} key Optional header key; clears all when omitted.
   */
  function clearHeaders(key) {
    var f = frame_();
    if (!f) return;
    if (key) delete f.headers[key];
    else f.headers = {};
  }

  /**
   * Reads the script time zone, memoized within the active scope.
   *
   * @return {string} The IANA time zone identifier.
   */
  function timeZone() {
    var f = frame_();
    if (!f) return Session.getScriptTimeZone();
    if (!f.tz) f.tz = Session.getScriptTimeZone();
    return f.tz;
  }

  return {
    withScope,
    openById,
    props,
    prop,
    setProp,
    deleteProp,
    clearProps,
    getTable,
    tableLength,
    hasTable,
    clearTable,
    clearTables,
    hasHeaders,
    markHeaders,
    clearHeaders,
    timeZone,
  };
})();
