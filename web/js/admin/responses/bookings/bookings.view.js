/**
 * Reservations: each day is rendered through `App.dayBlocks`, `App.cells`, and
 * `App.marks` with Admin status, Details, Move slot, and Cancel controls.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var R = A.responses;
  var Rules = window.Rules;
  var ui = App.ui;
  var h = ui.h;

  /**
   * Builds the column descriptors for a booking form's day tables.
   * @param {boolean} showMembers True when the form collects teammates.
   * @param {boolean} showMarks True when marks are enabled on the form.
   * @return {!Array<{id: string, label: string}>} Column specs.
   */
  function columnsOf(showMembers, showMarks) {
    var cols = [
      { id: "time", label: "Time" },
      { id: "name", label: "Team leader" },
      { id: "code", label: "Code" },
      { id: "phone", label: "Phone" },
      { id: "title", label: "Project" },
    ];
    if (showMembers) cols.push({ id: "members", label: "Teammates" });
    if (showMarks) cols.push({ id: "mark", label: "Mark" });
    cols.push({ id: "status", label: "Status" }, { id: "actions", label: "" });
    return cols;
  }

  /**
   * Draws one Admin booking cell using shared cell primitives and Admin controls.
   * @param {{form: !Object, page: (!Object|function())}} ctx Form and page context.
   * @param {!Object} c Column descriptor `{id, label}`.
   * @param {!Object} s Booking submission.
   * @param {!Object} g Day group descriptor `{id, label, date, overnightTimes}`.
   * @return {!Element} Table cell element.
   */
  function renderCell(ctx, c, s, g) {
    var form = ctx.form;
    var page = ctx.page;
    var time = s.data?.slot?.time || "";
    var timeLabel = time ? Rules.formatSlotLabel(g, time) : "";
    if (c.id === "time") return h("td", { class: "col-time mono" }, timeLabel);
    if (c.id === "name") return h("td", { class: "col-name nm" }, ui.bdi(s.name));
    if (c.id === "code") return h("td", { class: "col-code mono" }, s.code || "");
    if (c.id === "phone") return h("td", { class: "col-phone mono tel" }, App.cells.phone(s.phone));
    if (c.id === "title") return App.cells.project(s.title, s.link, "Open link");
    if (c.id === "members") {
      var mates = s.data.members?.length
        ? s.data.members
        : (s.teamMembers || []).filter((m) => !m.leader);
      return h("td", { class: "col-members" }, App.cells.teammates(mates));
    }
    if (c.id === "mark") {
      return App.marks.bookingCell({
        subject: s.title || s.name || s.ref,
        dayLabel: g.label,
        timeLabel,
        view: s.marks,
        canEdit: true,
        onSync: function (view) {
          s.marks = view;
          page?.syncSnap?.();
          App.printSheet?.reset?.();
        },
        save: (change) =>
          A.call(
            "admin.marks.save",
            Object.assign({ slug: form.slug, submissionId: s.id }, change),
          ).then((out) => out.marks),
      });
    }
    if (c.id === "status") {
      return h("td", { class: "col-status" }, R.statusSelect(form, s, page?.onStatusChange));
    }
    return h(
      "td",
      { class: "col-actions" },
      h(
        "div",
        { class: "row-actions" },
        R.detailsButton(form, s, page),
        R.moveButton(form, s, page),
        R.cancelButton(form, s, page),
      ),
    );
  }

  /**
   * Draws the bookings grouped by day inside a `.marks-host` container.
   * @param {!Object} form The form.
   * @param {!Array<!Object>} rows The submissions.
   * @param {(!Object|function())} page Responses page state or reload callback.
   * @return {!Element} Rendered day blocks.
   */
  R.bookings = function (form, rows, page) {
    var members = Rules.fieldByRole(form, "members");
    var showMembers = !!members && members.enabled !== false;
    var showMarks = Rules.marksOn(form);
    return App.dayBlocks.render({
      groups: R.dayGroups(form, rows),
      columns: columnsOf(showMembers, showMarks),
      renderCell: (c, s, g) => renderCell({ form, page }, c, s, g),
      marksOn: showMarks,
    });
  };
})(window.App);
