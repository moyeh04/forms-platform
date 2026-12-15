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
   * Gives a copied day the source's limits set by hand for the times it now
   * offers, each at least its bookings on the target, and pins its other
   * times that hold more bookings than the default.
   * @param {!Object} t Timetable state.
   * @param {!Object} src Source day.
   * @param {!Object} dst Target day, changed in place.
   */
  TT.copyLimits = function (t, src, dst) {
    var caps = {};
    dst.times.forEach(function (tm) {
      var n = src.capacities?.[tm];
      if (n) caps[tm] = Math.max(n, TT.booked(t, dst, tm));
    });
    if (Object.keys(caps).length) dst.capacities = caps;
    else delete dst.capacities;
    repin(t, dst);
  };

  /**
   * Counts the times of a copy whose bookings on the target are above the
   * limit the copy brings, so they keep a limit at their bookings.
   * @param {!Object} t Timetable state.
   * @param {!Object} src Source day.
   * @param {?Object} dst Existing target day, or null.
   * @param {!Array<string>} times The times the target will offer.
   * @return {number} Times raised.
   */
  TT.raisedOnCopy = function (t, src, dst, times) {
    if (!dst) return 0;
    var cap = TT.capacity(t);
    return times.filter((tm) => TT.booked(t, dst, tm) > (src.capacities?.[tm] || cap)).length;
  };

  /**
   * Adds up the limits of every offered time: the most bookings the days
   * can take.
   * @param {!Object} t Timetable state.
   * @param {!Array<!Object>} list Days.
   * @return {number} Bookings at most.
   */
  TT.maxBookings = function (t, list) {
    return list.reduce((n, d) => d.times.reduce((m, tm) => m + TT.limitOf(t, d, tm), n), 0);
  };

  /**
   * Counts the offered times whose limit is not the default's value.
   * @param {!Object} t Timetable state.
   * @param {!Array<!Object>} list Days.
   * @return {number} Times that differ.
   */
  TT.differCount = function (t, list) {
    var cap = TT.capacity(t);
    return list.reduce(
      (n, d) => n + d.times.filter((tm) => TT.limitOf(t, d, tm) !== cap).length,
      0,
    );
  };

  /**
   * Counts the switched-on times pinned above the default. A switched-off
   * time keeps its pin for when it is switched back on.
   * @param {!Object} t Timetable state.
   * @return {number} Pinned times.
   */
  TT.pinCount = function (t) {
    return t.days.reduce(
      (n, d) => n + Object.keys(d._autoCap || {}).filter((tm) => d.times.indexOf(tm) !== -1).length,
      0,
    );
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
   * Finds the time with the most bookings: the lowest limit the times can
   * take together.
   * @param {!Object} t Timetable state.
   * @param {!Object} d Day object.
   * @param {!Array<string>} times Slot strings.
   * @return {{n: number, tm: string}} The bookings and the time.
   */
  TT.floorOf = function (t, d, times) {
    return times.reduce(
      function (best, tm) {
        var n = TT.booked(t, d, tm);
        return n > best.n ? { n: n, tm: tm } : best;
      },
      { n: 0, tm: "" },
    );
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
   * Counts the limits a save drops: those on a switched-off time (`off`) and
   * those on a time the day's hours no longer give (`gone`).
   * @param {!Object} t Timetable state.
   * @return {{off: number, gone: number}} Limits that match no saved time.
   */
  TT.staleLimits = function (t) {
    var out = { off: 0, gone: 0 };
    t.days.forEach(function (d) {
      var offered = TT.offered(t, d);
      Object.keys(d.capacities || {}).forEach(function (tm) {
        if (d.times.indexOf(tm) !== -1) return;
        if (offered.indexOf(tm) !== -1) out.off++;
        else out.gone++;
      });
    });
    return out;
  };
})(window.App);
