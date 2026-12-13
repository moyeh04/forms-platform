/**
 * Top-level timetable workspace: collapsible Rules Command Strip, contextual
 * local Undo strip, sticky calendar + Repeat week rail, week-grouped upcoming
 * accordion with conditional filter chips, and collapsed Past days archive.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var TT = A.tt;
  var ui = App.ui;
  var h = ui.h;

  /** Minimum upcoming days before filter pills appear. */
  var FILTER_THRESHOLD = 6;

  /**
   * Draws the segmented switch toggling preview between student AM/PM and 24h.
   * @param {!Object} t Timetable state.
   * @return {!Element} Segmented control.
   */
  function displaySwitch(t) {
    /**
     * Builds one toggle button.
     * @param {string} mode `'12h'` or `'24h'`.
     * @param {string} label Button text.
     * @return {!Element} Toggle button.
     */
    function btn(mode, label) {
      return h(
        "button",
        {
          type: "button",
          class: "seg-btn",
          name: "display-" + mode,
          "aria-pressed": t.display === mode ? "true" : "false",
          onclick: () => ((t.display = mode), TT.paintHours(t), paintResult(t)),
        },
        label,
      );
    }
    return h(
      "div",
      { class: "seg-control", role: "group", "aria-label": "Time display preview" },
      btn("12h", "AM / PM"),
      btn("24h", "24-hour"),
    );
  }

  /**
   * Draws the result header (upcoming totals + AM/PM switch) and orphan alert.
   * @param {!Object} t Timetable state.
   */
  TT.paintHeaderAndBanners = function (t) {
    if (!t.headBox) return;
    ui.clear(t.headBox);
    var up = TT.partitionDays(t).upcoming;
    var slots = TT.slotCount(t, up);
    var counts = up.length
      ? h(
          "span",
          { class: "muted-note" },
          A.plural(up.length, "day", "days") +
            " · " +
            A.plural(slots, "slot", "slots") +
            " · " +
            A.plural(slots * TT.capacity(t), "booking", "bookings") +
            " at most",
        )
      : null;
    t.headBox.appendChild(
      h(
        "div",
        { class: "tt-result-head" },
        h("div", { class: "tt-result-title" }, h("h3", null, "What students can book"), counts),
        displaySwitch(t),
      ),
    );
    var lost = TT.orphans(t);
    if (lost) {
      t.headBox.appendChild(
        h(
          "div",
          { class: "banner", role: "alert", name: "orphans" },
          A.plural(lost, "booking is", "bookings are") +
            " on a day or a time that is no longer here. Put it back, or tell " +
            (lost === 1 ? "that team" : "those teams") +
            " to book again.",
        ),
      );
    }
  };

  /**
   * Paints the contextual 1-click Undo strip when a bulk/destructive action ran.
   * @param {!Object} t Timetable state.
   */
  function paintUndo(t) {
    ui.clear(t.undoBox);
    if (!t.undo) return;
    var btn = h(
      "button",
      { type: "button", class: "btn btn-quiet sm", name: "tt-undo", onclick: () => TT.undoLast(t) },
      "Undo",
    );
    t.undoBox.appendChild(
      h("div", { class: "tt-undo-bar", role: "status" }, h("span", null, t.undo.label), btn),
    );
  }

  /**
   * Draws filter chips (`All`, `Booked`, `Custom hours`) when schedule is large.
   * @param {!Object} t Timetable state.
   * @param {!Array<!Object>} upcoming Upcoming days.
   * @return {?Element} Filter strip, or null.
   */
  function filterBar(t, upcoming) {
    if (upcoming.length < FILTER_THRESHOLD) {
      t.filter = "all";
      return null;
    }
    var bookedN = upcoming.filter((d) => TT.bookedOn(t, d) > 0).length;
    var customN = upcoming.filter((d) => d._own || d._kept).length;
    var opts = [
      { id: "all", label: "All (" + upcoming.length + ")" },
      { id: "booked", label: "Booked (" + bookedN + ")" },
      { id: "custom", label: "Custom hours (" + customN + ")" },
    ];
    return h(
      "div",
      { class: "tt-filters", role: "group", "aria-label": "Filter days" },
      opts.map((o) =>
        h(
          "button",
          {
            type: "button",
            class: "toggle-chip sm",
            name: "filter-" + o.id,
            "aria-pressed": t.filter === o.id ? "true" : "false",
            onclick: () => ((t.filter = o.id), paintResult(t)),
          },
          o.label,
        ),
      ),
    );
  }

  /**
   * Renders week-grouped upcoming days into `box`.
   * @param {!Object} t Timetable state.
   * @param {!Element} box Target list container.
   * @param {!Array<!Object>} shown Filtered upcoming days.
   */
  function renderWeekGroups(t, box, shown) {
    var groups = [];
    shown.forEach(function (d) {
      var key = d.date ? TT.weekStartOf(d.date) : "undated";
      var g = groups.find((x) => x.key === key);
      if (!g) {
        g = { key: key, label: d.date ? TT.weekLabel(key) : "Other days", days: [] };
        groups.push(g);
      }
      g.days.push(d);
    });
    groups.forEach(function (g) {
      var rows = g.days.map(function (d) {
        var idx = t.days.indexOf(d);
        var open = shown.length === 1 || d.date === t.activeDate || !d.date;
        return open ? TT.dayRow(t, d, idx) : TT.collapsedDayRow(t, d, idx);
      });
      var head =
        groups.length > 1
          ? h(
              "div",
              { class: "tt-week-head" },
              h("span", null, g.label),
              h("span", { class: "muted-note" }, A.plural(g.days.length, "day", "days")),
            )
          : null;
      box.appendChild(h("section", { class: "tt-week-group" }, head, rows));
    });
  }

  /**
   * Repaints the right-hand schedule column: header, filters, week-grouped
   * upcoming accordion, and collapsed Past days archive.
   * @param {!Object} t Timetable state.
   */
  function paintResult(t) {
    var box = t.listBox;
    TT.paintHeaderAndBanners(t);
    var frag = document.createDocumentFragment();
    var parts = TT.partitionDays(t);
    var upcoming = parts.upcoming;
    if (!upcoming.length && !parts.past.length) {
      frag.appendChild(
        h(
          "div",
          { class: "empty" },
          h("strong", null, "No days yet."),
          " Click a date on the calendar to offer it. Each day gets the default hours above.",
        ),
      );
      box.replaceChildren(frag);
      return;
    }
    if (upcoming.length && !upcoming.some((d) => d.date === t.activeDate)) {
      t.activeDate = upcoming[0].date || "";
    }
    var filters = filterBar(t, upcoming);
    if (filters) frag.appendChild(filters);
    var shown = upcoming.filter((d) =>
      t.filter === "booked"
        ? TT.bookedOn(t, d) > 0
        : t.filter === "custom"
          ? !!(d._own || d._kept)
          : true,
    );
    if (!upcoming.length) {
      frag.appendChild(
        h(
          "div",
          { class: "empty" },
          h("strong", null, "No upcoming days."),
          " Click a future date on the calendar to add new slots.",
        ),
      );
    } else if (!shown.length) {
      frag.appendChild(h("p", { class: "muted-note" }, "No upcoming days match this filter."));
    } else {
      renderWeekGroups(t, frag, shown);
    }
    var archive = TT.pastDrawer(t, parts.past);
    if (archive) frag.appendChild(archive);
    box.replaceChildren(frag);
  }

  /**
   * Repaints the entire timetable editor.
   * @param {!Object} t Timetable state.
   */
  function paint(t) {
    TT.paintHours(t);
    paintUndo(t);
    TT.paintCalendar(t);
    TT.paintRepeatWeek(t);
    paintResult(t);
  }

  /**
   * Focuses the rename input of day `i` after redraw.
   * @param {!Object} t Timetable state.
   * @param {number} i Day index.
   */
  TT.focusName = function (t, i) {
    var el = t.listBox.querySelector('[name="day-name-' + i + '"]');
    if (el?.focus) el.focus({ preventScroll: true });
  };

  /**
   * Mounts the timetable editor for a reservation form.
   * @param {!Object} f The form, mutated in place.
   * @param {?Object=} taken Booking counts by `day|time`.
   * @param {?Object=} opts Optional `{today, clockNow}` from the server.
   * @return {!Object} `{node, summary, problem, slots}`.
   */
  A.timetable = function (f, taken, opts) {
    var t = TT.read(f, taken, opts);
    t.view = TT.firstMonth(t);
    t.rulesBox = h("div", { class: "tt-rules-host" });
    t.undoBox = h("div", { class: "tt-undo-host" });
    t.calBox = h("div", { class: "tt-cal" });
    t.repeatBox = h("div", { class: "tt-repeat-host" });
    t.headBox = h("div", { class: "tt-head-host" });
    t.listBox = h("div", { class: "tt-list-host" });
    t.paint = paint.bind(null, t);
    t.paintResult = paintResult.bind(null, t);
    var calCard = h("section", { class: "tt-card tt-cal-card" }, t.calBox, t.repeatBox);
    var node = h(
      "div",
      { class: "tt" },
      t.rulesBox,
      t.undoBox,
      h(
        "div",
        { class: "tt-grid" },
        h("div", { class: "tt-rail" }, calCard),
        h("div", { class: "tt-main" }, t.headBox, t.listBox),
      ),
    );
    t.paint();
    return {
      node: node,
      summary: TT.summary.bind(null, t),
      problem: TT.problem.bind(null, t),
      slots: TT.slots.bind(null, t),
    };
  };
})(window.App);
