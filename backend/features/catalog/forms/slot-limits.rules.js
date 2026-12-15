/** The booking limits of a timetable: the default per time and each time's own limit. */

var SlotLimitsRules = (function () {
  var AE = ApiError;

  /** The most bookings one time may take, for the default and for each time. */
  var MAX_CAPACITY_ = 50;

  /**
   * Cleans the default bookings per time: a whole number from 1 to 50, and 1
   * when it is missing or below 1.
   *
   * @param {*} raw The default as saved.
   * @return {number} The cleaned default.
   */
  function cleanDefault_(raw) {
    var capacity = parseInt(raw, 10);
    return capacity >= 1 ? Math.min(MAX_CAPACITY_, capacity) : 1;
  }

  /**
   * Cleans a day's per-time booking limits: a time the day does not offer is
   * dropped, and the map is kept in the order of `times`.
   *
   * @param {*} raw The `{time: limit}` map as saved, or nothing.
   * @param {!Array<string>} times Cleaned times of the day.
   * @param {string} label The day's name, for the error message.
   * @return {?Object<string, number>} The cleaned map, or null when empty.
   * @throws {ApiError} `bad_slots` when the map or a limit is not valid.
   */
  function cleanCapacities_(raw, times, label) {
    if (raw === undefined || raw === null) return null;
    if (typeof raw !== "object" || Array.isArray(raw)) {
      AE.fail("bad_slots", '"' + label + '" has bookings per time in the wrong shape.');
    }
    var byTime = Object.create(null);
    Object.keys(raw).forEach((key) => {
      var t = String(key).replace(/\s+/g, " ").trim();
      if (times.indexOf(t) === -1) return;
      var n = raw[key];
      if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > MAX_CAPACITY_) {
        AE.fail(
          "bad_slots",
          '"' + label + '" ' + t + " takes 1 to " + MAX_CAPACITY_ + " bookings.",
        );
      }
      byTime[t] = n;
    });
    var out = {};
    times.forEach((t) => {
      if (byTime[t] !== undefined) out[t] = byTime[t];
    });
    return Object.keys(out).length ? out : null;
  }

  /**
   * Lists a day's per-time limits as sorted `time=limit` entries, keeping
   * only times the day offers, so two maps compare by content whatever their
   * key order (a stored map may come back reordered) and a missing map is
   * the same as an empty one.
   *
   * @param {!Object} day Day with `times` and optional `capacities`.
   * @return {!Array<string>} Sorted entries.
   */
  function capacityEntries_(day) {
    var map = day.capacities && typeof day.capacities === "object" ? day.capacities : {};
    var times = day.times || [];
    return Object.keys(map)
      .filter((t) => times.indexOf(t) !== -1)
      .sort()
      .map((t) => t + "=" + map[t]);
  }

  return {
    cleanDefault: cleanDefault_,
    cleanCapacities: cleanCapacities_,
    capacityEntries: capacityEntries_,
  };
})();
