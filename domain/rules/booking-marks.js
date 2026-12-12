/**
 * The marks of a booking: one team mark for the whole team and one
 * individual mark for each member, each out of the maximum the form sets in
 * `form.marks` (`{team, individual}`). A member's total is the team mark
 * plus their own mark.
 *
 * The marks of a booking are one object, `{team, members}`: `team` is a
 * number or null, `members` the individual marks by student code.
 */
(function (root) {
  "use strict";

  var node = typeof module === "object" && module.exports;
  var enums = node ? require("../enums.js") : root;
  var FormType = enums.FormType;
  var membersOf = (node ? require("./form.js") : root.RulesForm).membersOf;

  /** The maximum of each mark on a form that has not set one. */
  var MARK_MAX_DEFAULT = 10;

  /**
   * Whether a form takes booking marks: only a reservation does.
   *
   * @param {?Object} form The form.
   * @return {boolean} True when it does.
   */
  function marksOn(form) {
    return !!form && form.type === FormType.RESERVATION;
  }

  /**
   * Gives the maximum of the team mark and of an individual mark.
   *
   * @param {?Object} form The form.
   * @return {{team: number, individual: number}} The maximums.
   */
  function marksScale(form) {
    var m = form?.marks || {};
    return {
      team: Number(m.team) > 0 ? Number(m.team) : MARK_MAX_DEFAULT,
      individual: Number(m.individual) > 0 ? Number(m.individual) : MARK_MAX_DEFAULT,
    };
  }

  /**
   * Says why the maximums a form sets are refused.
   *
   * @param {*} scale The maximums as sent.
   * @return {string} `bad_scale`, or '' when both are numbers above 0.
   */
  function marksScaleProblem(scale) {
    var s = scale || {};
    var ok = [s.team, s.individual].every(function (v) {
      return v !== "" && v !== null && Number.isFinite(Number(v)) && Number(v) > 0;
    });
    return ok ? "" : "bad_scale";
  }

  /**
   * Reads a mark as typed: empty is no mark.
   *
   * @param {*} v The mark.
   * @return {?number} The mark, or null for none.
   */
  function markNumber(v) {
    if (v === null || v === undefined || String(v).trim() === "") return null;
    return Number(v);
  }

  /**
   * Says why a mark is refused.
   *
   * @param {*} v The mark as typed.
   * @param {number} max Its maximum.
   * @return {string} `bad_mark`, or '' when it is empty or 0 to max.
   */
  function markValueProblem(v, max) {
    var n = markNumber(v);
    if (n === null) return "";
    return Number.isFinite(n) && n >= 0 && n <= max ? "" : "bad_mark";
  }

  /**
   * Reads the marks of a booking as the sheet keeps them.
   *
   * @param {*} cell The mark cell: JSON, an object, or empty.
   * @return {{team: ?number, members: !Object<string, number>}} The marks.
   */
  function readBookingMarks(cell) {
    var v = cell;
    if (!v || typeof v !== "object") {
      try {
        v = JSON.parse(String(cell || "{}"));
      } catch {
        v = {};
      }
    }
    var members = v && typeof v.members === "object" && v.members ? v.members : {};
    return { team: markNumber(v?.team), members: Object.assign({}, members) };
  }

  /**
   * Gives the marks of a booking with its team: each member with their own
   * mark and total, in the order the team lists them.
   *
   * @param {!Object} form The booking form, which sets the maximums.
   * @param {{form: !Object, data: ?Object}} team The form and answers that
   *     list the team: the registration the booking comes from, or the
   *     booking itself.
   * @param {*} marks The marks of the booking.
   * @return {!Object} `team`, the maximums and `members`, each with `name`,
   *     `code`, `leader`, `mark` and `total` (null until both marks are in).
   */
  function bookingMarksView(form, team, marks) {
    var m = readBookingMarks(marks);
    var scale = marksScale(form);
    return {
      team: m.team,
      teamMax: scale.team,
      individualMax: scale.individual,
      members: membersOf(team.form, team.data).map(function (p) {
        var own = markNumber(m.members[p.code]);
        return {
          name: p.name,
          code: p.code,
          leader: p.leader,
          mark: own,
          total: m.team !== null && own !== null ? m.team + own : null,
        };
      }),
    };
  }

  /**
   * Applies a change to the marks of a booking.
   *
   * @param {!Object} form The booking form, which sets the maximums.
   * @param {{form: !Object, data: ?Object}} team The form and answers that
   *     list the team, as `bookingMarksView` takes them.
   * @param {*} marks The marks now.
   * @param {!Object} change `team`, and `members`: the individual marks in
   *     the order the team lists its members. Each is optional.
   * @return {{marks: ?Object, problem: string}} The new marks, or the
   *     reason they are refused (`bad_mark`).
   */
  function applyBookingMarks(form, team, marks, change) {
    var scale = marksScale(form);
    var out = readBookingMarks(marks);
    var people = membersOf(team.form, team.data);
    var sent = Array.isArray(change.members) ? change.members : [];
    if (change.team !== undefined && markValueProblem(change.team, scale.team)) {
      return { marks: null, problem: "bad_mark" };
    }
    var bad = sent.some(function (v) {
      return markValueProblem(v, scale.individual) !== "";
    });
    if (bad) return { marks: null, problem: "bad_mark" };
    if (change.team !== undefined) out.team = markNumber(change.team);
    sent.forEach(function (v, i) {
      var p = people[i];
      if (!p?.code) return;
      var n = markNumber(v);
      if (n === null) delete out.members[p.code];
      else out.members[p.code] = n;
    });
    return { marks: out, problem: "" };
  }

  /**
   * Whether a booking has no mark at all.
   *
   * @param {*} marks The marks.
   * @return {boolean} True when it has none.
   */
  function noBookingMarks(marks) {
    var m = readBookingMarks(marks);
    return m.team === null && !Object.keys(m.members).length;
  }

  /**
   * Gives the marks of a booking as its mark cell keeps them.
   *
   * @param {*} marks The marks.
   * @return {string} JSON, or "" when there is none.
   */
  function bookingMarksCell(marks) {
    return noBookingMarks(marks) ? "" : JSON.stringify(readBookingMarks(marks));
  }

  var api = {
    MARK_MAX_DEFAULT: MARK_MAX_DEFAULT,
    marksOn: marksOn,
    marksScale: marksScale,
    marksScaleProblem: marksScaleProblem,
    markValueProblem: markValueProblem,
    readBookingMarks: readBookingMarks,
    bookingMarksView: bookingMarksView,
    applyBookingMarks: applyBookingMarks,
    noBookingMarks: noBookingMarks,
    bookingMarksCell: bookingMarksCell,
  };
  if (node) module.exports = api;
  root.RulesBookingMarks = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
