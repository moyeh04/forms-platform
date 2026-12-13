/**
 * Month calendar of the timetable editor: locks past dates, enforces a month
 * navigation floor, focuses offered days instead of deleting them, supports
 * Shift+click range add and weekday-column batch add, and triggers Repeat week.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var TT = A.tt;
  var ui = App.ui;
  var h = ui.h;
  var Rules = window.Rules;

  /** Teaching week starting Saturday, paired with JS getUTCDay indices. */
  // oxlint-disable-next-line no-magic-numbers -- JS Date#getUTCDay indices 0..6
  var WEEK = [
    { short: "Sat", full: "Saturday", dow: 6 },
    { short: "Sun", full: "Sunday", dow: 0 },
    { short: "Mon", full: "Monday", dow: 1 },
    { short: "Tue", full: "Tuesday", dow: 2 },
    { short: "Wed", full: "Wednesday", dow: 3 },
    { short: "Thu", full: "Thursday", dow: 4 },
    { short: "Fri", full: "Friday", dow: 5 },
  ];

  /** How far Saturday is from Sunday (Date#getUTCDay). */
  var SATURDAY_SHIFT = 1;

  /** Month names in order. */
  var MONTHS =
    "January February March April May June July August September October November December".split(
      " ",
    );

  /**
   * Builds metadata classes and tooltip for an interactive date button.
   * @param {!Object} t Timetable state.
   * @param {string} date ISO date.
   * @param {boolean} past Whether date is before today.
   * @param {?Object} day Existing day entry, or null.
   * @return {{cls: string, tip: string, has: number, active: boolean}} Metadata.
   */
  function cellMeta(t, date, past, day) {
    var has = day ? TT.bookedOn(t, day) : 0;
    var custom = !!(day && (day._own || day._kept));
    var active = !past && t.activeDate === date;
    var cls =
      "tt-cal-day" +
      (date === TT.today(t) ? " today" : "") +
      (past ? " is-past-saved" : "") +
      (custom && !past ? " is-custom" : "") +
      (active ? " is-active" : "");
    var tip = [
      past ? "Past day (read only)" : "",
      has ? A.plural(has, "booking", "bookings") : "",
      custom && !past ? "Custom hours" : "",
    ]
      .filter(Boolean)
      .join(" · ");
    return { cls: cls, tip: tip, has: has, active: active };
  }

  /**
   * Handles clicks on an interactive calendar date cell.
   * @param {!Object} t Timetable state.
   * @param {string} date ISO date.
   * @param {boolean} past Whether date is before today.
   * @param {?Object} day Existing day entry, or null.
   * @return {!Function} Click listener.
   */
  function onDateClick(t, date, past, day) {
    return function (e) {
      if (past) {
        t.pastOpen = true;
        var drawer = t.listBox.querySelector(".tt-past-drawer");
        if (drawer) drawer.open = true;
        else t.paintResult();
        return;
      }
      if (e.shiftKey && t.activeDate && !day) {
        TT.addDateRange(t, t.activeDate, date);
        t.paint();
        return;
      }
      if (day) {
        TT.selectDay(t, date, { keepFocus: true });
        return;
      }
      TT.addDate(t, date);
      t.paint();
    };
  }

  /**
   * Builds one date cell: inert locked span for empty past dates, or button.
   * @param {!Object} t Timetable state.
   * @param {number} n Day of month (1..31).
   * @return {!Element} Calendar grid cell.
   */
  function dateCell(t, n) {
    var date = TT.iso(t.view.y, t.view.m, n);
    var past = Rules.isPastDate(date, TT.today(t));
    var day = t.days.find((d) => d.date === date) || null;
    if (past && !day) {
      return h(
        "span",
        {
          class: "tt-cal-day is-past",
          "aria-disabled": "true",
          "data-date": date,
          title: Rules.dayLabel(date) + " has passed",
        },
        String(n),
      );
    }
    var m = cellMeta(t, date, past, day);
    var suffix = past ? ", past day" : day ? ", in the timetable" : ", add to timetable";
    return h(
      "button",
      {
        type: "button",
        class: m.cls,
        name: "cal-" + date,
        "aria-pressed": day && !past ? "true" : "false",
        "aria-current": m.active ? "date" : null,
        "aria-label": Rules.dayLabel(date) + suffix,
        title: m.tip || null,
        onclick: onDateClick(t, date, past, day),
      },
      h("span", { class: "tt-cal-num" }, String(n)),
      m.has ? h("span", { class: "tt-cal-booked", "aria-hidden": "true" }, String(m.has)) : null,
    );
  }

  /**
   * Builds a weekday column header (adds all upcoming matches in the month).
   * @param {!Object} t Timetable state.
   * @param {{short: string, full: string, dow: number}} w Weekday entry.
   * @return {!Element} Header cell.
   */
  function weekdayHead(t, w) {
    var daysInMonth = new Date(Date.UTC(t.view.y, t.view.m + 1, 0)).getUTCDate();
    var today = TT.today(t);
    var avail = 0;
    for (var d = 1; d <= daysInMonth; d++) {
      var iso = TT.iso(t.view.y, t.view.m, d);
      if (Rules.isPastDate(iso, today)) continue;
      if (new Date(Date.UTC(t.view.y, t.view.m, d)).getUTCDay() !== w.dow) continue;
      if (!t.days.some((x) => x.date === iso)) avail += 1;
    }
    if (!avail) return h("span", { class: "tt-cal-dow" }, w.short);
    return h(
      "button",
      {
        type: "button",
        class: "tt-cal-dow is-btn",
        name: "cal-dow-" + w.dow,
        title: "Add " + avail + " upcoming " + w.full + "s in " + MONTHS[t.view.m],
        onclick: () => (TT.addWeekdayInMonth(t, t.view.y, t.view.m, w.dow), t.paint()),
      },
      w.short,
    );
  }

  /**
   * Builds leading blanks and day cells for the visible month.
   * @param {!Object} t Timetable state.
   * @return {!Array<!Element>} Grid cells.
   */
  function monthCells(t) {
    var first = new Date(Date.UTC(t.view.y, t.view.m, 1));
    var lead = (first.getUTCDay() + SATURDAY_SHIFT) % WEEK.length;
    var count = new Date(Date.UTC(t.view.y, t.view.m + 1, 0)).getUTCDate();
    var cells = [];
    for (var i = 0; i < lead; i++) cells.push(h("span", { class: "tt-cal-gap" }));
    for (var d = 1; d <= count; d++) cells.push(dateCell(t, d));
    return cells;
  }

  /**
   * Draws a previous/next month button, or a spacer when at the floor.
   * @param {!Object} t Timetable state.
   * @param {number} by -1 or 1.
   * @param {boolean} hidden True when at floor.
   * @return {!Element} Navigation button or spacer.
   */
  function monthButton(t, by, hidden) {
    if (hidden) return h("span", { class: "tt-cal-nav-slot", "aria-hidden": "true" });
    var back = by < 0;
    return h(
      "button",
      {
        type: "button",
        class: "icon-btn sm",
        name: back ? "cal-prev" : "cal-next",
        "aria-label": back ? "Month before" : "Month after",
        onclick: function () {
          var d = new Date(Date.UTC(t.view.y, t.view.m + by, 1));
          t.view = { y: d.getUTCFullYear(), m: d.getUTCMonth() };
          TT.paintCalendar(t);
        },
      },
      back ? "‹" : "›",
    );
  }

  /**
   * Builds the calendar navigation bar with floor enforcement and Today jump.
   * @param {!Object} t Timetable state.
   * @param {{y: number, m: number}} todayYm Today's month.
   * @param {boolean} atFloor True when previous month is locked.
   * @return {!Element} Header bar.
   */
  function calHeader(t, todayYm, atFloor) {
    var atToday = TT.cmpMonth(t.view, todayYm) === 0;
    var title = MONTHS[t.view.m] + " " + t.view.y;
    var todayBtn = atToday
      ? null
      : TT.linkBtn("cal-today", "Today", () => {
          t.view = { y: todayYm.y, m: todayYm.m };
          TT.paintCalendar(t);
        });
    return h(
      "div",
      { class: "tt-cal-head" },
      monthButton(t, -1, atFloor),
      h("strong", { class: "tt-cal-month", "aria-live": "polite" }, title),
      h("span", { class: "tt-cal-nav-end" }, todayBtn, monthButton(t, 1, false)),
    );
  }

  /**
   * Builds the legend, hint line, and conditional Repeat week trigger.
   * @param {!Object} t Timetable state.
   * @return {!Array<?Element>} Footer elements.
   */
  function calFooter(t) {
    var upcoming = TT.partitionDays(t).upcoming;
    var legend = h(
      "div",
      { class: "tt-cal-legend" },
      h("span", null, h("i", { class: "tt-dot is-sel" }), "Offered"),
      h("span", null, h("i", { class: "tt-dot is-custom" }), "Custom hours"),
      h("span", null, h("i", { class: "tt-dot is-booked" }), "Booked"),
      h("span", null, h("i", { class: "tt-dot is-past" }), "Past"),
    );
    var tipText =
      "Click a date to add or inspect it. Click a weekday to add the month, or Shift+click a" +
      " range.";
    var foot = upcoming.length
      ? h(
          "div",
          { class: "tt-cal-foot" },
          h(
            "button",
            {
              type: "button",
              class: "btn btn-quiet sm",
              name: "repeat-week-open",
              "aria-expanded": t.repeatWeek ? "true" : "false",
              onclick: () => TT.toggleRepeatWeek(t),
            },
            t.repeatWeek ? "Close repeat week" : "Repeat week across schedule",
          ),
        )
      : null;
    return [legend, h("p", { class: "tt-cal-tip muted-note" }, tipText), foot];
  }

  /**
   * Repaints the month calendar and its conditional `Repeat week` footer button.
   * @param {!Object} t Timetable state.
   */
  TT.paintCalendar = function (t) {
    var todayYm = TT.ymOf(TT.today(t));
    var floor = TT.minMonth(t);
    if (TT.cmpMonth(t.view, floor) < 0) t.view = { y: floor.y, m: floor.m };
    ui.clear(t.calBox);
    t.calBox.appendChild(calHeader(t, todayYm, TT.cmpMonth(t.view, floor) <= 0));
    t.calBox.appendChild(
      h(
        "div",
        { class: "tt-cal-grid" },
        WEEK.map((w) => weekdayHead(t, w)),
        monthCells(t),
      ),
    );
    calFooter(t).forEach((el) => (el ? t.calBox.appendChild(el) : null));
  };
})(window.App);
