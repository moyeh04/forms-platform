/**
 * The bookings of a booking form on the instructor page: delegates day blocks
 * and booking cells to `App.dayBlocks`, `App.cells`, and `App.marks`.
 */
(function (App) {
  "use strict";

  var V = App.viewer;
  var S = V.state;
  var ui = App.ui;

  /**
   * Draws one booking cell (Mark dialog button or semantic `App.cells.cell`).
   * @param {!Object} d The data of the form.
   * @param {!Object} c Column descriptor `{id, label}`.
   * @param {!Object} r Booking row.
   * @return {!Element} Table cell element.
   */
  function renderCell(d, c, r) {
    if (c.id !== "mark") return App.cells.cell(c.id, r);
    return App.marks.bookingCell({
      subject: r.title || r.name || "Booking",
      dayLabel: r.dayLabel,
      timeLabel: r.time ? Rules.formatSlotLabel(r, r.time) : "",
      view: r.mark,
      canEdit: !!d.canReview,
      onSync: function (view) {
        r.mark = view;
        V.reindex(r);
        V.resetPrint?.();
      },
      save: (change) =>
        V.call(
          "viewer.marks.save",
          Object.assign({ slug: S.slug, submissionId: r.id }, change),
        ).then((out) => out.marks),
    });
  }

  /**
   * Draws the bookings matching the search inside a `.marks-host` container.
   * @param {!Object} d The data of the form.
   * @return {!Element} The bookings or empty state.
   */
  V.bookings = function (d) {
    var filtered = !!String(S.q || "").trim();
    var rows = d.rows.filter(V.matches);
    V.setCount(rows.length, d.rows.length, filtered);
    var emptyNode = filtered
      ? ui.empty("Nothing matches your filters.", {
          actionLabel: "Clear filters",
          onAction: V.clearFilters,
        })
      : ui.empty(S.mode === "today" ? "No bookings for today." : "No bookings to show.");
    return App.dayBlocks.render({
      groups: App.dayBlocks.groupByDay(rows),
      columns: d.columns,
      renderCell: (c, r) => renderCell(d, c, r),
      marksOn: d.columns.some((c) => c.id === "mark"),
      empty: emptyNode,
    });
  };
})(window.App);
