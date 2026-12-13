/**
 * Instructor viewer print adapter. Registers the open form's filtered data
 * with the shared `App.printSheet` A4 print engine and opens the Unified Print
 * & Export Studio while strictly enforcing hidden columns.
 */
(function (App) {
  "use strict";

  var V = App.viewer;
  var S = V.state;

  /**
   * Describes which booking view is currently active.
   * @param {!Object} d Open form data.
   * @return {string} View label, or '' for non-reservation forms.
   */
  function viewText(d) {
    if (d.kind !== "reservation") return "";
    if (S.mode === "today") return "Today";
    var day = (d.days || []).find((x) => x.id === S.dayId);
    return S.mode === "day" && day ? day.label : "All days";
  }

  /**
   * Builds the print document for the currently open viewer form, bounded to
   * server-allowed columns and sanitized saved viewer preferences.
   * @return {?Object} Print document, or null when nothing printable is open.
   */
  function buildDoc() {
    var d = S.data;
    if (!d || S.error || S.askKey) return null;
    var items = (d.kind === "team" ? d.groups : d.rows).filter(V.matches);
    var cols = (d.columns || []).slice();
    if (d.kind === "team" && !cols.some((c) => c.id === "team")) {
      cols.unshift({ id: "team", label: "Team" });
    }
    var hasMarkCol = cols.some((c) => c.id === "mark");
    var doc = {
      form: d.form,
      kind: d.kind,
      columns: cols,
      items: items,
      viewText: viewText(d),
      query: S.q.trim(),
      milestones: d.milestones || null,
      steps: d.steps || null,
      showMarks: d.kind === "reservation" && hasMarkCol && App.marks.shown(),
      includeOverview: false,
    };
    return App.printSheet.applyPrefs(doc, "viewer");
  }

  App.printSheet.register(buildDoc);

  /** Builds the print sheet for the active viewer form once per print cycle. */
  V.preparePrint = App.printSheet.prepare;

  /** Prints the sheet of the open viewer form after ensuring marks print is ready. */
  V.print = function () {
    App.printSheet.withPrintChunk(App.printSheet.print);
  };

  /** Opens the Unified Print & Export Studio dialog for the viewer. */
  V.openPrintStudio = function () {
    App.printSheet.openDialog({ role: "viewer", getDoc: buildDoc });
  };

  /** Resets the prepared print sheet when view or filter state changes. */
  V.resetPrint = App.printSheet.reset;
})(window.App);
