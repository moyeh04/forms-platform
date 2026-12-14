/**
 * WhatsApp registrations: one table, by group and section, with tappable `tel:`
 * phone numbers, safe external links, and a column for each review step.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var R = A.responses;
  var ui = App.ui;
  var h = ui.h;

  /** The columns before the review steps. */
  var FIRST_COLUMNS = ["No.", "Name", "Code", "Phone", "Group", "Section", "Timetable"];

  /**
   * Draws a registration as a row of the table.
   * @param {!Object} form The form.
   * @param {!Object} s The submission.
   * @param {number} i Where it is in the table, from 0.
   * @param {(!Object|function())} page Responses page state or reload callback.
   * @return {!Element} The row.
   */
  function registrationRow(form, s, i, page) {
    var L = R.labelled;
    var steps = form.review?.steps || [];
    return h(
      "tr",
      { dataset: { ref: s.ref } },
      h("td", { class: "num" }, String(i + 1)),
      h("td", { class: "nm" }, ui.bdi(s.name)),
      L("Code", h("td", { class: "mono" }, s.code)),
      L("Phone", h("td", { class: "mono tel" }, App.cells.phone(s.phone))),
      L("Group", h("td", null, s.data.group || "")),
      L("Section", h("td", null, s.data.section || "")),
      L("Timetable", h("td", null, ui.extLink(s.link, "Open") || "")),
      steps.map((st) =>
        L(st.label.en, h("td", null, R.reviewSelect(form, s, st, page?.onReviewChange))),
      ),
      L("Status", h("td", null, R.statusSelect(form, s, page?.onStatusChange))),
      h("td", null, R.detailsButton(form, s, page)),
    );
  }

  /**
   * Draws the WhatsApp registrations table.
   * @param {!Object} form The form.
   * @param {!Array<!Object>} rows The submissions.
   * @param {(!Object|function())} page Responses page state or reload callback.
   * @return {!Element} The table.
   */
  R.registrations = function (form, rows, page) {
    var steps = form.review?.steps || [];
    var columns = FIRST_COLUMNS.concat(steps.map((s) => s.label.en)).concat(["Status", ""]);
    return h(
      "div",
      { class: "scroll-x" },
      h(
        "table",
        { class: "data-table cards" },
        App.cells.tableHead(columns),
        h(
          "tbody",
          null,
          R.byGroup(rows).map((s, i) => registrationRow(form, s, i, page)),
        ),
      ),
    );
  };
})(window.App);
