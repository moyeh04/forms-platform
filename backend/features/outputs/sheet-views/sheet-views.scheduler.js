/**
 * When the sheet views are rebuilt. A change only marks the form's views as
 * out of date and books one run a minute later. The run repaints every
 * marked form and removes itself, so students never wait for formatting and
 * nothing runs while nothing changes.
 */

var SheetViewsScheduler = (function () {
  /**
   * How long a run starts new forms, well inside Google's six minutes; then
   * it books another.
   */
  var VIEW_RUN_BUDGET_MS_ = 240000;

  /** Per-execution counter making each run's lease token unique. */
  var LEASE_SEQ_ = 0;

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
    Triggers.scheduleDirtyView(form.id);
  }

  /**
   * Reads every form by its id.
   *
   * @return {!Object<string, !Object>} The forms.
   */
  function formsById_() {
    var forms = Object.create(null);
    FormsService.listForms().forEach(function (f) {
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

  /** Marks every form's views as out of date in one batched property write. */
  function markAllDirty() {
    var now = Time.nowIso();
    var batch = {};
    var any = false;
    FormsService.listForms().forEach(function (f) {
      batch[Constants.PROPS.DIRTY_PREFIX + f.id] = now;
      any = true;
    });
    if (!any) return;
    Properties.setProps(batch);
  }

  /**
   * Handles one mark of the run: drops the mark of a form that is gone,
   * and repaints a marked form, dropping its mark unless a change came
   * meanwhile.
   *
   * @param {!Object} run The run: the `marks` it read, the `forms` by id,
   *     when it `started` and how many were `rebuilt`.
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
    if (Properties.getPropFresh(k) !== run.marks[k]) return true;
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
    if (!Triggers.acquireLease(lease)) {
      return { rebuilt: 0, more: true };
    }
    try {
      var run = {
        marks: Properties.getAllProps(),
        forms: formsById_(),
        started: Date.now(),
        rebuilt: 0,
      };
      var again = false;
      Object.keys(run.marks).forEach(function (k) {
        again = handleMark_(run, k) || again;
      });
      if (again) Triggers.bookRun();
      return { rebuilt: run.rebuilt, more: again };
    } finally {
      Triggers.releaseLease(lease);
    }
  }

  return { refreshViews, rebuildViews, markAllDirty, processDirtyViews };
})();
