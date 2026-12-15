/**
 * Date arithmetic, server-aligned today/now, week grouping, non-destructive
 * calendar additions, day removal, and past-day archive helpers for `A.tt`.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var TT = A.tt;
  var Rules = window.Rules;

  /** How far Saturday is from Sunday (Date#getUTCDay). */
  var SATURDAY_SHIFT = 1;

  /**
   * Pads a number to two digits.
   * @param {number} n The number.
   * @return {string} Two-digit string.
   */
  function p2(n) {
    return ("0" + n).slice(-2);
  }

  /**
   * Formats a calendar date as YYYY-MM-DD.
   * @param {number} y Full year.
   * @param {number} m Zero-based month.
   * @param {number} d Day of month.
   * @return {string} ISO date string.
   */
  TT.iso = function (y, m, d) {
    return y + "-" + p2(m + 1) + "-" + p2(d);
  };

  /**
   * Returns today's date as YYYY-MM-DD, preferring the server's script time
   * zone date sent with the form.
   * @param {?Object=} t Optional timetable state.
   * @return {string} Today's ISO date.
   */
  TT.today = function (t) {
    if (t?.serverToday) return t.serverToday;
    var d = new Date();
    return TT.iso(d.getFullYear(), d.getMonth(), d.getDate());
  };

  /**
   * Returns current date and 24-hour clock time, preferring the server clock.
   * @param {?Object=} t Optional timetable state.
   * @return {{date: string, time: string}} Current date and HH:MM.
   */
  TT.now = function (t) {
    if (t?.serverToday && t?.serverClock) {
      return { date: t.serverToday, time: t.serverClock };
    }
    var d = new Date();
    return {
      date: TT.today(t),
      time: p2(d.getHours()) + ":" + p2(d.getMinutes()),
    };
  };

  /**
   * Builds a canonical snapshot string for grandfathering a loaded past day.
   * @param {!Object} d Day object.
   * @return {string} JSON snapshot of immutable past-day fields.
   */
  TT.pastSnapshot = function (d) {
    return JSON.stringify({
      id: d.id || "",
      date: d.date,
      times: d.times,
      overnightTimes: d.overnightTimes || [],
      limits: TT.limitEntries(d),
      hours: d._own || null,
    });
  };

  /**
   * Says whether a past day still matches its originally loaded snapshot.
   * @param {!Object} t Timetable state.
   * @param {!Object} d Day object.
   * @return {boolean} True when grandfathered unchanged.
   */
  TT.matchesSavedPast = function (t, d) {
    var snap = t.savedPast[d.date];
    return !!snap && snap === TT.pastSnapshot(d);
  };

  /**
   * Comparator sorting dated days chronologically, then undated days.
   * @param {!Object} a First day.
   * @param {!Object} b Second day.
   * @return {number} Sort order.
   */
  function byDate(a, b) {
    if (a.date && b.date) return a.date.localeCompare(b.date);
    return a.date ? -1 : b.date ? 1 : 0;
  }

  /**
   * Sorts `t.days` by date in place.
   * @param {!Object} t Timetable state.
   */
  TT.sortDays = function (t) {
    t.days.sort(byDate);
  };

  /**
   * Gives the Saturday ISO date starting the teaching week containing `date`.
   * @param {string} date ISO date YYYY-MM-DD.
   * @return {string} Saturday ISO date, or ''.
   */
  TT.weekStartOf = function (date) {
    var d = Rules.utcDate(date, 0);
    if (!d) return "";
    var offset = (d.getUTCDay() + SATURDAY_SHIFT) % Rules.WEEK_DAYS;
    return Rules.shiftDate(date, -offset);
  };

  /**
   * Formats a teaching week header ("Week of Sat 12 Dec – Fri 18 Dec").
   * @param {string} weekStart Saturday ISO date.
   * @return {string} Plain week label.
   */
  TT.weekLabel = function (weekStart) {
    var end = Rules.shiftDate(weekStart, Rules.WEEK_DAYS - 1);
    return "Week of " + Rules.dayLabel(weekStart) + " – " + Rules.dayLabel(end);
  };

  /**
   * Creates a day object for `date` using general hours if not already present.
   * @param {!Object} t Timetable state.
   * @param {string} date Upcoming ISO date.
   * @return {?Object} Newly added day, or null when skipped.
   */
  function insertDate(t, date) {
    if (!date || Rules.isPastDate(date, TT.today(t))) return null;
    if (t.days.some((d) => d.date === date)) return null;
    var d = { label: Rules.dayLabel(date), date: date, times: [], _off: [] };
    if (t.removedIds[date]) d.id = t.removedIds[date];
    TT.settle(t, d);
    t.days.push(d);
    return d;
  }

  /**
   * Adds an upcoming date and focuses it; ignores past dates.
   * @param {!Object} t Timetable state.
   * @param {string} date ISO date YYYY-MM-DD.
   * @return {boolean} True when added.
   */
  TT.addDate = function (t, date) {
    var added = insertDate(t, date);
    if (!added) return false;
    TT.sortDays(t);
    t.activeDate = date;
    return true;
  };

  /**
   * Adds all non-past dates in the inclusive range between two ISO dates.
   * @param {!Object} t Timetable state.
   * @param {string} fromDate Range anchor ISO date.
   * @param {string} toDate Range end ISO date.
   * @return {number} Count of days added.
   */
  TT.addDateRange = function (t, fromDate, toDate) {
    var a = fromDate <= toDate ? fromDate : toDate;
    var b = fromDate <= toDate ? toDate : fromDate;
    var cur = a;
    var added = [];
    while (cur && cur <= b) {
      if (insertDate(t, cur)) added.push(cur);
      cur = Rules.shiftDate(cur, 1);
    }
    if (!added.length) return 0;
    TT.sortDays(t);
    t.activeDate = toDate;
    return added.length;
  };

  /**
   * Adds all upcoming occurrences of a weekday in a given month.
   * @param {!Object} t Timetable state.
   * @param {number} y Full year.
   * @param {number} m Zero-based month.
   * @param {number} dow JS weekday (`0` Sun .. `6` Sat).
   * @return {number} Count of days added.
   */
  TT.addWeekdayInMonth = function (t, y, m, dow) {
    var daysInMonth = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    var today = TT.today(t);
    var targets = [];
    for (var day = 1; day <= daysInMonth; day++) {
      var iso = TT.iso(y, m, day);
      if (Rules.isPastDate(iso, today)) continue;
      if (new Date(Date.UTC(y, m, day)).getUTCDay() !== dow) continue;
      if (!t.days.some((x) => x.date === iso)) targets.push(iso);
    }
    if (!targets.length) return 0;
    TT.snapshot(t, "Added " + A.plural(targets.length, "day", "days") + ".");
    targets.forEach((dt) => insertDate(t, dt));
    TT.sortDays(t);
    t.activeDate = targets[0];
    return targets.length;
  };

  /**
   * Removes a day at index `at`, storing an undo snapshot and remembering its id.
   * @param {!Object} t Timetable state.
   * @param {number} at Index in `t.days`.
   */
  TT.removeAt = function (t, at) {
    var d = t.days[at];
    if (!d) return;
    var booked = TT.bookedOn(t, d);
    var note =
      "Removed " +
      (d.label || d.date) +
      (booked ? " (" + A.plural(booked, "booking", "bookings") + " affected)." : ".");
    TT.snapshot(t, note);
    if (d.date && d.id) t.removedIds[d.date] = d.id;
    t.days.splice(at, 1);
    delete t.inputErrors["day-length-" + d.date];
    delete t.inputErrors["day-gap-" + d.date];
    var next = TT.partitionDays(t).upcoming;
    if (t.activeDate === d.date) t.activeDate = next[0]?.date || "";
  };

  /** Slice indices of YYYY-MM-DD. */
  var ISO = { YEAR_END: 4, MONTH_START: 5, MONTH_END: 7 };

  /**
   * Parses year and zero-based month from an ISO date.
   * @param {string} iso YYYY-MM-DD date.
   * @return {{y: number, m: number}} Year and month.
   */
  TT.ymOf = function (iso) {
    return { y: +iso.slice(0, ISO.YEAR_END), m: +iso.slice(ISO.MONTH_START, ISO.MONTH_END) - 1 };
  };

  /**
   * Compares two `{y, m}` month coordinates.
   * @param {{y: number, m: number}} a First month.
   * @param {{y: number, m: number}} b Second month.
   * @return {number} Negative if a < b, 0 if equal, positive if a > b.
   */
  TT.cmpMonth = function (a, b) {
    return a.y !== b.y ? a.y - b.y : a.m - b.m;
  };

  /**
   * Computes the earliest navigable month (earliest saved day or current month).
   * @param {!Object} t Timetable state.
   * @return {{y: number, m: number}} Floor month.
   */
  TT.minMonth = function (t) {
    var cur = TT.ymOf(TT.today(t));
    var first = t.days.find((d) => d.date)?.date;
    if (!first) return cur;
    var earliest = TT.ymOf(first);
    return TT.cmpMonth(earliest, cur) < 0 ? earliest : cur;
  };

  /**
   * Picks the initial month shown on the calendar.
   * @param {!Object} t Timetable state.
   * @return {{y: number, m: number}} Year and zero-based month.
   */
  TT.firstMonth = function (t) {
    var cur = TT.ymOf(TT.today(t));
    var upcoming = TT.partitionDays(t).upcoming.filter((d) => d.date);
    if (!upcoming.length) return cur;
    return upcoming.some((d) => TT.cmpMonth(TT.ymOf(d.date), cur) === 0)
      ? cur
      : TT.ymOf(upcoming[0].date);
  };

  /**
   * Removes all finished past days that hold zero bookings.
   * @param {!Object} t Timetable state.
   * @return {number} Count removed.
   */
  TT.removeEmptyPastDays = function (t) {
    var empty = TT.partitionDays(t).past.filter(
      (d) => !TT.isLiveOvernightPast(t, d) && TT.bookedOn(t, d) === 0,
    );
    if (!empty.length) return 0;
    TT.snapshot(t, "Removed " + A.plural(empty.length, "empty past day", "empty past days") + ".");
    var drop = {};
    empty.forEach((d) => (drop[d.date] = true));
    for (var i = t.days.length - 1; i >= 0; i--) {
      if (drop[t.days[i].date]) t.days.splice(i, 1);
    }
    return empty.length;
  };
})(window.App);
