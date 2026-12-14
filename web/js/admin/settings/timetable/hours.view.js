/**
 * Expanded Rules Command Strip: shift presets, paired Hour/Min pickers,
 * late-night cutoff select, duration/break presets, and capacity stepper.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var TT = A.tt;
  var ui = App.ui;
  var h = ui.h;
  var Rules = window.Rules;

  // oxlint-disable-next-line no-magic-numbers -- standard slot duration presets in minutes
  var LENGTH_PRESETS = [15, 20, 30, 45, 60];

  // oxlint-disable-next-line no-magic-numbers -- standard break presets in minutes
  var GAP_PRESETS = [0, 5, 10, 15];

  /** One-tap shift presets for quick timetable authoring. */
  var SHIFT_PRESETS = [
    { id: "morning", label: "Morning", start: "09:00", end: "13:00" },
    { id: "afternoon", label: "Afternoon", start: "12:30", end: "16:30" },
    { id: "evening", label: "Evening", start: "18:00", end: "22:00" },
    { id: "late", label: "Late night", start: "22:00", end: "01:00" },
  ];

  /**
   * Resyncs upcoming non-manual days whenever general rules change.
   * @param {!Object} t Timetable state.
   */
  function hoursChanged(t) {
    t.days.forEach(function (d) {
      if (TT.isPastEntry(t, d) || d._kept) return;
      if (!d._own || d._own.length === undefined || d._own.gap === undefined) TT.settle(t, d);
    });
    TT.paintHoursStatus(t);
    t.paintResult();
    TT.paintCalendar(t);
  }

  /**
   * Draws one-tap shift preset pills (Morning, Afternoon, Evening, Late night).
   * @param {!Object} t Timetable state.
   * @return {!Element} Preset row.
   */
  function shiftPresets(t) {
    var btns = SHIFT_PRESETS.map(function (p) {
      var active = t.pat.start === p.start && t.pat.end === p.end;
      return h(
        "button",
        {
          type: "button",
          class: "toggle-chip sm",
          name: "shift-" + p.id,
          "aria-pressed": active ? "true" : "false",
          onclick: function () {
            t.pat.start = p.start;
            t.pat.end = p.end;
            if (p.id === "late" && t.dayCutoff < 1) t.dayCutoff = 1;
            TT.paintHours(t);
            hoursChanged(t);
          },
        },
        p.label,
      );
    });
    return h(
      "div",
      { class: "tt-shifts", role: "group", "aria-label": "Shift presets" },
      h("span", { class: "label" }, "Quick shift"),
      btns,
    );
  }

  /**
   * Draws the late-night cutoff `<select>`.
   * @param {!Object} t Timetable state.
   * @return {!Element} Cutoff control.
   */
  function cutoffControl(t) {
    var opts = [];
    for (var hrs = 0; hrs <= Rules.MAX_DAY_CUTOFF; hrs++) {
      opts.push(
        h("option", { value: String(hrs), selected: t.dayCutoff === hrs }, TT.cutoffLabel(hrs)),
      );
    }
    var sel = h(
      "select",
      {
        id: "tt-cutoff-sel",
        class: "select tt-cutoff-sel",
        name: "day-cutoff",
        onchange: function (e) {
          t.dayCutoff = Rules.normalizeCutoff(e.target.value);
          TT.settleAllUpcoming(t);
          TT.paintHoursStatus(t);
          t.paintResult();
          TT.paintCalendar(t);
        },
      },
      opts,
    );
    sel.value = String(t.dayCutoff);
    var text = h(
      "div",
      null,
      h("label", { class: "label", for: "tt-cutoff-sel" }, "Late-night limit"),
      h("p", { class: "help" }, "Hours after midnight included on the previous day."),
    );
    return h("div", { class: "tt-rule-row" }, text, sel);
  }

  /**
   * Builds the paired time pickers and duration/break fields for the Rules strip.
   * @param {!Object} t Timetable state.
   * @return {!Array<!Element>} Input rows.
   */
  function rulesFields(t) {
    var start = TT.timePicker({
      name: "hours-start",
      label: "First slot starts",
      value: t.pat.start,
      display: t.display,
      onChange: (clean) => ((t.pat.start = clean), hoursChanged(t)),
    });
    var end = TT.timePicker({
      name: "hours-end",
      label: "Last slot ends by",
      value: t.pat.end,
      display: t.display,
      onChange: (clean) => ((t.pat.end = clean), hoursChanged(t)),
    });
    var len = TT.minutesField({
      t: t,
      name: "hours-length",
      errKey: "hours-length",
      label: "Slot length",
      value: t.pat.length,
      limit: TT.MINUTES.LENGTH,
      presets: LENGTH_PRESETS,
      presetPrefix: "preset-len-",
      onChange: (v) => ((t.pat.length = v), hoursChanged(t)),
    });
    var gap = TT.minutesField({
      t: t,
      name: "hours-gap",
      errKey: "hours-gap",
      label: "Break between slots",
      value: t.pat.gap,
      limit: TT.MINUTES.GAP,
      presets: GAP_PRESETS,
      presetPrefix: "preset-gap-",
      onChange: (v) => ((t.pat.gap = v), hoursChanged(t)),
    });
    return [
      h("div", { class: "tt-hours-grid" }, start, end),
      t.hoursStatusBox,
      h("div", { class: "tt-mins-grid" }, len, gap),
    ];
  }

  /**
   * Builds the Rules header and capacity stepper row.
   * @param {!Object} t Timetable state.
   * @param {number} upcomingCount Number of upcoming days.
   * @return {{head: !Element, capRow: !Element}} Card header and capacity row.
   */
  function rulesChrome(t, upcomingCount) {
    var doneBtn = upcomingCount
      ? h(
          "button",
          {
            type: "button",
            class: "btn btn-quiet sm",
            name: "close-rules",
            onclick: () => ((t.rulesOpen = false), TT.paintHours(t)),
          },
          "Done",
        )
      : null;
    var head = h(
      "div",
      { class: "tt-rules-head" },
      h(
        "div",
        null,
        h("h3", null, "Default hours and rules"),
        h("p", { class: "help" }, "Applied to every new day. Students always see AM / PM."),
      ),
      doneBtn,
    );
    t.pinBox = h("div", { role: "status" });
    TT.paintPins(t);
    var capRow = TT.stepperRow({
      title: "Bookings per slot",
      helpEl: h(
        "div",
        null,
        h("p", { class: "help" }, "The default for every time. A time can have its own limit."),
        t.pinBox,
      ),
      value: TT.capacity(t),
      min: TT.CAPACITY.MIN,
      max: TT.CAPACITY.MAX,
      name: "capacity",
      downLabel: "Fewer bookings per slot by default",
      upLabel: "More bookings per slot by default",
      onChange: (n) => (TT.setDefault(t, n), TT.paintPins(t), t.paintResult()),
    });
    return { head: head, capRow: capRow };
  }

  /**
   * Says, next to the default, how many times keep a higher limit because
   * they already have more bookings.
   * @param {!Object} t Timetable state.
   */
  TT.paintPins = function (t) {
    if (!t.pinBox) return;
    ui.clear(t.pinBox);
    var n = TT.pinCount(t);
    if (!n) return;
    var text =
      A.plural(n, "time keeps", "times keep") +
      " a higher limit because " +
      (n === 1 ? "it already has" : "they already have") +
      " more bookings.";
    t.pinBox.appendChild(h("p", { class: "help tt-pin-note" }, text));
  };

  /**
   * Renders the full Rules Command Strip (collapsed bar or expanded editor).
   * @param {!Object} t Timetable state.
   */
  TT.paintHours = function (t) {
    if (!t.rulesBox) return;
    ui.clear(t.rulesBox);
    var upcomingCount = TT.partitionDays(t).upcoming.length;
    if (!t.rulesOpen && upcomingCount > 0) {
      t.rulesBox.appendChild(TT.rulesSummaryBar(t));
      return;
    }
    t.hoursStatusBox = h("div", { class: "tt-hours-status" });
    var chrome = rulesChrome(t, upcomingCount);
    t.rulesBox.appendChild(
      h(
        "section",
        { class: "tt-card tt-rules-card" },
        chrome.head,
        shiftPresets(t),
        rulesFields(t),
        h("div", { class: "tt-rules-extras" }, cutoffControl(t), chrome.capRow),
      ),
    );
    TT.paintHoursStatus(t);
  };
})(window.App);
