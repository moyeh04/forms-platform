/**
 * The bookings of a booking form on the instructor page: a block for each
 * day, with its bookings in a table.
 */
(function (App) {
  "use strict";

  var V = App.viewer;
  var S = V.state;
  var h = App.ui.h;

  /**
   * Gathers the rows by day, in the order the days first appear.
   *
   * @param {!Array<!Object>} rows The rows.
   * @return {!Array<!Object>} Each day with its label, date and rows.
   */
  function byDay(rows) {
    var groups = [];
    var byId = Object.create(null);
    rows.forEach(function (r) {
      var key = String(r.dayId || "");
      var g = byId[key];
      if (!g) {
        g = { id: r.dayId, label: r.dayLabel, date: r.date, rows: [] };
        byId[key] = g;
        groups.push(g);
      }
      g.rows.push(r);
    });
    return groups;
  }

  /**
   * Builds the marks dialog subtitle (`Day · Time · N members` or `Solo`).
   *
   * @param {!Object} r The booking row.
   * @return {string} Subtitle text.
   */
  function markSubtitle(r) {
    var timeLabel = r.time ? Rules.formatSlotLabel(r, r.time) : "";
    var count = (r.mark?.members || []).length;
    var teamText = count === 1 ? "Solo" : count > 1 ? count + " members" : "";
    return [r.dayLabel || "", timeLabel, teamText].filter(Boolean).join(" · ");
  }

  /**
   * Draws the Mark cell of a booking, which opens its marks; a link that
   * may review changes them.
   *
   * @param {!Object} d The data of the form.
   * @param {!Object} r The booking; its `mark` changes on save.
   * @return {!Element} The cell.
   */
  function markCell(d, r) {
    var td = App.marks.cell({
      title: "Marks · " + (r.title || r.name || "Booking"),
      subtitle: markSubtitle(r),
      view: r.mark,
      canEdit: !!d.canReview,
      onSync: function (view) {
        r.mark = view;
        V.reindex(r);
        V.resetPrint?.();
      },
      save: function (change) {
        return V.call(
          "viewer.marks.save",
          Object.assign({ slug: S.slug, submissionId: r.id }, change),
        ).then((out) => out.marks);
      },
    });
    td.classList.add("col-mark");
    return td;
  }

  /**
   * Draws the block of a day.
   *
   * @param {!Object} d The data of the form.
   * @param {!Object} g The day.
   * @param {number} i Where it is on the page.
   * @return {!Element} The block.
   */
  function dayBlock(d, g, i) {
    var cols = d.columns;
    return h(
      "section",
      {
        class: "block single " + (i % 2 ? "tint-b" : "tint-a"),
        dataset: { day: g.id },
      },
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
          V.tableHead(cols),
          h(
            "tbody",
            null,
            g.rows.map(function (r) {
              return h(
                "tr",
                null,
                cols.map(function (c) {
                  var td = c.id === "mark" ? markCell(d, r) : V.cell(c.id, r);
                  td.dataset.label = c.label;
                  return td;
                }),
              );
            }),
          ),
        ),
      ),
    );
  }

  /**
   * Draws the bookings that hold the search inside a `.marks-host` container
   * synced with the toolbar's Show marks toggle.
   *
   * @param {!Object} d The data of the form.
   * @return {!Element} The bookings.
   */
  V.bookings = function (d) {
    var rows = d.rows.filter(V.matches);
    if (!rows.length) {
      return h(
        "div",
        { class: "empty" },
        S.mode === "today" ? "No bookings for today." : "No bookings to show.",
      );
    }
    var hasMarks = d.columns.some((c) => c.id === "mark");
    var hostCls = "marks-host" + (hasMarks && !App.marks.shown() ? " marks-hidden" : "");
    return h("div", { class: hostCls }, byDay(rows).map(dayBlock.bind(null, d)));
  };
})(window.App);
