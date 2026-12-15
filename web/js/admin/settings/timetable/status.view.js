/**
 * Collapsed Rules summary bar, overnight ribbon, 1-click late-night cutoff
 * auto-fix banner, live slot-count status, and the result header with its
 * totals, AM/PM switch and orphan alert for `A.tt`.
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
    var differ = TT.differCount(t, t.days);
    if (differ) bits.push(A.plural(differ, "time differs", "times differ"));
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
          onclick: () => ((t.display = mode), TT.paintHours(t), t.paintResult()),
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
            A.plural(TT.maxBookings(t, up), "booking", "bookings") +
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
    var stale = staleText(TT.staleLimits(t));
    if (stale) {
      t.headBox.appendChild(
        h("div", { class: "banner", role: "status", name: "stale-limits" }, stale),
      );
    }
  };

  /**
   * Says which limits a save drops, and what keeps each kind.
   * @param {{off: number, gone: number}} stale Counts from `TT.staleLimits`.
   * @return {string} The banner text, or "" when none drop.
   */
  function staleText(stale) {
    var off = stale.off
      ? A.plural(
          stale.off,
          "slot limit on a switched-off time is",
          "slot limits on switched-off times are",
        ) +
        " not saved. Switch " +
        (stale.off === 1 ? "the time back on to keep it." : "the times back on to keep them.")
      : "";
    var gone = stale.gone
      ? A.plural(stale.gone, "slot limit no longer matches", "slot limits no longer match") +
        " a time and " +
        (stale.gone === 1 ? "is" : "are") +
        " not saved. Set the hours back to keep " +
        (stale.gone === 1 ? "it." : "them.")
      : "";
    return [off, gone].filter(Boolean).join(" ");
  }
})(window.App);
