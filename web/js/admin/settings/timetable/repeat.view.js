/**
 * Schedule-level Repeat week panel: stamps an entire teaching week across
 * upcoming weeks while preserving existing booked slots by default.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var TT = A.tt;
  var ui = App.ui;
  var h = ui.h;

  // oxlint-disable-next-line no-magic-numbers -- quick repeat-week counts
  TT.WEEK_CHOICES = [1, 2, 3, 4, 6, 8];

  /** Default week count when a repeat drawer opens. */
  TT.DEFAULT_WEEKS = 3;

  /**
   * Draws Apply and Cancel buttons for a copy or repeat drawer.
   * @param {!Object} opts `{applyName, cancelName, applyLabel, canApply, onApply,
   *     onCancel}`.
   * @return {!Element} Action bar.
   */
  TT.drawerActions = function (opts) {
    var apply = opts.canApply
      ? h(
          "button",
          {
            type: "button",
            class: "btn tt-apply sm",
            name: opts.applyName,
            onclick: opts.onApply,
          },
          opts.applyLabel,
        )
      : null;
    var cancel = h(
      "button",
      { type: "button", class: "btn btn-quiet sm", name: opts.cancelName, onclick: opts.onCancel },
      "Cancel",
    );
    return h("div", { class: "tt-copy-actions" }, apply, cancel);
  };

  /**
   * Lists unique upcoming Saturday week starts present in the timetable.
   * @param {!Object} t Timetable state.
   * @return {!Array<string>} Sorted week-start ISO dates.
   */
  function upcomingWeeks(t) {
    var seen = {};
    var out = [];
    TT.partitionDays(t).upcoming.forEach(function (d) {
      if (!d.date) return;
      var ws = TT.weekStartOf(d.date);
      if (ws && !seen[ws]) {
        seen[ws] = true;
        out.push(ws);
      }
    });
    return out;
  }

  /**
   * Closes the Repeat week panel and updates the calendar trigger.
   * @param {!Object} t Timetable state.
   */
  function closePanel(t) {
    t.repeatWeek = null;
    TT.paintRepeatWeek(t);
    TT.paintCalendar(t);
  }

  /**
   * Opens or closes the schedule-level Repeat week panel.
   * @param {!Object} t Timetable state.
   */
  TT.toggleRepeatWeek = function (t) {
    if (t.repeatWeek) {
      closePanel(t);
      return;
    }
    var weeks = upcomingWeeks(t);
    if (!weeks.length) return;
    t.repeatWeek = { weekStart: weeks[0], weeks: TT.DEFAULT_WEEKS, keepBooked: true };
    TT.paintRepeatWeek(t);
    TT.paintCalendar(t);
  };

  /**
   * Draws the template-week selector or static label when only one week exists.
   * @param {!Object} t Timetable state.
   * @param {!Object} state Repeat-week drawer state.
   * @param {!Array<string>} weeks Available week starts.
   * @return {!Element} Picker or note.
   */
  function weekPicker(t, state, weeks) {
    if (weeks.length <= 1)
      return h("p", { class: "help" }, "Template: " + TT.weekLabel(state.weekStart));
    return h(
      "label",
      { class: "field-row" },
      h("span", { class: "label" }, "Template week"),
      h(
        "select",
        {
          class: "select",
          name: "repeat-week-src",
          onchange: (e) => ((state.weekStart = e.target.value), TT.paintRepeatWeek(t)),
        },
        weeks.map((ws) =>
          h("option", { value: ws, selected: ws === state.weekStart }, TT.weekLabel(ws)),
        ),
      ),
    );
  }

  /**
   * Draws the week-count preset buttons for Repeat week.
   * @param {!Object} t Timetable state.
   * @param {!Object} state Repeat-week drawer state.
   * @return {!Element} Preset group.
   */
  function weekCountPills(t, state) {
    return h(
      "div",
      { class: "tt-copy-weeks", role: "group", "aria-label": "Additional weeks" },
      h("span", { class: "label" }, "Next"),
      TT.WEEK_CHOICES.map((w) =>
        h(
          "button",
          {
            type: "button",
            class: "toggle-chip sm",
            name: "rw-weeks-" + w,
            "aria-pressed": state.weeks === w ? "true" : "false",
            onclick: () => ((state.weeks = w), TT.paintRepeatWeek(t)),
          },
          A.plural(w, "week", "weeks"),
        ),
      ),
    );
  }

  /**
   * Renders the schedule-level Repeat week panel beneath the calendar.
   * @param {!Object} t Timetable state.
   */
  TT.paintRepeatWeek = function (t) {
    if (!t.repeatBox) return;
    ui.clear(t.repeatBox);
    var state = t.repeatWeek;
    var weeks = upcomingWeeks(t);
    if (!state || !weeks.length) {
      t.repeatWeek = null;
      return;
    }
    if (weeks.indexOf(state.weekStart) === -1) state.weekStart = weeks[0];
    var srcDays = TT.partitionDays(t).upcoming.filter(
      (d) => d.date && TT.weekStartOf(d.date) === state.weekStart,
    );
    var totalTargets = srcDays.length * state.weeks;
    t.repeatBox.appendChild(
      h(
        "div",
        {
          class: "tt-copy-drawer tt-repeat-week",
          onkeydown: (e) => (e.key === "Escape" ? closePanel(t) : null),
        },
        h("strong", null, "Repeat week (" + A.plural(srcDays.length, "day", "days") + ")"),
        weekPicker(t, state, weeks),
        weekCountPills(t, state),
        h(
          "label",
          { class: "tt-copy-check" },
          h("input", {
            type: "checkbox",
            name: "rw-keep-booked",
            checked: !!state.keepBooked,
            onchange: (e) => ((state.keepBooked = e.target.checked), TT.paintRepeatWeek(t)),
          }),
          h("span", null, "Keep slots that already have bookings"),
        ),
        TT.drawerActions({
          applyName: "rw-apply",
          cancelName: "rw-cancel",
          applyLabel: "Apply to " + A.plural(totalTargets, "day", "days"),
          canApply: totalTargets > 0,
          onApply: () => {
            TT.repeatWeek(t, state.weekStart, state.weeks, state.keepBooked);
            t.repeatWeek = null;
            t.paint();
          },
          onCancel: () => closePanel(t),
        }),
      ),
    );
  };
})(window.App);
