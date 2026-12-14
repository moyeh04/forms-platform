/**
 * Shared A4 browser print sheet controller (`App.printSheet`) for admin
 * Responses and the instructor viewer: manages saved print preferences, lazy
 * Print Studio & Excel chunk loading, and `beforeprint`/`afterprint`.
 */
(function (App) {
  "use strict";

  var ui = App.ui;
  var PREF_PREFIX = "fp_print_";
  /** Fallback idle delay before prefetching the print chunk when requestIdleCallback is absent. */
  var IDLE_DELAY_MS = 1200;
  var activeProvider = null;
  var prepared = false;
  var loadingChunk = false;
  var prefetched = false;

  /**
   * Reads saved print preferences for a form and role from safe storage.
   * @param {string} role `'admin'` or `'viewer'`.
   * @param {string} slug Form slug.
   * @return {?Object} Saved preferences object, or null when unset or invalid.
   */
  function readPrefs(role, slug) {
    if (!role || !slug) return null;
    var raw = App.storage.get(PREF_PREFIX + role + "_" + slug);
    if (!raw) return null;
    try {
      var parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  /**
   * Saves or clears print preferences for a form and role in safe storage.
   * @param {string} role `'admin'` or `'viewer'`.
   * @param {string} slug Form slug.
   * @param {?Object} prefs Preferences object, or null to reset defaults.
   */
  function savePrefs(role, slug, prefs) {
    if (!role || !slug) return;
    var key = PREF_PREFIX + role + "_" + slug;
    if (!prefs) App.storage.remove(key);
    else App.storage.set(key, JSON.stringify(prefs));
  }

  /**
   * Applies saved preferences onto a print document, strictly filtering
   * `selectedColumns` against `doc.columns` so hidden columns never leak.
   * @param {!Object} doc Print document.
   * @param {string} role `'admin'` or `'viewer'`.
   * @return {!Object} Document with sanitized preferences applied.
   */
  function applyPrefs(doc, role) {
    var prefs = doc?.form?.slug ? readPrefs(role, doc.form.slug) : null;
    if (!prefs) return doc;
    var allowed = (doc.columns || []).map((c) => c.id);
    if (Array.isArray(prefs.columns)) {
      var kept = prefs.columns.filter((id) => allowed.includes(id));
      if (kept.length) doc.selectedColumns = kept;
    }
    if (typeof prefs.showMarks === "boolean" && allowed.includes("mark")) {
      doc.showMarks = prefs.showMarks;
    }
    if (typeof prefs.includeOverview === "boolean") {
      doc.includeOverview = prefs.includeOverview;
    }
    return doc;
  }

  /** Removes the temporary print sheet and clears prepared state. */
  function reset() {
    prepared = false;
    document.querySelector(".print-sheet")?.remove();
  }

  /** Builds the print sheet once per print cycle. */
  function prepare() {
    var PT = App.printTables;
    if (!PT || (prepared && document.querySelector(".print-sheet"))) return;
    reset();
    var doc = activeProvider ? activeProvider() : null;
    if (!doc) return;
    document.body.appendChild(PT.buildSheet(doc));
    prepared = true;
  }

  /** Builds a fresh print sheet and triggers browser printing. */
  function print() {
    prepared = false;
    prepare();
    window.print();
  }

  /**
   * Lazily loads the shared `marks` chunk (Print Studio, Marks print, Excel)
   * and invokes `fn` once ready.
   * @param {function()} fn Callback executed after chunk load.
   * @param {string=} errMsg Optional error toast message on chunk load failure.
   * @return {!Promise|undefined} Chunk load promise when lazy-loading.
   */
  function withPrintChunk(fn, errMsg) {
    if (
      (App.printTables && App.printDialog && App.exportXlsx && App.printSheet.marksTable) ||
      !App.loadChunk
    ) {
      fn();
      return undefined;
    }
    if (loadingChunk) return undefined;
    loadingChunk = true;
    return App.loadChunk("marks")
      .then(() => fn())
      .catch(() => ui.toast(errMsg || "Could not open print options. Try again.", "err"))
      .finally(() => {
        loadingChunk = false;
      });
  }

  /**
   * Opens the shared Print & Export Studio dialog via the lazy chunk.
   * @param {!Object} opts Dialog options forwarded to `App.printDialog.open`.
   * @return {!Promise|undefined} Chunk load promise when lazy-loading.
   */
  function openDialog(opts) {
    return withPrintChunk(() => App.printDialog?.open(opts));
  }

  /**
   * Exports the current document as a formatted `.xlsx` workbook via the lazy chunk.
   * @param {function(): ?Object} getDoc Returns the active print document.
   * @return {!Promise|undefined} Chunk load promise when lazy-loading.
   */
  function exportExcel(getDoc) {
    return withPrintChunk(() => App.exportXlsx?.download(getDoc()));
  }

  /** Prefetches the lazy print/marks chunk during browser idle time. */
  function prefetchMarksChunk() {
    App.loadChunk?.("marks")?.catch?.(() => {});
  }

  /**
   * Registers the print document provider for the active page.
   * @param {?function(): ?Object} provider Returns a print document or null.
   */
  function register(provider) {
    activeProvider = provider;
    reset();
    if (provider && !App.printTables && App.loadChunk && !prefetched) {
      prefetched = true;
      if (typeof window.requestIdleCallback === "function") {
        window.requestIdleCallback(prefetchMarksChunk);
      } else if (typeof window.setTimeout === "function") {
        window.setTimeout(prefetchMarksChunk, IDLE_DELAY_MS);
      }
    }
  }

  window.addEventListener("beforeprint", prepare);
  window.addEventListener("afterprint", reset);
  App.printSheet = Object.assign(
    {
      register,
      prepare,
      print,
      reset,
      openDialog,
      withPrintChunk,
      exportExcel,
      readPrefs,
      savePrefs,
      applyPrefs,
    },
    App.printTables
      ? {
          cell: App.printTables.cell,
          head: App.printTables.head,
          nameCell: App.printTables.nameCell,
          WIDE_COLS: App.printTables.WIDE_COLS,
        }
      : {},
  );
})(window.App);
