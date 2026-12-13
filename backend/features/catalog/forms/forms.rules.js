/**
 * The submission rules and the small-team notice of a form, cleaned to what
 * is allowed.
 */

var FormsRules = (function () {
  /** The largest team a form may allow. */
  var MAX_TEAM_ = 20;

  /** The base of the numbers the page sends. */
  var DECIMAL_ = 10;

  /** Maximum length of a generated mark criterion slug id. */
  var CRIT_ID_MAX_ = 28;

  /** First numeric suffix appended when deduplicating criterion slug ids. */
  var FIRST_SUFFIX_ = 2;

  var R = Rules;

  /** Error messages for invalid marks configuration problems. */
  var MARKS_ERR_ = {
    empty_criteria: "Add at least one mark criterion, or switch marks off.",
    too_many_criteria: "At most " + R.MARKS_MAX_CRITERIA + " mark criteria are allowed.",
    bad_name: "Criterion names must be 1 to " + R.MARK_NAME_MAX + " characters.",
    duplicate_name: "Criterion names must be unique.",
    bad_scope: "Criterion scope must be team or individual.",
    bad_max: "Each maximum mark must be above 0, up to " + R.MARK_MAX_VALUE + ".",
    bad_id: "Each mark criterion needs a valid id.",
    duplicate_id: "Criterion ids must be unique.",
  };

  /**
   * Keeps the values of the rules that limit a form to some list values as
   * clean text.
   *
   * @param {!Object} merged The rules, changed in place.
   */
  function cleanLists_(merged) {
    Rules.LIMITED_LISTS.forEach(function (list) {
      if (merged[list] === undefined) return;
      merged[list] = Array.isArray(merged[list]) ? merged[list].map(String).filter(Boolean) : [];
    });
  }

  /**
   * Checks the team size range and cleans its small-team notice; a notice
   * not in the patch stays as it was.
   *
   * @param {!Object} merged The rules, changed in place.
   * @param {?Object} current The rules before the change.
   * @param {?Object} next The rules the patch sends.
   * @throws {ApiError} `bad_team_size`.
   */
  function cleanTeamSize_(merged, current, next) {
    var ts = merged.teamSize;
    var min = parseInt(ts && ts.min, DECIMAL_);
    var max = parseInt(ts && ts.max, DECIMAL_);
    if (!(min >= 1) || !(max >= min) || max > MAX_TEAM_) {
      ApiError.fail(
        "bad_team_size",
        "Team size must be between 1 and " +
          MAX_TEAM_ +
          ", and the maximum cannot be lower than the minimum.",
      );
    }
    merged.teamSize = { min: min, max: max };
    var notice =
      next && next.teamSize && next.teamSize.notice !== undefined
        ? next.teamSize.notice
        : current && current.teamSize && current.teamSize.notice;
    if (notice) {
      merged.teamSize.notice = Rules.normalizeSizeNotice(notice, min, max);
    }
  }

  /**
   * Checks and cleans the warnings about small teams.
   *
   * @param {!Object} merged The rules, changed in place.
   * @throws {ApiError} `bad_size_alerts`.
   */
  function cleanSizeAlerts_(merged) {
    var stop = Rules.sizeAlertsProblem({ rules: merged });
    if (stop) {
      ApiError.fail(
        "bad_size_alerts",
        stop.error === "order"
          ? "The warning must be for a higher number than the critical " +
              "warning, or no team gets it."
          : "A warning about small teams needs a number from " + stop.min + " to " + stop.max + ".",
        { level: stop.level, error: stop.error },
      );
    }
    merged.sizeAlerts = Rules.sizeAlerts({ rules: merged });
  }

  /**
   * Merges new rule settings over the old ones and checks the team size
   * range and the warnings about small teams.
   *
   * @param {?Object} current The rules before the change.
   * @param {?Object} next The rules the patch sends.
   * @return {!Object} The cleaned rules.
   */
  function normalizeRules_(current, next) {
    var merged = Object.assign({}, current || {}, next || {});
    cleanLists_(merged);
    if (merged.uniqueBy !== undefined) merged.uniqueBy = String(merged.uniqueBy || "").trim();
    if (merged.uniqueLink !== undefined) merged.uniqueLink = !!merged.uniqueLink;
    if (merged.teamSize !== undefined) cleanTeamSize_(merged, current, next);
    if (merged.sizeAlerts !== undefined) cleanSizeAlerts_(merged);
    return merged;
  }

  /**
   * Checks and cleans the milestones a form copied, `form.progress`. Only a
   * team registration follows the progress of its teams.
   *
   * @param {!Object} form The form.
   * @param {*} next The progress the patch sends.
   * @return {?Object} The cleaned progress, or null when it is off.
   * @throws {ApiError} `bad_progress`.
   */
  function normalizeProgress_(form, next) {
    if (form.type !== FormType.TEAM_REGISTRATION) return null;
    var out = Rules.cleanProgress(next);
    if (!out.ok) {
      ApiError.fail(
        "bad_progress",
        "Each milestone needs an English name, and no milestone may be in the list twice.",
      );
    }
    return out.value;
  }

  /**
   * Generates a clean unique slug id for a newly added criterion.
   *
   * @param {string} name The criterion display name.
   * @param {!Object<string, boolean>} used Map of ids already taken.
   * @return {string} Unique criterion id.
   */
  function criterionSlug_(name, used) {
    var base = String(name || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, CRIT_ID_MAX_);
    if (!base || base === "constructor" || base === "prototype" || base in Object.prototype) {
      base = "crit";
    }
    var id = base;
    var n = FIRST_SUFFIX_;
    while (used[id]) id = base + "_" + n++;
    used[id] = true;
    return id;
  }

  /**
   * Preserves existing criterion ids and generates stable slug ids for new ones.
   *
   * @param {!Array<*>} raw Raw criteria array from the patch.
   * @return {!Array<!Object>} Prepared criteria entries ready for validation.
   */
  function prepareCriteria_(raw) {
    var used = Object.create(null);
    raw.forEach(function (c) {
      var id = String((c && c.id) || "").trim();
      if (id) used[id] = true;
    });
    return raw.map(function (c) {
      if (!c || typeof c !== "object") return c;
      var id = String(c.id || "").trim() || criterionSlug_(c.name, used);
      return { id: id, name: String(c.name || "").trim(), scope: c.scope, max: c.max };
    });
  }

  /**
   * Produces a clean persisted criterion object with rounded maximum.
   * @param {!Object} c Validated criterion.
   * @return {!Object} Clean criterion.
   */
  function cleanCrit_(c) {
    return { id: c.id, name: c.name, scope: c.scope, max: R.roundMark(Number(c.max)) };
  }

  /**
   * Filters a disabled rubric down to valid unique criteria so re-enabling restores them.
   *
   * @param {!Array<*>} raw Raw criteria array.
   * @return {!Array<!Object>} Clean criteria subset.
   */
  function keepValidCriteria_(raw) {
    var out = [];
    var seenNames = Object.create(null);
    var seenIds = Object.create(null);
    prepareCriteria_(raw).forEach((c) => {
      if (out.length >= R.MARKS_MAX_CRITERIA) return;
      if (R.marksConfigProblem({ enabled: true, criteria: [c] })) return;
      var lower = c.name.toLowerCase();
      if (seenIds[c.id] || seenNames[lower]) return;
      seenIds[c.id] = seenNames[lower] = true;
      out.push(cleanCrit_(c));
    });
    return out;
  }

  /**
   * Fails with `bad_scale` when `err` is non-empty.
   * @param {string} err Problem code.
   */
  function checkMarksErr_(err) {
    if (err) ApiError.fail("bad_scale", MARKS_ERR_[err] || MARKS_ERR_.bad_max);
  }

  /**
   * Checks and cleans `form.marks` (supports both configurable `{enabled, criteria}`
   * and legacy `{team, individual}`). Only reservation forms carry marks.
   *
   * @param {!Object} form The form.
   * @param {*} next The marks config the patch sends.
   * @return {?{enabled: boolean, criteria: !Array<!Object>}} Cleaned marks config, or null.
   * @throws {ApiError} `bad_scale`.
   */
  function normalizeMarks_(form, next) {
    if (form.type !== FormType.RESERVATION) return null;
    if (!next || typeof next !== "object") checkMarksErr_("bad_max");
    var legacy =
      next.enabled === undefined &&
      next.criteria === undefined &&
      (next.team !== undefined || next.individual !== undefined);
    if (legacy) {
      checkMarksErr_(R.marksConfigProblem(next));
      return R.marksConfig({ type: FormType.RESERVATION, marks: next });
    }
    if (next.enabled === false) {
      if (next.criteria !== undefined && !Array.isArray(next.criteria)) checkMarksErr_("bad_max");
      var kept = Array.isArray(next.criteria)
        ? keepValidCriteria_(next.criteria)
        : R.marksConfig(form).criteria;
      return { enabled: false, criteria: kept };
    }
    var prepared = {
      enabled: true,
      criteria: Array.isArray(next.criteria) ? prepareCriteria_(next.criteria) : [],
    };
    checkMarksErr_(R.marksConfigProblem(prepared));
    return { enabled: true, criteria: prepared.criteria.map(cleanCrit_) };
  }

  return {
    normalizeRules: normalizeRules_,
    normalizeProgress: normalizeProgress_,
    normalizeMarks: normalizeMarks_,
  };
})();
