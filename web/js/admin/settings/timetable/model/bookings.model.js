/**
 * What each time holds for `A.tt`: bookings per time and per day, the
 * bookings left on a time or day that is no longer offered, and each time's
 * booking limit (its own, a pin kept above its bookings, or the default).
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

  /**
   * Gives a time's booking limit: its own, else its pin, else the default.
   * @param {!Object} t Timetable state.
   * @param {!Object} d Day object.
   * @param {string} tm Slot string.
   * @return {number} The limit.
   */
  TT.limitOf = function (t, d, tm) {
    return Rules.capacityOf(d, d._autoCap?.[tm] || TT.capacity(t), tm);
  };

  /**
   * Says whether a time has a limit of its own, set by hand or pinned.
   * @param {!Object} d Day object.
   * @param {string} tm Slot string.
   * @return {boolean} True when the time does not follow the default.
   */
  TT.hasOwnLimit = function (d, tm) {
    return !!(d.capacities?.[tm] || d._autoCap?.[tm]);
  };

  /**
   * Pins each time of an upcoming day that has more bookings than the default
   * and no limit set by hand, at its booked count. Other pins go.
   * @param {!Object} t Timetable state.
   * @param {!Object} d Day object, changed in place.
   */
  function repin(t, d) {
    var pins = {};
    var cap = TT.capacity(t);
    TT.offered(t, d).forEach(function (tm) {
      var n = TT.booked(t, d, tm);
      if (n > cap && !d.capacities?.[tm]) pins[tm] = n;
    });
    if (Object.keys(pins).length) d._autoCap = pins;
    else delete d._autoCap;
  }

  /**
   * Sets the default limit and recomputes the pins of every upcoming day, so
   * no time ends up below its bookings and limits set by hand stay as they are.
   * @param {!Object} t Timetable state.
   * @param {number} n The new default.
   */
  TT.setDefault = function (t, n) {
    t.f.slots.capacity = n;
    t.days.forEach((d) => (TT.isPastEntry(t, d) ? null : repin(t, d)));
  };

  /**
   * Counts the times pinned above the default.
   * @param {!Object} t Timetable state.
   * @return {number} Pinned times.
   */
  TT.pinCount = function (t) {
    return t.days.reduce((n, d) => n + Object.keys(d._autoCap || {}).length, 0);
  };

  /**
   * Gives times their own limit, set by hand. Their pins go.
   * @param {!Object} d Day object, changed in place.
   * @param {!Array<string>} times Slot strings.
   * @param {number} n The limit.
   */
  TT.setLimits = function (d, times, n) {
    d.capacities = Object.assign({}, d.capacities);
    times.forEach(function (tm) {
      d.capacities[tm] = n;
      if (d._autoCap) delete d._autoCap[tm];
    });
  };

  /**
   * Lists the times that can go back to the default: they have a limit set by
   * hand, and the default holds their bookings.
   * @param {!Object} t Timetable state.
   * @param {!Object} d Day object.
   * @param {!Array<string>} times Slot strings.
   * @return {!Array<string>} The times Use default would change.
   */
  TT.defaultable = function (t, d, times) {
    return times.filter((tm) => d.capacities?.[tm] && TT.capacity(t) >= TT.booked(t, d, tm));
  };

  /**
   * Puts times back on the default, removing their own limits.
   * @param {!Object} d Day object, changed in place.
   * @param {!Array<string>} times Slot strings from `TT.defaultable`.
   */
  TT.useDefault = function (d, times) {
    var caps = Object.assign({}, d.capacities);
    times.forEach((tm) => delete caps[tm]);
    if (Object.keys(caps).length) d.capacities = caps;
    else delete d.capacities;
  };

  /**
   * Gives the limits a day saves (pins included) for its offered times, in
   * their order, or null when every time follows the default.
   * @param {!Object} d Day object.
   * @return {?Object<string, number>} Limits by slot string, or null.
   */
  TT.savedLimits = function (d) {
    var out = null;
    d.times.forEach(function (tm) {
      var n = d.capacities?.[tm] || d._autoCap?.[tm];
      if (n) (out = out || {})[tm] = n;
    });
    return out;
  };

  /**
   * Gives a day's own limits as sorted `time=limit` entries for its offered
   * times, the form the server compares a past day in.
   * @param {!Object} d Day object.
   * @return {!Array<string>} Sorted entries.
   */
  TT.limitEntries = function (d) {
    var caps = d.capacities || {};
    return Object.keys(caps)
      .filter((tm) => d.times.indexOf(tm) !== -1)
      .sort()
      .map((tm) => tm + "=" + caps[tm]);
  };

  /**
   * Counts limits set on a time that is switched off or no longer offered,
   * which a save drops.
   * @param {!Object} t Timetable state.
   * @return {number} Limits that match no time.
   */
  TT.staleLimits = function (t) {
    return t.days.reduce(
      (n, d) =>
        n + Object.keys(d.capacities || {}).filter((tm) => d.times.indexOf(tm) === -1).length,
      0,
    );
  };
})(window.App);
