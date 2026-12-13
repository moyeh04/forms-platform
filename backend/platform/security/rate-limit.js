/**
 * Cache-backed lockout counters stored as `count|untilMs` so every lockout
 * answer can carry exact remaining seconds and an ISO expiry timestamp.
 */

var RateLimit = (function () {
  /** The milliseconds in a second. */
  var MS_PER_SECOND_ = 1000;

  /** Largest finite millisecond timestamp accepted by `new Date(ms)`. */
  var MAX_DATE_MS_ = 8640000000000000;

  /**
   * Returns a valid positive Date timestamp in milliseconds, or `0` when
   * missing, non-finite, or out of range.
   *
   * @param {*} raw Candidate millisecond value.
   * @return {number} Validated timestamp or `0`.
   */
  function validMs_(raw) {
    var n = Number(raw);
    return Number.isFinite(n) && n > 0 && n <= MAX_DATE_MS_ ? n : 0;
  }

  /**
   * Reads a lockout counter from the script cache.
   *
   * @param {string} key The cache key.
   * @return {{count: number, untilMs: number}} Current count and expiry time.
   */
  function read(key) {
    var raw = CacheService.getScriptCache().get(key) || "0";
    var parts = raw.split("|");
    var count = Math.max(0, parseInt(parts[0], 10) || 0);
    var untilMs = validMs_(parts[1]);
    if (untilMs && untilMs <= Date.now()) return { count: 0, untilMs: 0 };
    return { count: count, untilMs: untilMs };
  }

  /**
   * Records a lockout count for `windowSeconds` and returns the stored entry.
   *
   * @param {string} key The cache key.
   * @param {number} count The failure count to store.
   * @param {number} windowSeconds The lockout window, in seconds.
   * @return {{count: number, untilMs: number}} The stored count and expiry.
   */
  function record(key, count, windowSeconds) {
    var untilMs = Date.now() + windowSeconds * MS_PER_SECOND_;
    CacheService.getScriptCache().put(key, count + "|" + untilMs, windowSeconds);
    return { count: count, untilMs: untilMs };
  }

  /**
   * Clears a lockout counter from the script cache.
   *
   * @param {string} key The cache key.
   */
  function clear(key) {
    CacheService.getScriptCache().remove(key);
  }

  /**
   * Computes the whole seconds remaining until `untilMs`.
   *
   * @param {number} untilMs Expiry timestamp in milliseconds.
   * @return {number} Whole seconds left, never below zero.
   */
  function secondsLeft(untilMs) {
    var endMs = validMs_(untilMs);
    if (!endMs) return 0;
    return Math.max(0, Math.ceil((endMs - Date.now()) / MS_PER_SECOND_));
  }

  /**
   * Builds the standard `{seconds, until}` lockout error details payload.
   *
   * @param {number} untilMs Expiry timestamp in milliseconds.
   * @return {{seconds: number, until: string}} Remaining seconds and ISO end.
   */
  function details(untilMs) {
    var endMs = validMs_(untilMs);
    var seconds = secondsLeft(endMs);
    return { seconds: seconds, until: new Date(endMs || Date.now()).toISOString() };
  }

  return { read, record, clear, secondsLeft, details };
})();
