/**
 * Core timetable state, 24-hour slot generation, past partitioning, validation,
 * and serialization shared across timetable modules as `A.tt`.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var Rules = window.Rules;
  var TT = {};
  A.tt = TT;

  /** General hours for a timetable that has none yet. */
  var DEFAULT_PATTERN = { start: "12:30", end: "15:30", length: 20, gap: 5 };

  /** Bounds for capacity and slot duration/break inputs. */
  TT.CAPACITY = { MIN: 1, MAX: 50 };
  TT.MINUTES = { LENGTH: { MIN: 5, MAX: 240 }, GAP: { MIN: 0, MAX: 120 } };

  /**
   * Returns the bookings-per-slot capacity.
   * @param {!Object} t Timetable state.
   * @return {number} Capacity, at least 1.
   */
  TT.capacity = function (t) {
    return t.f.slots.capacity || TT.CAPACITY.MIN;
  };

  /**
   * Builds slot-generator options for general hours or a day's custom hours.
   * @param {!Object} t Timetable state.
   * @param {?Object=} own Optional per-day hours override.
   * @return {!Object} Options for `Rules.generateDaySlots`.
   */
  TT.genOpts = function (t, own) {
    return Object.assign({}, t.pat, own || {}, { dayCutoff: t.dayCutoff });
  };

  /**
   * Formats a slot string according to the admin's active preview mode.
   * @param {!Object} t Timetable state.
   * @param {string} tm Canonical 24-hour slot string.
   * @return {string} Display label.
   */
  TT.displaySlot = function (t, tm) {
    return Rules.formatSlot(tm, { display: t.display });
  };

  /**
   * Formats a single clock string (`"22:00"`) in the active preview mode.
   * @param {!Object} t Timetable state.
   * @param {string} hhmm 24-hour clock string.
   * @return {string} Formatted clock text.
   */
  TT.displayClock = function (t, hhmm) {
    return t.display === "24h" ? hhmm : Rules.formatClock(hhmm) || hhmm;
  };

  /**
   * Returns all offered slots and their explicit overnight markers for a day.
   * @param {!Object} t Timetable state.
   * @param {!Object} d Day object.
   * @return {{times: !Array<string>, overnightTimes: !Array<string>}} Offered
   *     slots and post-midnight subset.
   */
  TT.offeredSpec = function (t, d) {
    if (d._kept) {
      return { times: d._kept, overnightTimes: d._keptOvernight || [] };
    }
    return Rules.generateDaySlots(TT.genOpts(t, d._own));
  };

  /**
   * Returns all offered slots for a day (both active and switched-off).
   * @param {!Object} t Timetable state.
   * @param {!Object} d Day object.
   * @return {!Array<string>} Offered slot strings.
   */
  TT.offered = function (t, d) {
    return TT.offeredSpec(t, d).times;
  };

  /**
   * Updates `d.times` and `d.overnightTimes` from offered slots minus `d._off`.
   * @param {!Object} t Timetable state.
   * @param {!Object} d Day object, mutated in place.
   */
  TT.settle = function (t, d) {
    var spec = TT.offeredSpec(t, d);
    var offered = spec.times;
    d._off = (d._off || []).filter((tm) => offered.indexOf(tm) !== -1);
    d.times = offered.filter((tm) => d._off.indexOf(tm) === -1);
    d.overnightTimes = spec.overnightTimes.filter((tm) => d.times.indexOf(tm) !== -1);
  };

  /**
   * Reconstructs editor state (`_own`, `_off`, `_kept`) for a loaded day.
   * @param {!Object} t Timetable state.
   * @param {{times: !Array<string>, overnightTimes: !Array<string>}} allSpec
   *     General-hours generated slot spec.
   * @param {!Object} d Day object, mutated in place.
   */
  function readDay(t, allSpec, d) {
    d._off = [];
    var storedOver = Array.isArray(d.overnightTimes) ? d.overnightTimes : null;
    if (d.hours?.start && d.hours?.end) {
      d._own = Object.assign({}, d.hours);
      var ownSpec = Rules.generateDaySlots(TT.genOpts(t, d._own));
      if (d.times.every((tm) => ownSpec.times.indexOf(tm) !== -1)) {
        d._off = ownSpec.times.filter((tm) => d.times.indexOf(tm) === -1);
        d.overnightTimes = (storedOver || ownSpec.overnightTimes).filter(
          (tm) => d.times.indexOf(tm) !== -1,
        );
      } else {
        delete d._own;
        d._kept = d.times.slice();
        d._keptOvernight = (storedOver || []).slice();
      }
    } else if (d.times.every((tm) => allSpec.times.indexOf(tm) !== -1)) {
      d._off = allSpec.times.filter((tm) => d.times.indexOf(tm) === -1);
      d.overnightTimes = (storedOver || allSpec.overnightTimes).filter(
        (tm) => d.times.indexOf(tm) !== -1,
      );
    } else {
      d._kept = d.times.slice();
      d._keptOvernight = (storedOver || []).slice();
    }
    if (d.capacities) d.capacities = Object.assign({}, d.capacities);
    d._named = !!d.label && d.label !== Rules.dayLabel(d.date);
  }

  /**
   * Counts active slots across a list of days (defaults to all days).
   * @param {!Object} t Timetable state.
   * @param {!Array<!Object>=} list Optional subset of days.
   * @return {number} Total slot count.
   */
  TT.slotCount = function (t, list) {
    return (list || t.days).reduce((n, d) => n + d.times.length, 0);
  };

  /**
   * Single client/server rule for whether a day is past and read-only.
   * @param {!Object} t Timetable state.
   * @param {!Object} d Day object.
   * @return {boolean} True when the day's date is strictly before today.
   */
  TT.isPastEntry = function (t, d) {
    return !!d.date && Rules.isPastDate(d.date, TT.today(t));
  };

  /**
   * Says whether a past day still has live post-midnight slots running today.
   * @param {!Object} t Timetable state.
   * @param {!Object} d Day object.
   * @return {boolean} True when past-dated yet still active overnight.
   */
  TT.isLiveOvernightPast = function (t, d) {
    return TT.isPastEntry(t, d) && d.times.length > 0 && !Rules.isPastDay(d, TT.now(t));
  };

  /**
   * Splits `t.days` into `{upcoming, past}` arrays in chronological order.
   * @param {!Object} t Timetable state.
   * @return {{upcoming: !Array<!Object>, past: !Array<!Object>}} Partitioned days.
   */
  TT.partitionDays = function (t) {
    var upcoming = [];
    var past = [];
    t.days.forEach((d) => (TT.isPastEntry(t, d) ? past.push(d) : upcoming.push(d)));
    return { upcoming: upcoming, past: past };
  };

  /**
   * Gives the folded summary line of the Timetable panel.
   * @param {!Object} t Timetable state.
   * @return {string} Summary text.
   */
  TT.summary = function (t) {
    if (!t.days.length) return "No days yet";
    var differ = TT.differCount(t, t.days);
    return (
      A.plural(t.days.length, "day", "days") +
      " · " +
      A.plural(TT.slotCount(t), "slot", "slots") +
      " · " +
      A.plural(TT.capacity(t), "booking", "bookings") +
      " per slot" +
      (differ ? " · " + A.plural(differ, "time differs", "times differ") : "")
    );
  };

  /**
   * Returns the first validation error that blocks saving, or ''.
   * @param {!Object} t Timetable state.
   * @return {string} Error message, or ''.
   */
  TT.problem = function (t) {
    var errKeys = Object.keys(t.inputErrors);
    if (errKeys.length) return t.inputErrors[errKeys[0]];
    if (t.days.some((d) => !String(d.label || "").trim())) return "Give every day a name.";
    var badPast = t.days.find((d) => TT.isPastEntry(t, d) && !TT.matchesSavedPast(t, d));
    if (badPast) return '"' + badPast.label + '" cannot be set to a past date.';
    var empty = t.days.find((d) => !TT.isPastEntry(t, d) && !d.times.length);
    return empty ? '"' + empty.label + '" has no time slots.' : "";
  };

  /**
   * Serializes the timetable into the canonical 24-hour backend shape.
   * @param {!Object} t Timetable state.
   * @return {!Object} Payload for `form.slots`.
   */
  TT.slots = function (t) {
    var pat = t.pat;
    return {
      format: "24h",
      dayCutoff: t.dayCutoff,
      capacity: TT.capacity(t),
      pattern: { start: pat.start, end: pat.end, length: pat.length, gap: pat.gap },
      days: t.days.map(function (d) {
        var row = { id: d.id, label: d.label, date: d.date, times: d.times.slice() };
        if (d.overnightTimes?.length) row.overnightTimes = d.overnightTimes.slice();
        if (d._own) row.hours = Object.assign({}, d._own);
        var limits = TT.savedLimits(d);
        if (limits) row.capacities = limits;
        return row;
      }),
    };
  };

  /**
   * Initializes timetable state from a form.
   * @param {!Object} f Form object, mutated in place.
   * @param {?Object=} taken Booking counts by `day|time`.
   * @param {?Object=} opts Optional `{today, clockNow}` from the server.
   * @return {!Object} Timetable state object.
   */
  TT.read = function (f, taken, opts) {
    f.slots = f.slots || { days: [], capacity: TT.CAPACITY.MIN };
    f.slots.pattern = Object.assign({}, DEFAULT_PATTERN, f.slots.pattern || {});
    var t = {
      f: f,
      pat: f.slots.pattern,
      days: f.slots.days,
      taken: taken || {},
      display: "12h",
      dayCutoff:
        f.slots.dayCutoff !== undefined
          ? Rules.normalizeCutoff(f.slots.dayCutoff)
          : Rules.DEFAULT_DAY_CUTOFF,
      serverToday: opts?.today || "",
      serverClock: opts?.clockNow || "",
      removedIds: {},
      savedPast: {},
      inputErrors: {},
      filter: "all",
      undo: null,
      repeatWeek: null,
      activeDate: "",
      rulesOpen: true,
      limitMode: "onoff",
      pick: { d: null, times: [] },
    };
    var allSpec = Rules.generateDaySlots(TT.genOpts(t));
    t.days.forEach(function (d) {
      readDay(t, allSpec, d);
      if (TT.isPastEntry(t, d)) {
        t.savedPast[d.date] = TT.pastSnapshot(d);
      }
    });
    TT.sortDays(t);
    var parts = TT.partitionDays(t);
    t.rulesOpen = parts.upcoming.length === 0;
    t.activeDate = parts.upcoming[0]?.date || "";
    return t;
  };
})(window.App);
