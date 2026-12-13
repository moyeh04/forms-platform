/**
 * Configurable booking mark criteria rules: default rubric, backwards-compatible
 * normalization of `form.marks`, configuration validation, bounds, and summaries.
 */
(function (root) {
  "use strict";

  var node = typeof module === "object" && module.exports;
  var { FormType, MarkScope } = node ? require("../enums.js") : root;

  /** Default maximum for a criterion when none is configured. */
  var MARK_MAX_DEFAULT = 10;
  /** Maximum number of mark criteria allowed on one booking form. */
  var MARKS_MAX_CRITERIA = 12;
  /** Highest allowed maximum mark for any single criterion. */
  var MARK_MAX_VALUE = 1000;
  /** Maximum character length for a custom criterion name. */
  var MARK_NAME_MAX = 40;
  /** Precision multiplier for clean 2-decimal mark rounding. */
  var MARK_PRECISION = 100;
  /** Allowed criterion id format: lowercase slug up to 32 characters. */
  var CRIT_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;

  /**
   * Checks whether `k` is a forbidden or inherited prototype property name.
   * @param {string} k Key name.
   * @return {boolean} True when forbidden.
   */
  function isBadKey(k) {
    return !k || k === "__proto__" || k === "prototype" || k in Object.prototype;
  }

  /**
   * Rounds a mark or subtotal cleanly to two decimal places.
   * @param {number} n Numeric value.
   * @return {number} Rounded number.
   */
  function roundMark(n) {
    return Math.round(n * MARK_PRECISION) / MARK_PRECISION;
  }

  /**
   * Checks whether `obj` owns a safe (non-prototype) property `key`.
   * @param {?Object} obj Target object.
   * @param {string} key Property name.
   * @return {boolean} True when `key` is an own, safe key.
   */
  function hasSafeMarkKey(obj, key) {
    return !!obj && !isBadKey(key) && Object.prototype.hasOwnProperty.call(obj, key);
  }

  /**
   * Builds the default two-criterion rubric (Team + Individual).
   * @param {number=} tMax Team maximum (default 10).
   * @param {number=} iMax Individual maximum (default 10).
   * @return {!Array<!Object>} Default criteria.
   */
  function defaultCriteria(tMax, iMax) {
    var [tm, im] = [tMax || MARK_MAX_DEFAULT, iMax || MARK_MAX_DEFAULT];
    return [
      { id: "team", name: "Team", scope: MarkScope.TEAM, max: tm },
      { id: "individual", name: "Individual", scope: MarkScope.INDIVIDUAL, max: im },
    ];
  }

  /**
   * Reads a mark as typed: empty is no mark.
   * @param {*} v The mark.
   * @return {?number} The mark, or null for none.
   */
  function markNumber(v) {
    if (v === null || v === undefined) return null;
    if (typeof v !== "number" && typeof v !== "string") return NaN;
    if (typeof v === "string" && v.trim() === "") return null;
    return Number(v);
  }

  /**
   * Checks whether a candidate maximum mark is finite and within `(0, 1000]`.
   * @param {*} v Raw maximum value.
   * @return {boolean} True when valid.
   */
  function validMax(v) {
    var n = markNumber(v);
    return n !== null && Number.isFinite(n) && n > 0 && n <= MARK_MAX_VALUE;
  }

  /**
   * Normalizes a single criterion entry for `marksConfig`.
   * @param {*} c Raw criterion object.
   * @return {?Object} Cleaned criterion, or null when missing id or name.
   */
  function normalizeCriterion(c) {
    if (!c || typeof c !== "object") return null;
    var [id, name] = [String(c.id || "").trim(), String(c.name || "").trim()];
    if (!id || !name || isBadKey(id) || !CRIT_ID_RE.test(id)) return null;
    var scope = c.scope === MarkScope.TEAM ? MarkScope.TEAM : MarkScope.INDIVIDUAL;
    var max = validMax(c.max) ? roundMark(Number(c.max)) : MARK_MAX_DEFAULT;
    return { id, name: name.slice(0, MARK_NAME_MAX), scope, max };
  }

  /**
   * Normalizes `form.marks` with full backwards compatibility for legacy
   * `{team, individual}` objects and unset reservation forms.
   * @param {?Object} form The form.
   * @return {{enabled: boolean, criteria: !Array<!Object>}} Normalized marks config.
   */
  function marksConfig(form) {
    if (!form || form.type !== FormType.RESERVATION) return { enabled: false, criteria: [] };
    var raw = form.marks;
    if (!raw || typeof raw !== "object") return { enabled: true, criteria: defaultCriteria() };
    if (Array.isArray(raw.criteria) || raw.enabled !== undefined) {
      var enabled = raw.enabled !== false;
      var list = Array.isArray(raw.criteria)
        ? raw.criteria.map(normalizeCriterion).filter(Boolean)
        : enabled
          ? defaultCriteria()
          : [];
      return { enabled, criteria: list };
    }
    var teamMax = validMax(raw.team) ? roundMark(Number(raw.team)) : MARK_MAX_DEFAULT;
    var indMax = validMax(raw.individual) ? roundMark(Number(raw.individual)) : MARK_MAX_DEFAULT;
    return { enabled: true, criteria: defaultCriteria(teamMax, indMax) };
  }

  /**
   * Whether a form has active booking marks enabled with at least one criterion.
   * @param {?Object} form The form.
   * @return {boolean} True when booking marks are active.
   */
  function marksOn(form) {
    var cfg = marksConfig(form);
    return cfg.enabled && cfg.criteria.length > 0;
  }

  /**
   * Validates a single criterion entry for `marksConfigProblem`.
   * @param {*} c Raw criterion entry.
   * @param {!Object<string, boolean>} seenIds Tracks seen criterion ids.
   * @param {!Object<string, boolean>} seenNames Tracks seen lowercased names.
   * @param {boolean} allowBlankId True to permit blank ids for unsaved drafts.
   * @return {string} Reason code, or '' when valid.
   */
  function criterionProblem(c, seenIds, seenNames, allowBlankId) {
    if (!c || typeof c !== "object") return "bad_scale";
    var id = String(c.id || "").trim();
    if (!allowBlankId || id !== "") {
      if (!id || isBadKey(id) || !CRIT_ID_RE.test(id)) return "bad_id";
      if (seenIds[id]) return "duplicate_id";
      seenIds[id] = true;
    }
    var name = String(c.name || "").trim();
    if (!name || name.length > MARK_NAME_MAX) return "bad_name";
    var lower = name.toLowerCase();
    if (seenNames[lower]) return "duplicate_name";
    seenNames[lower] = true;
    if (c.scope !== MarkScope.TEAM && c.scope !== MarkScope.INDIVIDUAL) return "bad_scope";
    return validMax(c.max) ? "" : "bad_max";
  }

  /**
   * Validates a marks configuration (`{enabled, criteria}` or legacy `{team, individual}`).
   * @param {*} next Proposed marks configuration.
   * @param {{allowBlankId: (boolean|undefined)}=} opts Optional validation flags.
   * @return {string} Problem code, or '' when valid.
   */
  function marksConfigProblem(next, opts) {
    if (!next || typeof next !== "object") return "bad_scale";
    var legacy =
      next.enabled === undefined &&
      next.criteria === undefined &&
      (next.team !== undefined || next.individual !== undefined);
    if (legacy) return validMax(next.team) && validMax(next.individual) ? "" : "bad_max";
    if (next.enabled === false) {
      return next.criteria === undefined || Array.isArray(next.criteria) ? "" : "bad_scale";
    }
    if (!Array.isArray(next.criteria) || !next.criteria.length) return "empty_criteria";
    if (next.criteria.length > MARKS_MAX_CRITERIA) return "too_many_criteria";
    var allowBlankId = !!opts?.allowBlankId;
    var [seenIds, seenNames] = [Object.create(null), Object.create(null)];
    for (var i = 0; i < next.criteria.length; i++) {
      var err = criterionProblem(next.criteria[i], seenIds, seenNames, allowBlankId);
      if (err) return err;
    }
    return "";
  }

  /**
   * Gives aggregate team and individual maximums for a form.
   * @param {?Object} form The form.
   * @return {{team: number, individual: number}} Team and individual maximum sums.
   */
  function marksScale(form) {
    var [team, individual] = [0, 0];
    marksConfig(form).criteria.forEach((c) => {
      if (c.scope === MarkScope.TEAM) team = roundMark(team + c.max);
      else individual = roundMark(individual + c.max);
    });
    return { team, individual };
  }

  /**
   * Legacy alias validating a marks scale or config.
   * @param {*} scale Marks scale or config.
   * @return {string} `bad_scale`, or '' when valid.
   */
  function marksScaleProblem(scale) {
    return marksConfigProblem(scale) ? "bad_scale" : "";
  }

  /**
   * Says why a single mark value is refused.
   * @param {*} v The mark as typed.
   * @param {number} max Its maximum.
   * @return {string} `bad_mark`, or '' when empty or within `[0, max]`.
   */
  function markValueProblem(v, max) {
    var n = markNumber(v);
    if (n === null) return "";
    return Number.isFinite(n) && n >= 0 && n <= max ? "" : "bad_mark";
  }

  /**
   * Checks whether a completed marks view resolves to a single uniform score.
   * @param {!Object} view Marks view.
   * @param {boolean} hasInd True when individual criteria exist.
   * @return {string} Formatted `total/grandMax`, or '' when scores vary or are incomplete.
   */
  function uniformTotalText(view, hasInd) {
    var members = view.members || [];
    if (!members.length) {
      return !hasInd && view.teamSubtotal !== null ? view.teamSubtotal + "/" + view.grandMax : "";
    }
    var same =
      !hasInd || members.length === 1 || members.every((m) => m.total === members[0].total);
    return same && members[0].total !== null ? members[0].total + "/" + view.grandMax : "";
  }

  /**
   * Produces a compact single-line summary of a booking's marks view, or ''.
   * @param {?Object} view Marks view from `bookingMarksView`.
   * @return {string} Short summary such as `18/20`, `Team 8/10 · 2/3`, or ''.
   */
  function bookingMarksSummary(view) {
    if (!view?.criteria?.length) return "";
    var teamC = view.criteria.filter((c) => c.scope === MarkScope.TEAM);
    var indC = view.criteria.filter((c) => c.scope === MarkScope.INDIVIDUAL);
    var members = view.members || [];
    var [teamFilled, graded, anyInd] = [0, 0, false];
    teamC.forEach((c) => {
      if (hasSafeMarkKey(view.team, c.id) && view.team[c.id] != null) teamFilled += 1;
    });
    members.forEach((m) => {
      var n = indC.filter((c) => hasSafeMarkKey(m.values, c.id) && m.values[c.id] != null).length;
      if (n > 0) anyInd = true;
      if (n === indC.length) graded += 1;
    });
    if (!teamFilled && !anyInd) return "";
    var done =
      teamFilled === teamC.length &&
      (!indC.length || (members.length > 0 && graded === members.length));
    if (done) {
      var single = uniformTotalText(view, indC.length > 0);
      if (single) return single;
    }
    if (teamC.length && indC.length) {
      var head =
        view.teamSubtotal !== null
          ? "Team " + view.teamSubtotal + "/" + view.teamMax
          : "Team " + (teamFilled ? teamFilled + "/" + teamC.length : "—/" + view.teamMax);
      return head + " · " + graded + "/" + members.length;
    }
    return indC.length
      ? graded + "/" + members.length + " graded"
      : teamFilled + "/" + teamC.length + " criteria";
  }

  var api = {
    MARK_MAX_DEFAULT,
    MARKS_MAX_CRITERIA,
    MARK_MAX_VALUE,
    MARK_NAME_MAX,
    MARK_PRECISION,
    roundMark,
    markNumber,
    hasSafeMarkKey,
    marksConfig,
    marksOn,
    marksConfigProblem,
    marksScale,
    marksScaleProblem,
    markValueProblem,
    bookingMarksSummary,
  };
  if (node) module.exports = api;
  root.RulesMarksConfig = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
