/** The slots of a reservation form: cleaned, labelled and counted. */

var SlotsRules = (function () {
  /** The length of a slot, in minutes, when the pattern does not say. */
  var DEFAULT_SLOT_MINUTES_ = 20;

  /** Bounds for capacity, slot length, and break minutes. */
  var MAX_CAPACITY_ = 50;
  var MAX_LENGTH_ = 240;
  var MAX_GAP_ = 120;

  /** What a canonical 24-hour slot time range looks like. */
  var RANGE_24H_ = /^(\d{1,2}:\d{2}) - (\d{1,2}:\d{2})$/;

  /** What a date of a day looks like. */
  var ISO_DATE_ = /^\d{4}-\d{2}-\d{2}$/;

  /**
   * Says whether a string is a valid HH:MM clock time below 24:00 (or 24:00
   * when `allowMidnightEnd` is true).
   *
   * @param {*} raw Clock value.
   * @param {boolean} allowMidnightEnd Allow `24:00` as an end marker.
   * @return {boolean} True when valid.
   */
  function validClock_(raw, allowMidnightEnd) {
    var mins = Rules.toMinutes(raw);
    if (Number.isNaN(mins)) return false;
    return allowMidnightEnd ? mins <= Rules.MINUTES_PER_DAY : mins < Rules.MINUTES_PER_DAY;
  }

  /**
   * Cleans and validates the canonical 24-hour times of a day: spaces made
   * single, empty and repeated times dropped, pipe characters and malformed
   * ranges refused on every save.
   *
   * @param {?Array<*>} times The times as typed.
   * @return {!Array<string>} The cleaned canonical 24h times.
   * @throws {ApiError} `bad_slots` when a slot string is malformed.
   */
  function cleanTimes_(times) {
    var out = [];
    (times || []).forEach(function (raw) {
      var t = String(raw).replace(/\s+/g, " ").trim();
      if (!t) return;
      if (t.indexOf("|") !== -1) ApiError.fail("bad_slots", "A time slot cannot contain '|'.");
      var m = RANGE_24H_.exec(t);
      if (
        !m ||
        !validClock_(m[1], false) ||
        !validClock_(m[2], true) ||
        Rules.toMinutes(m[1]) === Rules.toMinutes(m[2])
      ) {
        ApiError.fail("bad_slots", '"' + t + '" is not a valid 24-hour time slot.');
      }
      if (out.indexOf(t) === -1) out.push(t);
    });
    return out;
  }

  /**
   * Cleans optional per-day post-midnight slot markers, keeping only slots
   * present in `times`.
   *
   * @param {?Array<*>} raw Raw overnight slot strings.
   * @param {!Array<string>} times Cleaned times of the day.
   * @return {!Array<string>} Validated overnight slot strings.
   */
  function cleanOvernight_(raw, times) {
    if (!Array.isArray(raw) || !raw.length) return [];
    var out = [];
    raw.forEach(function (item) {
      var t = String(item).replace(/\s+/g, " ").trim();
      if (times.indexOf(t) !== -1 && out.indexOf(t) === -1) out.push(t);
    });
    return out;
  }

  /**
   * Cleans optional per-day custom hours.
   *
   * @param {?Object} h The hours object as saved.
   * @return {?Object} Cleaned hours, or null when invalid.
   */
  function cleanHours_(h) {
    if (!h || !validClock_(h.start, false) || !validClock_(h.end, true)) return null;
    var out = { start: String(h.start).trim(), end: String(h.end).trim() };
    var len = parseInt(h.length, 10);
    if (len >= 1) out.length = Math.min(MAX_LENGTH_, len);
    if (h.gap !== undefined && h.gap !== null && h.gap !== "") {
      var gap = parseInt(h.gap, 10);
      if (gap >= 0) out.gap = Math.min(MAX_GAP_, gap);
    }
    return out;
  }

  /**
   * Compares two string arrays for exact positional equality.
   *
   * @param {!Array<string>} a First list.
   * @param {!Array<string>} b Second list.
   * @return {boolean} True when identical.
   */
  function sameList_(a, b) {
    if (a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }

  /**
   * Checks whether a saved historical past day matches the incoming day so
   * existing past days survive saves without allowing new or mutated past days.
   *
   * @param {?Object} prev Previously saved day, or null.
   * @param {!Object} next Cleaned incoming day.
   * @return {boolean} True when identical in id, date, times, overnightTimes,
   *     and custom hours.
   */
  function samePastDay_(prev, next) {
    if (!prev || prev.id !== next.id || prev.date !== next.date) return false;
    if (!sameList_(prev.times || [], next.times)) return false;
    if (!sameList_(prev.overnightTimes || [], next.overnightTimes || [])) return false;
    var a = prev.hours ? cleanHours_(prev.hours) : null;
    var b = next.hours || null;
    return JSON.stringify(a) === JSON.stringify(b);
  }

  /**
   * Cleans one day of the timetable and gives it an id no other day has.
   *
   * @param {!Object} d The day as typed.
   * @param {!Object} ctx Normalization context (`seenIds`, `seenDates`,
   *     `existingById`, `existingByDate`, `today`).
   * @return {!Object} The cleaned day.
   * @throws {ApiError} `bad_slots` for an invalid, duplicate, or new past day.
   */
  function cleanDay_(d, ctx) {
    var label = String(d.label || "").trim();
    if (!label)
      ApiError.fail("bad_slots", 'Every day needs a name, for example "Week 11 - Sunday".');
    var id = Text.slugify(d.id || label);
    var base = id;
    var n = 2;
    while (ctx.seenIds[id]) id = base + "-" + n++;
    ctx.seenIds[id] = true;
    var date = String(d.date || "").trim();
    if (!ISO_DATE_.test(date) || Rules.shiftDate(date, 0) !== date)
      ApiError.fail("bad_slots", '"' + label + '" needs a valid date like 2027-11-14.');
    if (ctx.seenDates[date])
      ApiError.fail("bad_slots", 'Duplicate date "' + date + '" is not allowed.');
    ctx.seenDates[date] = true;
    var times = cleanTimes_(d.times);
    if (!times.length) ApiError.fail("bad_slots", '"' + label + '" has no time slots.');
    var day = { id: id, label: label, date: date, times: times };
    var overnightTimes = cleanOvernight_(d.overnightTimes, times);
    if (overnightTimes.length) day.overnightTimes = overnightTimes;
    var hours = cleanHours_(d.hours);
    if (hours) day.hours = hours;
    if (Rules.isPastDate(date, ctx.today)) {
      var byId = ctx.existingById[id] || null;
      var byDate = ctx.existingByDate[date] || null;
      if (!byId || byId !== byDate || !samePastDay_(byId, day)) {
        ApiError.fail("bad_slots", '"' + label + '" cannot be set to a past date.');
      }
    }
    return day;
  }

  /**
   * Cleans the pattern the timetable was made with.
   *
   * @param {?Object} p The pattern as saved.
   * @return {?Object} The pattern, or null when it has no valid start and end.
   */
  function cleanPattern_(p) {
    if (!p || !validClock_(p.start, false) || !validClock_(p.end, true)) return null;
    var len = parseInt(p.length, 10) || DEFAULT_SLOT_MINUTES_;
    var gap = parseInt(p.gap, 10) || 0;
    return {
      start: String(p.start).trim(),
      end: String(p.end).trim(),
      length: Math.max(1, Math.min(MAX_LENGTH_, len)),
      gap: Math.max(0, Math.min(MAX_GAP_, gap)),
    };
  }

  /**
   * Cleans the slot configuration an admin saves. Always persists canonical
   * 24-hour storage (`format: "24h"`).
   *
   * @param {?Object} slots The days, capacity and pattern as saved.
   * @param {?Object=} existingSlots Previously saved `form.slots` for
   *     grandfathering untouched historical past days.
   * @return {!Object} The cleaned configuration.
   * @throws {ApiError} `bad_slots` for a day that is not right.
   */
  function normalizeSlots_(slots, existingSlots) {
    var capacity = parseInt(slots?.capacity, 10);
    capacity = capacity >= 1 ? Math.min(MAX_CAPACITY_, capacity) : 1;
    var existingById = {};
    var existingByDate = {};
    (existingSlots?.days || []).forEach(function (d) {
      if (d.id) existingById[d.id] = d;
      if (d.date) existingByDate[d.date] = d;
    });
    var ctx = {
      seenIds: {},
      seenDates: {},
      existingById: existingById,
      existingByDate: existingByDate,
      today: Time.todayIso(),
    };
    var result = {
      days: (slots?.days || []).map(function (d) {
        return cleanDay_(d, ctx);
      }),
      capacity: capacity,
      format: "24h",
    };
    var pattern = cleanPattern_(slots?.pattern);
    if (pattern) result.pattern = pattern;
    if (slots?.dayCutoff !== undefined && slots?.dayCutoff !== null && slots?.dayCutoff !== "") {
      result.dayCutoff = Rules.normalizeCutoff(slots.dayCutoff);
    }
    return result;
  }

  /**
   * Counts the bookings of each slot. No personal data.
   *
   * @param {!Object} form The form.
   * @return {!Object<string, number>} The count by `day|time` key.
   */
  function slotAvailability_(form) {
    return ResponsesRepository.readSlotCounts(form);
  }

  /**
   * Splits a slot key into its day and time.
   *
   * @param {!Object} form The form.
   * @param {*} key The key, `day|time`.
   * @return {{dayId: string, time: string, day: ?Object}} The parts, with
   *     the day of the form or null when it is gone.
   */
  function slotParts_(form, key) {
    var parts = String(key).split("|");
    var day = (form.slots?.days || []).find(function (d) {
      return d.id === parts[0];
    });
    return {
      dayId: parts[0],
      time: parts.slice(1).join("|"),
      day: day || null,
    };
  }

  return {
    slotParts: slotParts_,
    slotAvailability: slotAvailability_,
    normalizeSlots: normalizeSlots_,
  };
})();
