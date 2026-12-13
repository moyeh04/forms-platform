/**
 * Time-based trigger port and running-lease coordination for deferred sheet
 * view repaints.
 */

var Triggers = (function () {
  /** How long after a change the deferred view run starts, in milliseconds. */
  var VIEW_DELAY_MS_ = 60000;

  /** How long the note that a run is booked lasts, in seconds. */
  var BOOKED_NOTE_S_ = 300;

  /** How long the running-lease guard lasts, in seconds (Apps Script 6m cap). */
  var RUNNING_LEASE_S_ = 360;

  /** The Apps Script entry-point function invoked by the deferred trigger. */
  var RUN_HANDLER_ = "processDirtyViews";

  /**
   * Says whether a project trigger is already booked for `handler`.
   *
   * @param {string} handler The Apps Script function name.
   * @return {boolean} True when a trigger targets `handler`.
   */
  function isBooked_(handler) {
    return ScriptApp.getProjectTriggers().some(function (t) {
      return t.getHandlerFunction() === handler;
    });
  }

  /**
   * Deletes all project triggers targeting `handler`.
   *
   * @param {string} handler The Apps Script function name.
   */
  function deleteTriggers_(handler) {
    ScriptApp.getProjectTriggers().forEach(function (t) {
      if (t.getHandlerFunction() === handler) ScriptApp.deleteTrigger(t);
    });
  }

  /**
   * Books one deferred view repaint trigger, using a cache note to avoid
   * inspecting project triggers on every write.
   */
  function bookRun() {
    var cache = CacheService.getScriptCache();
    if (cache.get(Constants.CACHE.VIEWS_BOOKED)) return;
    Lock.withLock(function () {
      if (isBooked_(RUN_HANDLER_)) return;
      ScriptApp.newTrigger(RUN_HANDLER_).timeBased().after(VIEW_DELAY_MS_).create();
    });
    cache.put(Constants.CACHE.VIEWS_BOOKED, "1", BOOKED_NOTE_S_);
  }

  /** Removes the deferred view repaint trigger and its booked cache note. */
  function unbookRun() {
    deleteTriggers_(RUN_HANDLER_);
    CacheService.getScriptCache().remove(Constants.CACHE.VIEWS_BOOKED);
  }

  /**
   * Deletes any existing view trigger and books a fresh follow-up run
   * unconditionally. Call inside `Lock.withLock`.
   */
  function rebookRun() {
    deleteTriggers_(RUN_HANDLER_);
    ScriptApp.newTrigger(RUN_HANDLER_).timeBased().after(VIEW_DELAY_MS_).create();
    CacheService.getScriptCache().put(Constants.CACHE.VIEWS_BOOKED, "1", BOOKED_NOTE_S_);
  }

  /**
   * Acquires the running lease and unbooks the spent trigger atomically. When
   * another execution already holds the lease, rebooks a follow-up trigger.
   *
   * @param {string} lease Unique token identifying this execution.
   * @return {boolean} True when this execution acquired the lease.
   */
  function acquireLease(lease) {
    return Lock.withLock(function () {
      var cache = CacheService.getScriptCache();
      if (cache.get(Constants.CACHE.VIEWS_RUNNING)) {
        rebookRun();
        return false;
      }
      cache.put(Constants.CACHE.VIEWS_RUNNING, lease, RUNNING_LEASE_S_);
      unbookRun();
      return true;
    });
  }

  /**
   * Releases the running lease only if this execution still owns it.
   *
   * @param {string} lease Unique token identifying this execution.
   */
  function releaseLease(lease) {
    Lock.withLock(function () {
      var cache = CacheService.getScriptCache();
      if (cache.get(Constants.CACHE.VIEWS_RUNNING) === lease) {
        cache.remove(Constants.CACHE.VIEWS_RUNNING);
      }
    });
  }

  /**
   * Marks a form's sheet views dirty and ensures a deferred repaint is booked.
   *
   * @param {string} formId The form id.
   */
  function scheduleDirtyView(formId) {
    Properties.setProp(Constants.PROPS.DIRTY_PREFIX + formId, Time.nowIso());
    bookRun();
  }

  return {
    scheduleDirtyView,
    bookRun,
    unbookRun,
    rebookRun,
    acquireLease,
    releaseLease,
  };
})();
