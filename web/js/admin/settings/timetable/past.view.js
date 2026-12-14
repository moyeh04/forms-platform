/**
 * Collapsed read-only Past days archive drawer and historical day rows for
 * `A.tt`, keeping past booked days visible without cluttering upcoming work.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var TT = A.tt;
  var h = App.ui.h;

  /**
   * Draws a read-only historical slot chip inside an expanded past day.
   * @param {!Object} t Timetable state.
   * @param {!Object} d Historical past day object.
   * @param {string} tm Slot string.
   * @return {!Element} Read-only chip span.
   */
  function pastSlotChip(t, d, tm) {
    var n = TT.booked(t, d, tm);
    return h(
      "span",
      { class: "tt-slot is-ended" },
      h("span", { class: "tt-slot-txt" }, TT.displaySlot(t, tm)),
      n ? h("span", { class: "tt-slot-n" }, String(n)) : null,
    );
  }

  /**
   * Draws a read-only row inside the collapsed Past days archive.
   * @param {!Object} t Timetable state.
   * @param {!Object} d Historical past day object.
   * @param {number} i Index in `t.days`.
   * @return {!Element} Past day row.
   */
  function pastDayRow(t, d, i) {
    var live = TT.isLiveOvernightPast(t, d);
    var count = TT.bookedOn(t, d);
    var meta =
      A.plural(d.times.length, "slot", "slots") +
      (count ? " · " + count + " booked" : " · No bookings");
    var toggle = d.times.length
      ? TT.linkBtn("past-show-" + i, d._showPast ? "Hide times" : "Show times", () => {
          d._showPast = !d._showPast;
          var key = d.date || d.label;
          var row = t.listBox.querySelector('.tt-past-row[data-day="' + key + '"]');
          if (row) row.replaceWith(pastDayRow(t, d, i));
          else t.paintResult();
        })
      : null;
    return h(
      "div",
      { class: "tt-past-row", dataset: { day: d.date || d.label } },
      h(
        "div",
        { class: "tt-past-head" },
        h("strong", null, d.label),
        h("span", { class: "badge badge--gold" }, live ? "Overnight (read only)" : "Past"),
        h("span", { class: "muted-note" }, meta),
        toggle,
      ),
      d._showPast
        ? h(
            "div",
            { class: "tt-slots tt-past-slots" },
            d.times.map((tm) => pastSlotChip(t, d, tm)),
          )
        : null,
    );
  }

  /**
   * Renders the collapsed `Past days` archive drawer when historical days exist.
   * @param {!Object} t Timetable state.
   * @param {!Array<!Object>} past Past days.
   * @return {?Element} Archive element, or null when none exist.
   */
  TT.pastDrawer = function (t, past) {
    if (!past.length) return null;
    var emptyCount = past.filter(
      (d) => !TT.isLiveOvernightPast(t, d) && TT.bookedOn(t, d) === 0,
    ).length;
    var bookedCount = past.length - emptyCount;
    var detail = [
      bookedCount ? bookedCount + " with bookings" : "",
      emptyCount ? emptyCount + " empty" : "",
    ]
      .filter(Boolean)
      .join(", ");
    var clearBtn = emptyCount
      ? h(
          "div",
          { class: "tt-past-tools" },
          h(
            "button",
            {
              type: "button",
              class: "btn btn-quiet sm",
              name: "clear-empty-past",
              onclick: () => (TT.removeEmptyPastDays(t), t.paint()),
            },
            "Remove " + A.plural(emptyCount, "empty past day", "empty past days"),
          ),
        )
      : null;
    var el = h(
      "details",
      { class: "tt-past-drawer", open: !!t.pastOpen },
      h(
        "summary",
        { class: "tt-past-sum", onclick: () => (t.pastOpen = !el.open) },
        h("strong", null, "Past days · " + past.length),
        h("span", { class: "muted-note" }, "(" + detail + ")"),
      ),
      h(
        "div",
        { class: "tt-past-body" },
        clearBtn,
        past.map((d) => pastDayRow(t, d, t.days.indexOf(d))),
      ),
    );
    return el;
  };
})(window.App);
