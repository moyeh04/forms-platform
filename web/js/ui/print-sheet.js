/**
 * Shared A4 browser print sheet controller (`App.printSheet`) for admin
 * Responses and the instructor viewer: manages saved print preferences, lazy
 * Print Studio & Excel chunk loading, auto-landscape, and `beforeprint`/`afterprint`.
 */
(function (App) {
  "use strict";

  var ui = App.ui;
  var h = ui.h;
  var PT = App.printTables;
  var PREF_PREFIX = "fp_print_";

  var activeProvider = null;
  var prepared = false;
  var loadingChunk = false;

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

  /**
   * Groups bookings by day and renders marks-only by default when marks are
   * shown, adding the schedule overview only when explicitly requested.
   * @param {!Object} doc Print document.
   * @return {{node: !Array<!Element>, wide: boolean}} Sections and orientation hint.
   */
  function bookingTables(doc) {
    var allCols = (doc.columns || []).map((c) => [c.id, c.label]);
    var allowedIds = allCols.map((c) => c[0]);
    var sel =
      Array.isArray(doc.selectedColumns) && doc.selectedColumns.length ? doc.selectedColumns : null;
    var withMarks =
      !!doc.showMarks &&
      allowedIds.includes("mark") &&
      (!sel || sel.includes("mark") || sel.includes("marks"));
    var overviewCols = PT.pickPairs(
      allCols.filter((c) => c[0] !== "mark"),
      sel,
    );
    var [wide, days] = [false, []];
    doc.items.forEach((r) => {
      var day = days.find((x) => x.id === r.dayId);
      if (!day) days.push((day = { id: r.dayId, label: r.dayLabel, date: r.date, rows: [] }));
      day.rows.push(r);
    });
    var sections = days.map((day) => {
      var mt =
        withMarks && App.printSheet.marksTable
          ? App.printSheet.marksTable(day.rows, allowedIds, sel)
          : { node: null, wide: false };
      var showOverview = !mt.node || doc.includeOverview === true;
      wide = wide || mt.wide || (showOverview && overviewCols.length >= PT.WIDE_COLS);
      var title = day.label + (day.date ? " (" + day.date + ")" : "");
      var note = h("span", { class: "note" }, day.rows.length + " booked");
      return h(
        "section",
        { class: "keep" },
        h("h2", null, h("span", null, title), note),
        showOverview ? PT.rowTable(overviewCols, day.rows, null) : null,
        mt.node,
      );
    });
    return { node: sections, wide };
  }

  /**
   * Draws the header block of the printed sheet.
   * @param {!Object} doc Print document.
   * @return {!Element} Header element.
   */
  function heading(doc) {
    var printed = new Date().toLocaleString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
    var word = { team: "team", reservation: "booking" }[doc.kind] || "registration";
    var count = doc.items.length + " " + word + (doc.items.length === 1 ? "" : "s");
    var facts = FormMetadata.display(doc.form)
      .map((x) => x.value)
      .concat([doc.viewText || "", count])
      .filter(Boolean);
    var q = (doc.query || "").trim();
    return h(
      "header",
      null,
      h("h1", null, doc.form.title),
      h("p", { class: "facts" }, facts.join(" · ")),
      h("p", { class: "note" }, "Printed " + printed + (q ? ' · only rows with "' + q + '"' : "")),
    );
  }

  /** Removes the temporary print sheet and clears prepared state. */
  function reset() {
    prepared = false;
    document.querySelector(".print-sheet")?.remove();
  }

  /** Builds the print sheet once per print cycle. */
  function prepare() {
    if (prepared && document.querySelector(".print-sheet")) return;
    reset();
    var doc = activeProvider ? activeProvider() : null;
    if (!doc) return;
    var cols = PT.pickPairs(
      (doc.columns || []).map((c) => [c.id, c.label]),
      doc.selectedColumns || null,
    );
    var built = !doc.items.length
      ? { node: h("p", null, "Nothing to print."), wide: false }
      : doc.kind === "team"
        ? PT.teamTable(doc)
        : doc.kind === "reservation"
          ? bookingTables(doc)
          : {
              node: PT.rowTable(cols, doc.items, doc.steps || null),
              wide: cols.length >= PT.WIDE_COLS,
            };
    var cls = "print-sheet" + (built.wide ? " is-landscape" : "");
    document.body.appendChild(h("div", { class: cls }, heading(doc), built.node));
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
   * @return {!Promise|undefined} Chunk load promise when lazy-loading.
   */
  function withPrintChunk(fn) {
    if ((App.printDialog && App.exportXlsx && App.printSheet.marksTable) || !App.loadChunk) {
      fn();
      return undefined;
    }
    if (loadingChunk) return undefined;
    loadingChunk = true;
    return App.loadChunk("marks")
      .then(() => fn())
      .catch(() => ui.toast("Could not open print options. Try again.", "err"))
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

  /**
   * Registers the print document provider for the active page.
   * @param {?function(): ?Object} provider Returns a print document or null.
   */
  function register(provider) {
    activeProvider = provider;
    reset();
  }

  window.addEventListener("beforeprint", prepare);
  window.addEventListener("afterprint", reset);
  App.printSheet = {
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
    cell: PT.cell,
    head: PT.head,
    nameCell: PT.nameCell,
    WIDE_COLS: PT.WIDE_COLS,
  };
})(window.App);
