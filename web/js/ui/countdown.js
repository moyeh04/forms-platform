/**
 * Shared 1-second drift-free lockout countdown engine used across the student
 * form, admin dashboard, and instructor viewer. Uses `Rules.clockText` from
 * `domain/rules/slot-time.js`.
 */
(function (App) {
  "use strict";

  /** Milliseconds in one second. */
  var MS_PER_SECOND = 1000;

  /** Clock pattern (`HH:MM:SS`) embedded inside backend lockout messages. */
  var CLOCK_RE = /\d\d:\d\d:\d\d/;

  /**
   * Computes a lockout deadline in epoch milliseconds from an API error.
   *
   * @param {?Error} error Lockout error carrying `details.seconds`.
   * @return {number} Epoch deadline in ms, or 0 when no seconds were supplied.
   */
  function lockEnd(error) {
    var seconds = Number(error?.details?.seconds) || 0;
    return seconds > 0 ? Date.now() + seconds * MS_PER_SECOND : 0;
  }

  /**
   * Returns a formatter that replaces or appends a live `HH:MM:SS` clock in a
   * lockout message template.
   *
   * @param {string} template Base lockout message.
   * @return {function(string): string} Formatter taking `HH:MM:SS`.
   */
  function withClock(template) {
    return function (time) {
      return CLOCK_RE.test(template)
        ? template.replace(CLOCK_RE, time)
        : template + " (" + time + ")";
    };
  }

  /**
   * Keeps a lockout countdown updated once per second from the wall clock.
   * Stops automatically at zero, when detached from the DOM, or when the
   * returned stopper is invoked.
   *
   * @param {?Element} node Element receiving live countdown text.
   * @param {number} endMs Deadline in epoch milliseconds.
   * @param {function(string, number): (string|null|undefined)} format Maps
   *     `(clockText, secondsLeft)` to display text.
   * @param {function(!Element)=} onDone Optional handler called when time hits 0.
   * @return {function()} Cancels any pending tick.
   */
  function countdown(node, endMs, format, onDone) {
    var timer = 0;

    /** Cancels any pending countdown timeout. */
    function stop() {
      if (timer) clearTimeout(timer);
      timer = 0;
    }

    if (!node || !endMs) return stop;

    /**
     * Recomputes remaining seconds, updates `node`, and schedules the next tick.
     *
     * @param {boolean} initial True on the synchronous initial paint before mount.
     */
    function tick(initial) {
      timer = 0;
      var left = Math.max(0, Math.ceil((endMs - Date.now()) / MS_PER_SECOND));
      if (left === 0 && onDone) {
        onDone(node);
        return;
      }
      var text = format(Rules.clockText(left), left);
      if (text !== null && text !== undefined) node.textContent = text;
      if (left > 0 && (initial || node.isConnected)) {
        timer = setTimeout(tick.bind(null, false), MS_PER_SECOND);
      }
    }

    tick(true);
    return stop;
  }

  App.ui.lockEnd = lockEnd;
  App.ui.withClock = withClock;
  App.ui.countdown = countdown;
})(window.App);
