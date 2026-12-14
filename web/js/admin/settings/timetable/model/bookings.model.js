/**
 * What each time holds for `A.tt`: bookings per time and per day, and the
 * bookings left on a time or day that is no longer offered.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var TT = A.tt;
  var Rules = window.Rules;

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
})(window.App);
