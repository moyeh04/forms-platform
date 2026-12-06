/**
 * When the sheet views are rebuilt. A change only marks the form's views as
 * out of date and books one run a minute later. The run repaints every
 * marked form and removes itself, so students never wait for formatting and
 * nothing runs while nothing changes.
 */

var SheetViewsScheduler = (function () {
  /** How long after a change the run starts. */
  var VIEW_DELAY_MS_ = 60000;

  /**
   * How long a run starts new forms, well inside Google's six minutes; then
   * it books another.
   */
  var VIEW_RUN_BUDGET_MS_ = 240000;

  /** How long the note that a run is booked lasts, in seconds. */
  var BOOKED_NOTE_S_ = 300;

  /** How long the running-lease guard lasts, in seconds (Apps Script 6m cap). */
  var RUNNING_LEASE_S_ = 360;

  /** Per-execution counter making each run's lease token unique. */
  var LEASE_SEQ_ = 0;

  /** The function the booked run calls. */
  var RUN_HANDLER_ = "processDirtyViews";

  /**
   * Paints the views now, and gives the form's data tabs their look when
   * they lack it. It reads the responses and changes only its own tabs and
   * how cells look, so it takes no lock.
   *
   * @param {!Object} form The form.
   * @return {boolean} True when the form's type has views.
   */
  function rebuildViews(form) {
    var ss = RequestMemo.openById(form.sheetId);
    SheetViewsLayout.styleFormTabs(ss);
    var build = SheetViewsBuilder.VIEW_BUILDERS[form.type];
    if (!build) return false;
    build(form, ss);
    return true;
  }

  /**
   * Marks a form's views as out of date, with the time, and makes sure a
   * run is booked.
   *
   * @param {!Object} form The form.
   */
  function refreshViews(form) {
    Properties.setProp(Constants.PROPS.DIRTY_PREFIX + form.id, Time.nowIso());
    bookViewRun_();
  }

  /**
   * Says whether a run is booked.
   *
   * @return {boolean} True when a trigger calls the run.
   */
  function viewRunBooked_() {
    return ScriptApp.getProjectTriggers().some(function (t) {
      return t.getHandlerFunction() === RUN_HANDLER_;
    });
  }

  /**
   * Books one run of processDirtyViews. The cache note saves looking at the
   * triggers on every change.
   */
  function bookViewRun_() {
    var cache = CacheService.getScriptCache();
    if (cache.get(Constants.CACHE.VIEWS_BOOKED)) return;
    Lock.withLock(function () {
      if (viewRunBooked_()) return;
      ScriptApp.newTrigger(RUN_HANDLER_).timeBased().after(VIEW_DELAY_MS_).create();
    });
    cache.put(Constants.CACHE.VIEWS_BOOKED, "1", BOOKED_NOTE_S_);
  }

  /** Removes the trigger of the run and the note that it is booked. */
  function unbookRun_() {
    ScriptApp.getProjectTriggers().forEach(function (t) {
      if (t.getHandlerFunction() === RUN_HANDLER_) ScriptApp.deleteTrigger(t);
    });
    CacheService.getScriptCache().remove(Constants.CACHE.VIEWS_BOOKED);
  }

  /**
   * Reads every form by its id.
   *
   * @return {!Object<string, !Object>} The forms.
   */
  function formsById_() {
    var forms = {};
    FormsRepository.readForms().forEach(function (f) {
      forms[f.id] = f;
    });
    return forms;
  }

  /**
   * Repaints a form's views, logging a failure.
   *
   * @param {!Object} form The form.
   * @return {boolean} True when it was repainted.
   */
  function tryRebuild_(form) {
    try {
      rebuildViews(form);
      return true;
    } catch (e) {
      Logger.log("Views of " + form.slug + " not rebuilt: " + e.message);
      return false;
    }
  }

  /**
   * Deletes existing triggers and books a fresh follow-up run unconditionally.
   * Call inside `Lock.withLock`.
   *
   * @param {!CacheService.Cache} cache The script cache.
   */
  function rebookRun_(cache) {
    ScriptApp.getProjectTriggers().forEach(function (t) {
      if (t.getHandlerFunction() === RUN_HANDLER_) ScriptApp.deleteTrigger(t);
    });
    ScriptApp.newTrigger(RUN_HANDLER_).timeBased().after(VIEW_DELAY_MS_).create();
    cache.put(Constants.CACHE.VIEWS_BOOKED, "1", BOOKED_NOTE_S_);
  }

  /**
   * Acquires the running lease and unbooks the spent trigger atomically so
   * overlapping triggers never race or lose wakeups. When another run already
   * holds the lease, books a fresh follow-up trigger unconditionally.
   *
   * @param {string} lease Unique token identifying this execution.
   * @return {boolean} True when this run holds the lease.
   */
  function acquireLease_(lease) {
    return Lock.withLock(function () {
      var cache = CacheService.getScriptCache();
      if (cache.get(Constants.CACHE.VIEWS_RUNNING)) {
        rebookRun_(cache);
        return false;
      }
      cache.put(Constants.CACHE.VIEWS_RUNNING, lease, RUNNING_LEASE_S_);
      unbookRun_();
      return true;
    });
  }

  /**
   * Releases the running lease only if this execution still owns it.
   *
   * @param {string} lease Unique token identifying this execution.
   */
  function releaseLease_(lease) {
    Lock.withLock(function () {
      var cache = CacheService.getScriptCache();
      if (cache.get(Constants.CACHE.VIEWS_RUNNING) === lease) {
        cache.remove(Constants.CACHE.VIEWS_RUNNING);
      }
    });
  }

  /**
   * Marks every form's views as out of date in one batched property write.
   */
  function markAllDirty() {
    var now = Time.nowIso();
    var batch = {};
    var any = false;
    FormsRepository.readForms().forEach(function (f) {
      batch[Constants.PROPS.DIRTY_PREFIX + f.id] = now;
      any = true;
    });
    if (!any) return;
    PropertiesService.getScriptProperties().setProperties(batch, false);
    RequestMemo.clearProps();
  }

  /**
   * Handles one mark of the run: drops the mark of a form that is gone,
   * and repaints a marked form, dropping its mark unless a change came
   * meanwhile.
   *
   * @param {!Object} run The run: `store`, the `marks` it read, the
   *     `forms` by id, when it `started` and how many were `rebuilt`.
   * @param {string} k The key of the mark.
   * @return {boolean} True when another run is needed.
   */
  function handleMark_(run, k) {
    var prefix = Constants.PROPS.DIRTY_PREFIX;
    if (k.indexOf(prefix) !== 0) return false;
    var form = run.forms[k.slice(prefix.length)];
    if (!form) {
      Properties.deleteProp(k);
      return false;
    }
    if (Date.now() - run.started > VIEW_RUN_BUDGET_MS_) return true;
    if (!tryRebuild_(form)) return false;
    run.rebuilt++;
    if (run.store.getProperty(k) !== run.marks[k]) return true;
    Properties.deleteProp(k);
    return false;
  }

  /**
   * The booked run: acquires the running lease, removes its trigger,
   * repaints every marked form within the time budget, and books another run
   * only when a change arrived mid-run, time ran out, or another run already
   * holds the lease. A form whose repaint fails keeps its mark.
   *
   * @return {{rebuilt: number, more: boolean}} Rebuilt count and whether
   *     another run was booked.
   */
  function processDirtyViews() {
    var lease = Date.now() + ":" + ++LEASE_SEQ_;
    if (!acquireLease_(lease)) {
      return { rebuilt: 0, more: true };
    }
    try {
      var store = PropertiesService.getScriptProperties();
      var run = {
        store: store,
        marks: Properties.getAllProps(),
        forms: formsById_(),
        started: Date.now(),
        rebuilt: 0,
      };
      var again = false;
      Object.keys(run.marks).forEach(function (k) {
        again = handleMark_(run, k) || again;
      });
      if (again) bookViewRun_();
      return { rebuilt: run.rebuilt, more: again };
    } finally {
      releaseLease_(lease);
    }
  }

  return { refreshViews, rebuildViews, markAllDirty, processDirtyViews };
})();
