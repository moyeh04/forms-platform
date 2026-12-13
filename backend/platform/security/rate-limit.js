/**
 * Cache-backed lockout counters stored as `count|untilMs` so every lockout
 * answer can carry exact remaining seconds and an ISO expiry timestamp.
 */

var RateLimit = (function () {
  /** The milliseconds in a second. */
  var MS_PER_SECOND_ = 1000;

  /**
   * Reads a lockout counter from the script cache.
   *
   * @param {string} key The cache key.
   * @return {{count: number, untilMs: number}} Current count and expiry time.
   */
  function read(key) {
    var raw = CacheService.getScriptCache().get(key) || "0";
    var parts = raw.split("|");
    return {
      count: parseInt(parts[0], 10) || 0,
      untilMs: Number(parts[1]) || 0,
    };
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
    if (!untilMs) return 0;
    return Math.max(0, Math.ceil((untilMs - Date.now()) / MS_PER_SECOND_));
  }

  /**
   * Builds the standard `{seconds, until}` lockout error details payload.
   *
   * @param {number} untilMs Expiry timestamp in milliseconds.
   * @return {{seconds: number, until: string}} Remaining seconds and ISO end.
   */
  function details(untilMs) {
    var seconds = secondsLeft(untilMs);
    var endMs = untilMs || Date.now();
    return { seconds: seconds, until: new Date(endMs).toISOString() };
  }

  return { read, record, clear, secondsLeft, details };
})();
