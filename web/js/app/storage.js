/**
 * Safe Web Storage wrapper shared across all pages. Locked-down browsers or
 * private modes can throw on access or quota limits; every read falls back
 * to `null` and every write or removal fails silently.
 */
(function (App) {
  "use strict";

  /**
   * Returns `window[kind]` when accessible, or null when blocked.
   *
   * @param {string} kind Either `'localStorage'` or `'sessionStorage'`.
   * @return {?Storage} Storage object, or null.
   */
  function storeOf(kind) {
    try {
      return window[kind] || null;
    } catch {
      return null;
    }
  }

  /**
   * Reads a key from the chosen Web Storage area.
   *
   * @param {string} kind Either `'localStorage'` or `'sessionStorage'`.
   * @param {string} key Storage key.
   * @return {?string} Stored value, or null when absent or blocked.
   */
  function read(kind, key) {
    try {
      var s = storeOf(kind);
      return s ? s.getItem(key) : null;
    } catch {
      return null;
    }
  }

  /**
   * Writes a key to the chosen Web Storage area, ignoring errors.
   *
   * @param {string} kind Either `'localStorage'` or `'sessionStorage'`.
   * @param {string} key Storage key.
   * @param {string} value Value to write.
   * @return {boolean} True when written without throwing.
   */
  function write(kind, key, value) {
    try {
      var s = storeOf(kind);
      if (!s) return false;
      s.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Removes a key from the chosen Web Storage area, ignoring errors.
   *
   * @param {string} kind Either `'localStorage'` or `'sessionStorage'`.
   * @param {string} key Storage key.
   */
  function drop(kind, key) {
    try {
      var s = storeOf(kind);
      if (s) s.removeItem(key);
    } catch {
      /* storage off */
    }
  }

  App.storage = {
    get: read.bind(null, "localStorage"),
    set: write.bind(null, "localStorage"),
    remove: drop.bind(null, "localStorage"),
    sessionGet: read.bind(null, "sessionStorage"),
    sessionSet: write.bind(null, "sessionStorage"),
    sessionRemove: drop.bind(null, "sessionStorage"),
  };
})(window.App);
