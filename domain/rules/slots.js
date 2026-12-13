/**
 * Reservation slot semantics: slot keys, remaining capacity, explicit
 * overnight start offsets, effective-date display labels, past checks, and
 * choice validation. Every slot is canonical 24-hour internally.
 */
(function (root) {
  "use strict";

  var node = typeof module === "object" && module.exports;
  var T = node ? require("./slot-time.js") : root.RulesSlotTime;
  var MINUTES_PER_DAY = T.MINUTES_PER_DAY;
  var MS_PER_SECOND = 1000;
  var MS_PER_DAY = MINUTES_PER_DAY * 60 * MS_PER_SECOND;
  var SLOT_START = /^\s*(\d{1,2}):(\d{2})/;

  /**
   * Builds a `day|time` slot key.
   * @param {string} dayId Day id.
   * @param {string} time Slot time.
   * @return {string} Slot key.
   */
  function slotKey(dayId, time) {
    return dayId + "|" + time;
  }

  /**
   * Returns remaining capacity for a slot, never below 0.
   * @param {!Object} form The form.
   * @param {?Object<string, number>} counts Bookings by slot key.
   * @param {string} key Slot key.
   * @return {number} Remaining room.
   */
  function slotRoom(form, counts, key) {
    return Math.max(0, (form.slots?.capacity || 1) - ((counts || {})[key] || 0));
  }

  /**
   * Parses one 24-hour slot's start minute, adding 1440 when marked overnight.
   * @param {string} time Canonical 24-hour slot string.
   * @param {boolean} overnight True when the slot belongs to the next date.
   * @return {number} Start minute after day 00:00, or NaN.
   */
  function parseSlotStart(time, overnight) {
    var m = SLOT_START.exec(String(time || ""));
    if (!m) return NaN;
    var mins = T.toMinutes(m[1] + ":" + m[2]);
    if (Number.isNaN(mins) || mins >= MINUTES_PER_DAY) return NaN;
    return overnight ? mins + MINUTES_PER_DAY : mins;
  }

  /**
   * Says whether a slot was stored as post-midnight (next calendar day).
   * @param {?Object} day Day object with optional `overnightTimes`.
   * @param {string} time Slot string.
   * @return {boolean} True when explicitly marked overnight.
   */
  function isOvernightSlot(day, time) {
    return !!day && Array.isArray(day.overnightTimes) && day.overnightTimes.indexOf(time) !== -1;
  }

  /**
   * Gives each slot's start minute after day 00:00 (overnight >= 1440).
   * @param {!Array<string>} times Day's canonical 24h slots.
   * @param {?Array<string>=} overnightTimes Stored post-midnight slot strings.
   * @return {!Array<number>} Start minutes, NaN for unparseable strings.
   */
  function slotStarts(times, overnightTimes) {
    var list = Array.isArray(overnightTimes) ? overnightTimes : [];
    return (times || []).map(function (time) {
      return parseSlotStart(time, list.indexOf(time) !== -1);
    });
  }

  /**
   * Computes the calendar ISO date on which a slot actually occurs.
   * @param {?Object} day Day object (`{date, overnightTimes}`) or viewer row.
   * @param {string} time Slot string.
   * @return {string} Effective ISO date, or ''.
   */
  function effectiveSlotDate(day, time) {
    if (!day) return "";
    if (day.overnight && day.effectiveDate) return String(day.effectiveDate);
    if (!day.date) return "";
    return isOvernightSlot(day, time) ? T.shiftDate(day.date, 1) : String(day.date);
  }

  /**
   * Formats a slot in AM/PM and appends its calendar date when post-midnight.
   * @param {?Object} day Day object or viewer row (`{effectiveDate, overnight}`).
   * @param {string} time Stored 24-hour slot string.
   * @param {?Object=} opts Optional `{display: '12h' | '24h'}`.
   * @return {string} Formatted slot label.
   */
  function formatSlotLabel(day, time, opts) {
    var text = T.formatSlot(time, opts);
    var nextDate =
      day && (day.overnight || isOvernightSlot(day, time)) ? effectiveSlotDate(day, time) : "";
    return nextDate ? text + " (" + nextDate + ")" : text;
  }

  /**
   * Says whether a slot or whole day is past (including explicit overnight).
   * @param {!Object} day Day object with `date`, `times`, and optional
   *     `overnightTimes`.
   * @param {?string} time Slot string, or null to check the whole day.
   * @param {{date: string, time: string}} now Current date and 24h time.
   * @return {boolean} True when past (or unmatched slot).
   */
  function isPastSlot(day, time, now) {
    var times = day.times || [];
    if (!times.length) return true;
    var dDay = T.utcDate(day.date, 0);
    var dNow = T.utcDate(now.date, 0);
    if (!dDay || !dNow) return false;
    var diff = Math.round((dNow.getTime() - dDay.getTime()) / MS_PER_DAY);
    if (diff < 0 || diff > 1) return diff > 1;
    var offset = diff * MINUTES_PER_DAY + T.toMinutes(now.time);
    if (time === null) {
      return times.every(function (tm) {
        var at = parseSlotStart(tm, isOvernightSlot(day, tm));
        return Number.isNaN(at) || at <= offset;
      });
    }
    if (times.indexOf(time) === -1) return true;
    var at = parseSlotStart(time, isOvernightSlot(day, time));
    return Number.isNaN(at) || at <= offset;
  }

  /**
   * Says whether every slot of a day is past.
   * @param {!Object} day Day object with `date`, `times`, and optional
   *     `overnightTimes`.
   * @param {{date: string, time: string}} now Current date and 24h time.
   * @return {boolean} True when no slot remains.
   */
  function isPastDay(day, now) {
    return isPastSlot(day, null, now);
  }

  /**
   * Checks a chosen slot against the days and times of the form.
   * @param {!Object} field Slot field.
   * @param {*} raw Choice as `{day, time}`.
   * @param {{form: (!Object|undefined)}} ctx Form context.
   * @return {!Object} `{ok: true, value}` or `{ok: false, error}`.
   */
  function validateSlot(field, raw, ctx) {
    var pick = raw || {};
    if (!pick.day || !pick.time) {
      return field.required === false
        ? { ok: true, value: null }
        : { ok: false, error: "required" };
    }
    var ok = (ctx.form?.slots?.days || []).some(
      (d) => d.id === pick.day && (d.times || []).indexOf(pick.time) !== -1,
    );
    return ok
      ? { ok: true, value: { day: pick.day, time: pick.time } }
      : { ok: false, error: "invalid_slot" };
  }

  var api = {
    slotKey,
    slotRoom,
    slotStarts,
    isOvernightSlot,
    effectiveSlotDate,
    formatSlotLabel,
    isPastSlot,
    isPastDay,
    validateSlot,
  };
  if (node) module.exports = api;
  root.RulesSlots = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
