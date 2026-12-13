/**
 * Instructor viewer print adapter. Registers the open form's filtered data
 * with the shared `App.printSheet` A4 print engine so the Print / PDF button
 * and Ctrl+P produce identical sheets while respecting hidden columns.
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
   * Builds the print document for the currently open viewer form.
   * @return {?Object} Print document, or null when nothing printable is open.
   */
  function buildDoc() {
    var d = S.data;
    if (!d || S.error || S.askKey) return null;
    var items = (d.kind === "team" ? d.groups : d.rows).filter(V.matches);
    var hasMarkCol = (d.columns || []).some((c) => c.id === "mark");
    return {
      form: d.form,
      kind: d.kind,
      columns: d.columns || [],
      items: items,
      viewText: viewText(d),
      query: S.q.trim(),
      milestones: d.milestones || null,
      steps: d.steps || null,
      showMarks: d.kind === "reservation" && hasMarkCol && App.marks.shown(),
    };
  }

  App.printSheet.register(buildDoc);

  /** Builds the print sheet for the active viewer form once per print cycle. */
  V.preparePrint = App.printSheet.prepare;

  /** Prints the sheet of the open viewer form. */
  V.print = App.printSheet.print;

  /** Resets the prepared print sheet when view or filter state changes. */
  V.resetPrint = App.printSheet.reset;
})(window.App);
