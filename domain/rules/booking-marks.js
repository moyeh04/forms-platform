/**
 * Booking mark storage (V1/V2), keyed updates with optimistic concurrency,
 * views, and pre-save usage statistics.
 */
(function (root) {
  "use strict";

  var node = typeof module === "object" && module.exports;
  var MarkScope = (node ? require("../enums.js") : root).MarkScope;
  var membersOf = (node ? require("./form.js") : root.RulesForm).membersOf;
  var MC = node ? require("./marks-config.js") : root.RulesMarksConfig;
  var [hasKey, num, round] = [MC.hasSafeMarkKey, MC.markNumber, MC.roundMark];
  var MARKS_VERSION = 2;

  /**
   * Tells whether a value is a non-null plain object (not an array).
   * @param {*} v Value to test.
   * @return {boolean} True for plain objects.
   */
  function isObj(v) {
    return !!v && typeof v === "object" && !Array.isArray(v);
  }

  /**
   * Copies finite numeric entries from a raw score map.
   * @param {*} src Raw score map.
   * @return {!Object<string, number>} Cleaned score map.
   */
  function readScoreMap(src) {
    var out = Object.create(null);
    if (!isObj(src)) return out;
    Object.keys(src).forEach((k) => {
      if (!hasKey(src, k)) return;
      var n = num(src[k]);
      if (n !== null && Number.isFinite(n)) out[k] = n;
    });
    return out;
  }

  /**
   * Normalizes a member's marks entry from V1 scalar or V2 map.
   * @param {*} entry Stored member entry.
   * @return {!Object<string, number>} Cleaned per-criterion score map.
   */
  function readMemberEntry(entry) {
    if (isObj(entry)) return readScoreMap(entry);
    var [n, out] = [num(entry), Object.create(null)];
    if (n !== null && Number.isFinite(n)) out.individual = n;
    return out;
  }

  /**
   * Reads a booking's stored mark cell (V1 or V2) into canonical V2 shape.
   * @param {*} cell JSON string, object, or empty.
   * @return {!Object} Canonical V2 marks `{v, updatedAt, team, members}`.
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
    if (!isObj(v)) v = {};
    var [team, members] = [Object.create(null), Object.create(null)];
    var out = { v: MARKS_VERSION, updatedAt: "", team, members };
    if (v.v === MARKS_VERSION || isObj(v.team) || v.updatedAt !== undefined) {
      out.updatedAt = typeof v.updatedAt === "string" ? v.updatedAt : "";
      out.team = readScoreMap(v.team);
    } else {
      var legacyTeam = num(v.team);
      if (legacyTeam !== null && Number.isFinite(legacyTeam)) out.team.team = legacyTeam;
    }
    if (isObj(v.members)) {
      Object.keys(v.members).forEach((code) => {
        if (!hasKey(v.members, code)) return;
        var rec = readMemberEntry(v.members[code]);
        if (Object.keys(rec).length) out.members[code] = rec;
      });
    }
    return out;
  }

  /**
   * Sums active criteria values from `scoreMap` for `criteria`.
   * @param {!Array<!Object>} criteria Criteria list.
   * @param {!Object} scoreMap Stored `{critId: number}` map.
   * @return {{values: !Object<string, ?number>, filled: number, sum: number}} Tally.
   */
  function tallyCriteria(criteria, scoreMap) {
    var [values, filled, sum] = [{}, 0, 0];
    criteria.forEach((c) => {
      var val = hasKey(scoreMap, c.id) ? num(scoreMap[c.id]) : null;
      values[c.id] = val;
      if (val !== null) {
        filled += 1;
        sum += val;
      }
    });
    return { values, filled, sum };
  }

  /**
   * Builds the full mark view for one booking and its team members.
   * @param {!Object} form The booking form.
   * @param {{form: !Object, data: ?Object}} team Form and answers listing the team.
   * @param {*} marks Stored mark cell or object.
   * @return {!Object} Marks view.
   */
  function bookingMarksView(form, team, marks) {
    var [cfg, m, scale] = [MC.marksConfig(form), readBookingMarks(marks), MC.marksScale(form)];
    var teamC = cfg.criteria.filter((c) => c.scope === MarkScope.TEAM);
    var indC = cfg.criteria.filter((c) => c.scope === MarkScope.INDIVIDUAL);
    var [teamTally, expected] = [tallyCriteria(teamC, m.team), cfg.criteria.length];
    var members = membersOf(team.form, team.data).map((p) => {
      var rec = hasKey(m.members, p.code) ? m.members[p.code] : {};
      var indTally = tallyCriteria(indC, rec);
      var filled = teamTally.filled + indTally.filled;
      var indSub = indC.length && indTally.filled === indC.length ? round(indTally.sum) : null;
      var total = expected > 0 && filled === expected ? round(teamTally.sum + indTally.sum) : null;
      return {
        name: p.name,
        code: p.code,
        leader: p.leader,
        values: indTally.values,
        individualSubtotal: indSub,
        total,
        filled,
        expected,
      };
    });
    var teamSub = teamC.length && teamTally.filled === teamC.length ? round(teamTally.sum) : null;
    return {
      enabled: cfg.enabled && cfg.criteria.length > 0,
      updatedAt: m.updatedAt,
      criteria: cfg.criteria,
      teamMax: scale.team,
      individualMax: scale.individual,
      grandMax: round(scale.team + scale.individual),
      team: teamTally.values,
      teamSubtotal: teamSub,
      members,
    };
  }

  /**
   * Validates and merges a keyed score patch into `target` against `allowed`.
   * @param {!Object} target Stored criterion map mutated on success.
   * @param {*} patch Incoming `{critId: value}` patch.
   * @param {!Object<string, !Object>} allowed Active criteria by id.
   * @return {boolean} True when every key and value is valid.
   */
  function applyScorePatch(target, patch, allowed) {
    if (!isObj(patch)) return false;
    var keys = Object.keys(patch);
    for (var i = 0; i < keys.length; i++) {
      var id = keys[i];
      if (!hasKey(patch, id) || !allowed[id] || MC.markValueProblem(patch[id], allowed[id].max)) {
        return false;
      }
    }
    keys.forEach((key) => {
      var n = num(patch[key]);
      if (n === null) delete target[key];
      else target[key] = n;
    });
    return true;
  }

  /**
   * Merges keyed individual member patches into `out.members`.
   * @param {!Object} out Canonical marks being updated.
   * @param {*} memberPatch Incoming `{studentCode: {critId: value}}` map.
   * @param {!Array<!Object>} people Active team members.
   * @param {!Object<string, !Object>} indById Active individual criteria by id.
   * @return {boolean} True when valid.
   */
  function applyMemberPatches(out, memberPatch, people, indById) {
    if (!isObj(memberPatch)) return false;
    var validCodes = Object.create(null);
    people.forEach((p) => (p.code ? (validCodes[p.code] = true) : null));
    var codes = Object.keys(memberPatch);
    for (var i = 0; i < codes.length; i++) {
      var code = codes[i];
      if (!hasKey(memberPatch, code) || !validCodes[code]) continue;
      var cur = Object.create(null);
      if (hasKey(out.members, code)) Object.assign(cur, out.members[code]);
      if (!applyScorePatch(cur, memberPatch[code], indById)) return false;
      if (Object.keys(cur).length) out.members[code] = cur;
      else delete out.members[code];
    }
    return true;
  }

  /**
   * Applies a keyed marks change with optimistic concurrency (`baseAt`).
   * Preserves hidden/removed criteria values already stored in the cell.
   * @param {!Object} form The booking form.
   * @param {{form: !Object, data: ?Object}} team Form and answers listing the team.
   * @param {*} marks Current stored marks.
   * @param {!Object} change `{baseAt, nowIso, team: {cid: val}, members: {code: {cid: val}}}`.
   * @return {{marks: ?Object, problem: string}} Updated marks, or refusal problem code.
   */
  function applyBookingMarks(form, team, marks, change) {
    var cfg = MC.marksConfig(form);
    if (!cfg.enabled || !cfg.criteria.length) return { marks: null, problem: "wrong_type" };
    var out = readBookingMarks(marks);
    if (change.baseAt !== undefined && String(change.baseAt) !== String(out.updatedAt || "")) {
      return { marks: null, problem: "marks_changed" };
    }
    var [teamById, indById] = [Object.create(null), Object.create(null)];
    cfg.criteria.forEach((c) => ((c.scope === MarkScope.TEAM ? teamById : indById)[c.id] = c));
    var people = membersOf(team.form, team.data);
    var badTeam = change.team !== undefined && !applyScorePatch(out.team, change.team, teamById);
    var badMem =
      change.members !== undefined && !applyMemberPatches(out, change.members, people, indById);
    if (badTeam || badMem) return { marks: null, problem: "bad_mark" };
    if (change.nowIso) out.updatedAt = String(change.nowIso);
    return { marks: out, problem: "" };
  }

  /**
   * Finds the highest recorded value for one criterion inside a canonical marks object.
   * @param {!Object} m Canonical marks from `readBookingMarks`.
   * @param {!Object} c Criterion definition.
   * @return {number} Highest recorded value, or -1 when absent.
   */
  function maxInBooking(m, c) {
    if (c.scope === MarkScope.TEAM) return hasKey(m.team, c.id) ? m.team[c.id] : -1;
    var hi = -1;
    Object.keys(m.members).forEach((code) => {
      if (hasKey(m.members[code], c.id)) hi = Math.max(hi, m.members[code][c.id]);
    });
    return hi;
  }

  /**
   * Computes non-PII grading usage across bookings for pre-save Setup warnings.
   * @param {!Object} form The booking form.
   * @param {!Array<*>} rows Booking rows (or raw mark cells).
   * @return {!Object} `{gradedBookings, byCriterion}` counts and recorded highs.
   */
  function marksUsage(form, rows) {
    var cfg = MC.marksConfig(form);
    var [byCriterion, gradedBookings] = [Object.create(null), 0];
    (rows || []).forEach((row) => {
      var m = readBookingMarks(typeof row === "string" ? row : row?.mark);
      var any = false;
      cfg.criteria.forEach((c) => {
        var hi = maxInBooking(m, c);
        if (hi < 0) return;
        any = true;
        var slot = byCriterion[c.id] || (byCriterion[c.id] = { bookings: 0, maxRecorded: 0 });
        slot.bookings += 1;
        slot.maxRecorded = Math.max(slot.maxRecorded, hi);
      });
      if (any) gradedBookings += 1;
    });
    return { gradedBookings, byCriterion };
  }

  /**
   * Whether a booking has no stored marks at all.
   * @param {*} marks Stored marks.
   * @return {boolean} True when empty.
   */
  function noBookingMarks(marks) {
    var m = readBookingMarks(marks);
    return !Object.keys(m.team).length && !Object.keys(m.members).length;
  }

  /**
   * Serializes booking marks for the `mark` sheet cell, or '' when empty.
   * @param {*} marks Booking marks.
   * @return {string} JSON string, or ''.
   */
  function bookingMarksCell(marks) {
    return noBookingMarks(marks) ? "" : JSON.stringify(readBookingMarks(marks));
  }

  var api = {
    readBookingMarks,
    bookingMarksView,
    applyBookingMarks,
    marksUsage,
    noBookingMarks,
    bookingMarksCell,
  };
  if (node) module.exports = api;
  root.RulesBookingMarks = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
