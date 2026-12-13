/**
 * Booking and orphan accounting, booking-impact diffing, booked-slot
 * preservation, and multi-week copy/repeat operations for `A.tt`.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var TT = A.tt;
  var Rules = window.Rules;

  /**
   * Captures a one-level local undo snapshot before destructive or bulk edits.
   * @param {!Object} t Timetable state.
   * @param {string} label Plain message describing what changed.
   */
  TT.snapshot = function (t, label) {
    t.undo = {
      label: label,
      days: JSON.parse(JSON.stringify(t.days)),
      pat: Object.assign({}, t.pat),
      dayCutoff: t.dayCutoff,
      capacity: TT.capacity(t),
      removedIds: Object.assign({}, t.removedIds),
      activeDate: t.activeDate,
    };
  };

  /**
   * Restores the last local undo snapshot and repaints the timetable.
   * @param {!Object} t Timetable state.
   */
  TT.undoLast = function (t) {
    var u = t.undo;
    if (!u) return;
    t.days.splice(0, t.days.length);
    u.days.forEach((d) => t.days.push(d));
    Object.assign(t.pat, u.pat);
    t.dayCutoff = u.dayCutoff;
    t.f.slots.capacity = u.capacity;
    t.removedIds = Object.assign({}, u.removedIds);
    t.activeDate = u.activeDate;
    t.undo = null;
    t.paint();
  };

  /**
   * Counts bookings on a single slot.
   * @param {!Object} t Timetable state.
   * @param {!Object} d Day object.
   * @param {string} tm Slot string.
   * @return {number} Booking count.
   */
  TT.booked = function (t, d, tm) {
    return d.id ? t.taken[Rules.slotKey(d.id, tm)] || 0 : 0;
  };

  /**
   * Counts all bookings on a day.
   * @param {!Object} t Timetable state.
   * @param {!Object} d Day object.
   * @return {number} Booking count.
   */
  TT.bookedOn = function (t, d) {
    if (!d.id) return 0;
    var prefix = d.id + "|";
    return Object.keys(t.taken).reduce((n, k) => (k.indexOf(prefix) === 0 ? n + t.taken[k] : n), 0);
  };

  /**
   * Counts bookings on a day whose slot is currently switched off or removed.
   * @param {!Object} t Timetable state.
   * @param {!Object} d Day object.
   * @return {number} Orphaned bookings on this day.
   */
  TT.dayOrphans = function (t, d) {
    if (!d.id) return 0;
    var kept = {};
    d.times.forEach((tm) => (kept[Rules.slotKey(d.id, tm)] = true));
    var prefix = d.id + "|";
    return Object.keys(t.taken).reduce(
      (n, k) => (k.indexOf(prefix) === 0 && !kept[k] ? n + t.taken[k] : n),
      0,
    );
  };

  /**
   * Counts bookings whose day or time is no longer offered across the schedule.
   * @param {!Object} t Timetable state.
   * @return {number} Total orphaned booking count.
   */
  TT.orphans = function (t) {
    var kept = {};
    t.days.forEach(function (d) {
      if (!d.id) return;
      d.times.forEach((tm) => (kept[Rules.slotKey(d.id, tm)] = true));
    });
    return Object.keys(t.taken).reduce((n, k) => (kept[k] ? n : n + t.taken[k]), 0);
  };

  /**
   * Simulates the resulting slot list when copying `src` onto `dst`.
   * @param {!Object} t Timetable state.
   * @param {!Object} src Source day.
   * @param {?Object} dst Existing target day, or null.
   * @param {boolean} keepBooked Preserve booked slots on `dst`.
   * @return {{times: !Array<string>, overnightTimes: !Array<string>,
   *     orphaned: number, keptBooked: number}} Plan.
   */
  function simulateCopy(t, src, dst, keepBooked) {
    var spec = TT.offeredSpec(t, src);
    var off = (src._off || []).slice();
    var times = spec.times.filter((tm) => off.indexOf(tm) === -1);
    var overnightTimes = spec.overnightTimes.filter((tm) => times.indexOf(tm) !== -1);
    var orphaned = 0;
    var keptBooked = 0;
    if (dst?.id) {
      var prefix = dst.id + "|";
      Object.keys(t.taken).forEach(function (k) {
        if (k.indexOf(prefix) !== 0 || !t.taken[k]) return;
        var tm = k.slice(prefix.length);
        if (times.indexOf(tm) !== -1) return;
        if (keepBooked) {
          times.push(tm);
          if (Rules.isOvernightSlot(dst, tm) && overnightTimes.indexOf(tm) === -1) {
            overnightTimes.push(tm);
          }
          keptBooked += t.taken[k];
        } else {
          orphaned += t.taken[k];
        }
      });
    }
    return {
      times: times,
      overnightTimes: overnightTimes,
      orphaned: orphaned,
      keptBooked: keptBooked,
    };
  }

  /**
   * Computes exact per-target booking impact before copying `src` to `dates`.
   * @param {!Object} t Timetable state.
   * @param {!Object} src Source day.
   * @param {!Array<string>} dates Target ISO dates.
   * @param {boolean} keepBooked Whether booked slots will be preserved.
   * @return {{targets: !Array<!Object>, totalOrphaned: number, totalKept: number}}
   *     Impact breakdown.
   */
  TT.copyImpact = function (t, src, dates, keepBooked) {
    var today = TT.today(t);
    var totalOrphaned = 0;
    var totalKept = 0;
    var targets = [];
    dates.forEach(function (date) {
      if (!date || date === src.date || Rules.isPastDate(date, today)) return;
      var dst = t.days.find((d) => d.date === date) || null;
      var sim = simulateCopy(t, src, dst, keepBooked);
      totalOrphaned += sim.orphaned;
      totalKept += sim.keptBooked;
      targets.push({
        date: date,
        existing: !!dst,
        orphaned: sim.orphaned,
        keptBooked: sim.keptBooked,
      });
    });
    return { targets: targets, totalOrphaned: totalOrphaned, totalKept: totalKept };
  };

  /**
   * Applies `src`'s hours and off-slots to `dst`, optionally keeping booked slots.
   * @param {!Object} t Timetable state.
   * @param {!Object} src Source day.
   * @param {!Object} dst Target day, mutated in place.
   * @param {boolean} keepBooked Preserve booked slots on `dst`.
   */
  function applyDayConfig(t, src, dst, keepBooked) {
    var sim = simulateCopy(t, src, dst, keepBooked);
    delete dst._kept;
    delete dst._keptOvernight;
    delete dst._own;
    if (src._kept) {
      dst._kept = src._kept.slice();
      dst._keptOvernight = (src._keptOvernight || []).slice();
    } else if (src._own) {
      dst._own = Object.assign({}, src._own);
    }
    dst._off = (src._off || []).slice();
    if (sim.keptBooked > 0) {
      var offered = TT.offered(t, dst);
      if (sim.times.every((tm) => offered.indexOf(tm) !== -1)) {
        dst._off = offered.filter((tm) => sim.times.indexOf(tm) === -1);
        TT.settle(t, dst);
      } else {
        delete dst._own;
        dst._kept = sim.times.slice();
        dst._keptOvernight = sim.overnightTimes.slice();
        dst._off = [];
        dst.times = sim.times.slice();
        dst.overnightTimes = sim.overnightTimes.slice();
      }
      return;
    }
    TT.settle(t, dst);
  }

  /**
   * Finds or creates a target day at `date` and copies `src` onto it.
   * @param {!Object} t Timetable state.
   * @param {!Object} src Source day.
   * @param {string} date Target ISO date.
   * @param {boolean} keepBooked Preserve existing booked slots.
   */
  function stampTarget(t, src, date, keepBooked) {
    var dst = t.days.find((d) => d.date === date);
    if (!dst) {
      dst = { label: Rules.dayLabel(date), date: date, times: [], _off: [] };
      if (t.removedIds[date]) dst.id = t.removedIds[date];
      t.days.push(dst);
    }
    applyDayConfig(t, src, dst, keepBooked);
  }

  /**
   * Copies `src` configuration onto non-past `dates` with undo support.
   * @param {!Object} t Timetable state.
   * @param {!Object} src Source day.
   * @param {!Array<string>} dates Target ISO dates.
   * @param {boolean=} keepBooked Keep existing booked slots on target days.
   * @return {number} Count of days created or updated.
   */
  TT.copyToDates = function (t, src, dates, keepBooked) {
    var today = TT.today(t);
    var valid = dates.filter((dt) => dt && dt !== src.date && !Rules.isPastDate(dt, today));
    if (!valid.length) return 0;
    TT.snapshot(t, "Copied " + src.label + " to " + A.plural(valid.length, "day", "days") + ".");
    valid.forEach((date) => stampTarget(t, src, date, !!keepBooked));
    TT.sortDays(t);
    return valid.length;
  };

  /**
   * Computes the next `weeks` upcoming weekly target dates on `date`'s weekday.
   * @param {!Object} t Timetable state.
   * @param {string} date Starting ISO date.
   * @param {number} weeks Number of weeks (1..8).
   * @return {!Array<string>} Upcoming ISO dates.
   */
  TT.weeklyTargets = function (t, date, weeks) {
    var shift = Rules.weeksForward(date, TT.today(t));
    var out = [];
    for (var w = 0; w < weeks; w++) {
      var next = Rules.shiftDate(date, (shift + w) * Rules.WEEK_DAYS);
      if (next && next !== date) out.push(next);
    }
    return out;
  };

  /**
   * Repeats every upcoming day in `weekStart`'s week forward by `weeks` weeks.
   * @param {!Object} t Timetable state.
   * @param {string} weekStart Saturday ISO date of the template week.
   * @param {number} weeks Number of upcoming weeks to stamp.
   * @param {boolean} keepBooked Keep existing booked slots on target days.
   * @return {number} Total days created or updated.
   */
  TT.repeatWeek = function (t, weekStart, weeks, keepBooked) {
    var sourceDays = TT.partitionDays(t).upcoming.filter(
      (d) => d.date && TT.weekStartOf(d.date) === weekStart,
    );
    if (!sourceDays.length) return 0;
    var today = TT.today(t);
    var ops = [];
    for (var w = 1; w <= weeks; w++) {
      sourceDays.forEach(function (src) {
        var target = Rules.shiftDate(src.date, w * Rules.WEEK_DAYS);
        if (target && !Rules.isPastDate(target, today)) ops.push({ src: src, date: target });
      });
    }
    if (!ops.length) return 0;
    var label =
      "Repeated " +
      A.plural(sourceDays.length, "day", "days") +
      " across " +
      A.plural(weeks, "week", "weeks") +
      ".";
    TT.snapshot(t, label);
    ops.forEach((op) => stampTarget(t, op.src, op.date, keepBooked));
    TT.sortDays(t);
    return ops.length;
  };
})(window.App);
