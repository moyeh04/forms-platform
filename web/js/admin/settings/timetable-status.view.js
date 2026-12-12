/**
 * Collapsed Rules summary bar, overnight ribbon, 1-click late-night cutoff
 * auto-fix banner, and live slot-count status for `A.tt`.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var TT = A.tt;
  var ui = App.ui;
  var h = ui.h;
  var Rules = window.Rules;

  /**
   * Formats the late-night cutoff option label ("Midnight" or "2:00 AM").
   * @param {number} hrs Cutoff hours (0..6).
   * @return {string} Plain label.
   */
  TT.cutoffLabel = function (hrs) {
    return hrs ? Rules.formatClock(hrs + ":00") + " (next day)" : "Midnight (no overnight)";
  };

  /**
   * Updates only the active-date highlight on calendar cells without clearing
   * the calendar DOM or moving focus.
   * @param {!Object} t Timetable state.
   */
  TT.syncCalendarActive = function (t) {
    if (!t.calBox) return;
    t.calBox.querySelectorAll("button.tt-cal-day").forEach(function (btn) {
      var active = btn.name === "cal-" + t.activeDate && !btn.classList.contains("is-past-saved");
      btn.classList.toggle("is-active", active);
      if (active) btn.setAttribute("aria-current", "date");
      else btn.removeAttribute("aria-current");
    });
  };

  /**
   * Settles every upcoming non-manual day after a late-night cutoff change.
   * @param {!Object} t Timetable state.
   */
  TT.settleAllUpcoming = function (t) {
    t.days.forEach((d) => (!TT.isPastEntry(t, d) && !d._kept ? TT.settle(t, d) : null));
  };

  /**
   * Draws the 1-line collapsed Rules summary bar.
   * @param {!Object} t Timetable state.
   * @return {!Element} Summary strip.
   */
  TT.rulesSummaryBar = function (t) {
    var info = Rules.analyzeRange(t.pat.start, t.pat.end, t.dayCutoff);
    var rangeText =
      TT.displayClock(t, t.pat.start) +
      " – " +
      TT.displayClock(t, t.pat.end) +
      (info.overnight ? " (next day)" : "");
    var bits = [
      rangeText,
      t.pat.length + "m" + (t.pat.gap ? " + " + t.pat.gap + "m break" : ""),
      A.plural(TT.capacity(t), "booking", "bookings") + "/slot",
    ];
    if (t.dayCutoff) bits.push("Late-night until " + Rules.formatClock(t.dayCutoff + ":00"));
    var editBtn = h(
      "button",
      {
        type: "button",
        class: "btn btn-quiet sm",
        name: "edit-rules",
        onclick: () => ((t.rulesOpen = true), TT.paintHours(t)),
      },
      "Edit rules",
    );
    var sum = h(
      "div",
      { class: "tt-rules-sum" },
      h("strong", null, "Default hours"),
      h("span", { class: "muted-note" }, bits.join(" · ")),
    );
    return h("div", { class: "tt-rules-bar" }, sum, editBtn);
  };

  /**
   * Builds the overnight ribbon or 1-click cutoff auto-fix banner.
   * @param {!Object} t Timetable state.
   * @return {?Element} Status ribbon, or null.
   */
  function rangeNotice(t) {
    var info = Rules.analyzeRange(t.pat.start, t.pat.end, t.dayCutoff);
    if (info.overnight) {
      var sTxt =
        "Same day · " + TT.displayClock(t, t.pat.start) + " – " + TT.displayClock(t, "00:00");
      var nTxt =
        "Next day · " + TT.displayClock(t, "00:00") + " – " + TT.displayClock(t, t.pat.end);
      return h(
        "div",
        { class: "tt-overnight-ribbon" },
        h("span", { class: "tt-rib-same" }, sTxt),
        h("span", { class: "tt-rib-mid" }, "Midnight"),
        h("span", { class: "tt-rib-next" }, nTxt),
      );
    }
    if (!info.overCutoff) return null;
    var target = Rules.formatClock(info.neededCutoff + ":00");
    var limit = t.dayCutoff ? Rules.formatClock(t.dayCutoff + ":00") : "Midnight";
    var fixBtn = h(
      "button",
      {
        type: "button",
        class: "btn btn-quiet sm",
        name: "raise-cutoff",
        onclick: function () {
          t.dayCutoff = info.neededCutoff;
          TT.settleAllUpcoming(t);
          TT.paintHours(t);
          t.paintResult();
          TT.paintCalendar(t);
        },
      },
      "Allow until " + target,
    );
    var msg = TT.displayClock(t, t.pat.end) + " is past your " + limit + " late-night limit.";
    return h("div", { class: "tt-cutoff-fix", role: "alert" }, h("span", null, msg), fixBtn);
  }

  /**
   * Updates the live slot-summary note and overnight/cutoff ribbon in place.
   * @param {!Object} t Timetable state.
   */
  TT.paintHoursStatus = function (t) {
    if (!t.hoursStatusBox) return;
    ui.clear(t.hoursStatusBox);
    var ribbon = rangeNotice(t);
    if (ribbon) t.hoursStatusBox.appendChild(ribbon);
    var all = Rules.generateSlots(TT.genOpts(t));
    var text = all.length
      ? A.plural(all.length, "slot", "slots") +
        " a day: " +
        TT.displaySlot(t, all[0]) +
        (all.length > 1 ? " to " + TT.displaySlot(t, all[all.length - 1]) : "")
      : "No slots fit these hours. Choose an end time after the start time.";
    var cls = "muted-note tt-hours-note" + (all.length ? "" : " error");
    t.hoursStatusBox.appendChild(h("p", { class: cls, role: "status" }, text));
  };
})(window.App);
