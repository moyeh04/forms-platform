/**
 * Shared day-grouped reservation blocks rendered identically on the Admin
 * dashboard and Instructor viewer inside a `.marks-host` container.
 */
(function (App) {
  "use strict";

  var ui = App.ui;
  var h = ui.h;

  /**
   * Groups booking rows by day. When `days` (timetable schedule) is provided,
   * preserves timetable order, buckets orphaned slots under a fallback heading,
   * and sorts each day's rows by timetable slot order. Otherwise groups rows by
   * `row.dayId` in order of first appearance.
   *
   * @param {!Array<!Object>} rows Booking rows.
   * @param {?Array<!Object>=} days Optional timetable day definitions.
   * @return {!Array<!Object>} Non-empty day groups `{id, label, date, rows}`.
   */
  function groupByDay(rows, days) {
    var byId = Object.create(null);
    var groups = Array.isArray(days)
      ? days.map(function (d) {
          var g = {
            id: d.id,
            label: d.label,
            date: d.date,
            times: d.times || [],
            overnightTimes: d.overnightTimes || [],
            rows: [],
          };
          byId[d.id] = g;
          return g;
        })
      : [];
    rows.forEach(function (r) {
      var id = Array.isArray(days) ? r.data?.slot?.day || "" : String(r.dayId || "");
      var g = byId[id];
      if (!g) {
        g = Array.isArray(days)
          ? {
              id: id,
              label: "Slot no longer on the timetable",
              date: "",
              times: [],
              overnightTimes: [],
              rows: [],
            }
          : { id: r.dayId, label: r.dayLabel, date: r.date, times: [], rows: [] };
        byId[id] = g;
        groups.push(g);
      }
      g.rows.push(r);
    });
    return groups.filter(function (g) {
      if (Array.isArray(days) && g.times.length) {
        g.rows.sort(function (a, b) {
          var ia = g.times.indexOf(a.data?.slot?.time || "");
          var ib = g.times.indexOf(b.data?.slot?.time || "");
          return (ia < 0 ? Infinity : ia) - (ib < 0 ? Infinity : ib);
        });
      }
      return g.rows.length > 0;
    });
  }

  /**
   * Draws one day `<section class="block single">` with its `.booking-table`.
   *
   * @param {!Object} opts Render options (`columns`, `renderCell`).
   * @param {!Object} g Day group.
   * @param {number} i Position index for alternating tint bands.
   * @return {!Element} Section element.
   */
  function dayBlock(opts, g, i) {
    var cols = opts.columns;
    return h(
      "section",
      { class: "block single " + (i % 2 ? "tint-b" : "tint-a"), dataset: { day: g.id } },
      h(
        "div",
        { class: "day-head" },
        h("span", null, g.label + (g.date ? " (" + g.date + ")" : "")),
        h("span", null, g.rows.length + " booked"),
      ),
      h(
        "div",
        { class: "booking-scroll" },
        h(
          "table",
          { class: "mini booking-table" },
          App.cells.tableHead(cols),
          h(
            "tbody",
            null,
            g.rows.map((r) =>
              h(
                "tr",
                null,
                cols.map((c) => {
                  var td = opts.renderCell(c, r, g);
                  if (c.label) td.dataset.label = c.label;
                  return td;
                }),
              ),
            ),
          ),
        ),
      ),
    );
  }

  /**
   * Renders day-grouped booking blocks inside a `.marks-host` wrapper, or an
   * empty-state node when no groups exist.
   *
   * @param {!Object} opts `{groups, columns, renderCell, marksOn, empty}`.
   * @return {!Element} Rendered host element.
   */
  function render(opts) {
    if (!opts.groups.length) return opts.empty || ui.empty("No bookings to show.");
    var cls = App.marks.hostClass(!!opts.marksOn);
    return h("div", { class: cls }, opts.groups.map(dayBlock.bind(null, opts)));
  }

  App.dayBlocks = { groupByDay, render };
})(window.App);
