/**
 * Pure clock, overnight range analysis, 24-hour slot generation, AM/PM display
 * formatting, and calendar date arithmetic shared by domain, backend, and UI.
 */
(function (root) {
  "use strict";

  var node = typeof module === "object" && module.exports;
  var MINUTES_PER_DAY = 24 * 60;
  var CLOCK_HOURS = 12;
  var MAX_DAY_CUTOFF = 6;
  var DEFAULT_DAY_CUTOFF = 2;
  var WEEK_DAYS = 7;
  var MAX_WEEK_SHIFTS = 520;
  var ISO_DATE_LENGTH = 10;
  var CLOCK_TIME = /^(\d{1,2}):(\d{2})$/;
  var SLOT_RANGE = /^\s*(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})\s*$/;
  var ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
  var WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  /**
   * Reads HH:MM (or 24:00) as minutes after midnight, or NaN when invalid.
   * @param {*} hhmm Time as H:MM or HH:MM.
   * @return {number} Minutes (0..1440), or NaN.
   */
  function toMinutes(hhmm) {
    var m = CLOCK_TIME.exec(String(hhmm || "").trim());
    if (!m) return NaN;
    var h = parseInt(m[1], 10);
    var min = parseInt(m[2], 10);
    if (min >= 60) return NaN;
    if (h === 24 && min === 0) return MINUTES_PER_DAY;
    return h >= 24 ? NaN : h * 60 + min;
  }

  /**
   * Clamps a day-cutoff value (hours after midnight) to 0..6.
   * @param {*} value Raw cutoff hours.
   * @return {number} Clamped integer hours.
   */
  function normalizeCutoff(value) {
    var n = parseInt(value, 10);
    return Number.isNaN(n) || n < 0 ? 0 : Math.min(MAX_DAY_CUTOFF, n);
  }

  /**
   * Pads an integer below 100 to two digits.
   * @param {number} n Non-negative integer.
   * @return {string} Two-digit string.
   */
  function pad2(n) {
    return n < 10 ? "0" + n : String(n);
  }

  /**
   * Formats minutes after midnight as 24h (`HH:MM`) or 12h AM/PM.
   * @param {number} mins Minutes (may exceed 1440 for overnight slots).
   * @param {string=} style `'24h'` for HH:MM; anything else for 12h AM/PM.
   * @return {string} Formatted clock string.
   */
  function fmtTime(mins, style) {
    var w = ((mins % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
    var h = Math.floor(w / 60);
    var mm = pad2(w % 60);
    if (style === "24h") return pad2(h) + ":" + mm;
    return (h % CLOCK_HOURS || CLOCK_HOURS) + ":" + mm + (h < CLOCK_HOURS ? " AM" : " PM");
  }

  /**
   * Classifies a start/end clock window, resolving midnight and overnight rollover.
   * @param {*} start Start HH:MM.
   * @param {*} end End HH:MM (or 24:00).
   * @param {*=} dayCutoff Allowed hours after midnight (0..6).
   * @return {!Object} Range classification.
   */
  function analyzeRange(start, end, dayCutoff) {
    var s = toMinutes(start);
    var e = toMinutes(end);
    var limit = normalizeCutoff(dayCutoff) * 60;
    var out = {
      valid: false,
      start: s,
      end: NaN,
      overnight: false,
      overCutoff: false,
      neededCutoff: 0,
    };
    if (Number.isNaN(s) || Number.isNaN(e) || s >= MINUTES_PER_DAY || e === s) return out;
    if (e > s) return Object.assign(out, { valid: true, end: e });
    if (e === 0) return Object.assign(out, { valid: true, end: MINUTES_PER_DAY });
    if (e <= limit && s > limit) {
      return Object.assign(out, { valid: true, end: e + MINUTES_PER_DAY, overnight: true });
    }
    var needed = Math.ceil(e / 60);
    if (e > limit && needed <= MAX_DAY_CUTOFF && s > needed * 60) {
      return Object.assign(out, { overCutoff: true, neededCutoff: needed });
    }
    return out;
  }

  /**
   * Generates canonical 24-hour slots and explicit post-midnight `overnightTimes`.
   * @param {!Object} o `{start, end, length, gap, dayCutoff}`.
   * @return {{times: !Array<string>, overnightTimes: !Array<string>}} Slots.
   */
  function generateDaySlots(o) {
    var len = Number(o.length);
    var gap = Number(o.gap || 0);
    if (!(len > 0) || gap < 0) return { times: [], overnightTimes: [] };
    var range = analyzeRange(o.start, o.end, o.dayCutoff);
    if (!range.valid) return { times: [], overnightTimes: [] };
    var times = [];
    var overnightTimes = [];
    for (var t = range.start; t + len <= range.end; t += len + gap) {
      var slot = fmtTime(t, "24h") + " - " + fmtTime(t + len, "24h");
      times.push(slot);
      if (t >= MINUTES_PER_DAY) overnightTimes.push(slot);
    }
    return { times, overnightTimes };
  }

  /**
   * Generates canonical 24-hour slot strings for a day window.
   * @param {!Object} o Slot window options.
   * @return {!Array<string>} Slot strings.
   */
  function generateSlots(o) {
    return generateDaySlots(o).times;
  }

  /**
   * Formats a 24-hour slot as 12-hour AM/PM (or raw 24h when `display: '24h'`).
   * @param {*} time Stored 24-hour slot string.
   * @param {?Object=} opts Optional `{display: '12h' | '24h'}`.
   * @return {string} Display string.
   */
  function formatSlot(time, opts) {
    var raw = String(time || "");
    if (opts?.display === "24h") return raw;
    var m = SLOT_RANGE.exec(raw);
    if (!m) return raw;
    var a = toMinutes(m[1] + ":" + m[2]);
    var b = toMinutes(m[3] + ":" + m[4]);
    return Number.isNaN(a) || Number.isNaN(b) ? raw : fmtTime(a, "12h") + " - " + fmtTime(b, "12h");
  }

  /**
   * Formats a 24h clock string ("22:00") as 12h AM/PM ("10:00 PM").
   * @param {*} hhmm 24-hour clock string.
   * @return {string} 12-hour AM/PM string, or ''.
   */
  function formatClock(hhmm) {
    var mins = toMinutes(hhmm);
    return Number.isNaN(mins) ? "" : fmtTime(mins, "12h");
  }
  /**
   * Parses a strict calendar YYYY-MM-DD at UTC midnight, shifted by `days`.
   * @param {*} date ISO date.
   * @param {number} days Days to shift.
   * @return {?Date} UTC Date, or null.
   */
  function utcDate(date, days) {
    var m = ISO_DATE.exec(String(date || ""));
    if (!m) return null;
    var [y, mo, da] = [+m[1], +m[2] - 1, +m[3]];
    var base = new Date(Date.UTC(y, mo, da));
    if (base.getUTCFullYear() !== y || base.getUTCMonth() !== mo || base.getUTCDate() !== da) {
      return null;
    }
    return days ? new Date(Date.UTC(y, mo, da + days)) : base;
  }
  /**
   * Names a dated day ("Sunday 14 Nov" for 2027-11-14).
   * @param {*} date ISO date.
   * @return {string} Day label, or ''.
   */
  function dayLabel(date) {
    var d = utcDate(date, 0);
    return d ? WEEKDAYS[d.getUTCDay()] + " " + d.getUTCDate() + " " + MONTHS[d.getUTCMonth()] : "";
  }
  /**
   * Shifts a valid YYYY-MM-DD date by `days`.
   * @param {*} date ISO date.
   * @param {number} days Days to add.
   * @return {string} Shifted ISO date, or ''.
   */
  function shiftDate(date, days) {
    var d = utcDate(date, days);
    return d ? d.toISOString().slice(0, ISO_DATE_LENGTH) : "";
  }
  /**
   * Says whether a valid calendar date is strictly before today.
   * @param {*} date Day ISO date.
   * @param {string} today Today ISO date.
   * @return {boolean} True when before today.
   */
  function isPastDate(date, today) {
    return !!utcDate(date, 0) && String(date) < today;
  }
  /**
   * Finds the smallest positive week shift (>= 1) so `date` lands on or after `today`.
   * @param {*} date Starting ISO date.
   * @param {string} today Today ISO date.
   * @return {number} Weeks to shift forward.
   */
  function weeksForward(date, today) {
    if (!date || !utcDate(date, 0)) return 1;
    var weeks = 1;
    while (weeks < MAX_WEEK_SHIFTS && isPastDate(shiftDate(date, weeks * WEEK_DAYS), today)) {
      weeks += 1;
    }
    return weeks;
  }
  /**
   * Formats a non-negative number of seconds as `HH:MM:SS`.
   * @param {number} seconds Duration in seconds.
   * @return {string} Formatted clock text, such as `00:29:58`.
   */
  function clockText(seconds) {
    var total = Math.max(0, Math.floor(Number(seconds) || 0));
    var mins = Math.floor(total / 60);
    return pad2(Math.floor(mins / 60)) + ":" + pad2(mins % 60) + ":" + pad2(total % 60);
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
   * Computes the calendar ISO date on which a slot actually occurs.
   * @param {?Object} day Day object (`{date, overnightTimes}`) or viewer row.
   * @param {string} time Slot string.
   * @return {string} Effective ISO date, or ''.
   */
  function effectiveSlotDate(day, time) {
    if (!day) return "";
    if (day.overnight && day.effectiveDate) return String(day.effectiveDate);
    if (!day.date) return "";
    return isOvernightSlot(day, time) ? shiftDate(day.date, 1) : String(day.date);
  }
  /**
   * Formats a slot in AM/PM and appends its calendar date when post-midnight.
   * @param {?Object} day Day object or viewer row (`{effectiveDate, overnight}`).
   * @param {string} time Stored 24-hour slot string.
   * @param {?Object=} opts Optional `{display: '12h' | '24h'}`.
   * @return {string} Formatted slot label.
   */
  function formatSlotLabel(day, time, opts) {
    var text = formatSlot(time, opts);
    var next =
      day && (day.overnight || isOvernightSlot(day, time)) ? effectiveSlotDate(day, time) : "";
    return next ? text + " (" + next + ")" : text;
  }
  /**
   * Says whether a reservation payload has a day or booking dated `today`.
   * @param {?Object} d Reservation data.
   * @return {boolean} True when today is among its days or effective dates.
   */
  function hasToday(d) {
    if (!d || d.kind !== "reservation" || !d.today) return false;
    return (
      (d.days || []).some((x) => x.date === d.today) ||
      (d.rows || []).some((r) => r.effectiveDate === d.today)
    );
  }

  var api = {
    DEFAULT_DAY_CUTOFF,
    MAX_DAY_CUTOFF,
    MINUTES_PER_DAY,
    WEEK_DAYS,
    toMinutes,
    normalizeCutoff,
    analyzeRange,
    generateDaySlots,
    generateSlots,
    formatSlot,
    formatClock,
    clockText,
    utcDate,
    dayLabel,
    shiftDate,
    isPastDate,
    weeksForward,
    isOvernightSlot,
    effectiveSlotDate,
    formatSlotLabel,
    hasToday,
  };
  if (node) module.exports = api;
  root.RulesSlotTime = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
