/**
 * Read-side queries and shared projections over a form's Responses tab:
 * slot availability, cached admin summary counts, and public/admin views.
 */

var ResponsesService = (function () {
  /** How many digits the sequential count at the end of a reference has. */
  var REF_DIGITS_ = 4;

  /** The reference prefix for each form type. */
  var REF_PREFIX_ = {
    [FormType.TEAM_REGISTRATION]: "TR",
    [FormType.TASK_SUBMISSION]: "TK",
    [FormType.RESERVATION]: "RS",
    [FormType.WHATSAPP_REGISTRATION]: "WA",
  };

  /** Roles projected onto top-level readable response columns. */
  var DERIVED_ROLES_ = ["email", "name", "code", "phone", "title", "link"];

  /**
   * Fills the readable top-level columns of a response from validated answers.
   *
   * @param {!Object} form The form.
   * @param {!Object} r The response, changed in place.
   * @return {!Object} The same response.
   */
  function applyDerived_(form, r) {
    var d = r.data;
    var slotField = Rules.fieldByRole(form, "slot");
    DERIVED_ROLES_.forEach((role) => (r[role] = Rules.valueByRole(form, d, role) || ""));
    r.slot =
      slotField && d[slotField.id] ? Rules.slotKey(d[slotField.id].day, d[slotField.id].time) : "";
    r.members = Rules.membersOf(form, d)
      .filter((m) => !m.leader)
      .map((m) => m.name + " (" + m.code + ")")
      .join("; ");
    return r;
  }

  /**
   * Builds the next submission reference for a form, such as `TR-2026-0007`.
   *
   * @param {!Object} form The form.
   * @return {string} The reference.
   */
  function nextRef_(form) {
    var count = ResponsesRepository.rowCount(form);
    var pad = ("0".repeat(REF_DIGITS_ - 1) + (count + 1)).slice(-REF_DIGITS_);
    return (REF_PREFIX_[form.type] || "FM") + "-" + new Date().getUTCFullYear() + "-" + pad;
  }

  /**
   * Gives what a student sees of a submission.
   *
   * @param {!Object} r The submission.
   * @return {!Object} Its ref, status, times and answers.
   */
  function publicSubmission_(r) {
    return {
      ref: r.ref,
      status: r.status,
      created: r.created,
      updated: r.updated,
      data: r.data,
    };
  }

  /**
   * Gives what the admin sees of a submission: everything but its row and
   * key secrets, plus whether its key can be shown.
   *
   * @param {!Object} r The submission.
   * @return {!Object} The view.
   */
  function adminView_(r) {
    var o = Object.assign({}, r);
    o.keyKnown = !!(r.keyHash && r.keySeal);
    delete o._row;
    delete o.keyHash;
    delete o.keySeal;
    return o;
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
   * Computes non-PII admin summary counters (`teamSizes`, `teammateCounts`,
   * `progressMarks`) in a single pass over live responses.
   *
   * @param {!Object} form The form.
   * @param {?Object} sizeField The `team_size` field, or null.
   * @param {?Object} membersField The reservation `members` field, or null.
   * @param {boolean} trackProgress True for team registration forms.
   * @return {!Object} Non-PII integer bucket maps for the form editor.
   */
  function countFormStats_(form, sizeField, membersField, trackProgress) {
    var rows = ResponsesRepository.readResponses(form);
    var out = {};
    var sizes = sizeField ? {} : null;
    var mates = membersField ? {} : null;
    var marks = trackProgress ? [] : null;
    rows.forEach(function (r) {
      if (sizes) {
        var n = parseInt(r.data[sizeField.id], 10) || 0;
        sizes[n] = (sizes[n] || 0) + 1;
      }
      if (mates) {
        var list = r.data[membersField.id];
        var m = Array.isArray(list) ? list.length : 0;
        mates[m] = (mates[m] || 0) + 1;
      }
      if (marks) marks.push(r.progress);
    });
    if (sizes) out.teamSizes = sizes;
    if (mates) out.teammateCounts = mates;
    if (marks) out.progressMarks = Rules.markCounts(marks);
    return out;
  }

  /**
   * Reads non-PII admin summary counters for `admin.forms.get`, serving from
   * revision-guarded `SheetCache` when unlocked and live Sheets inside locks.
   *
   * @param {!Object} form The form.
   * @return {!Object} Zero or more of `teamSizes`, `teammateCounts`,
   *     and `progressMarks`.
   */
  function formStats_(form) {
    var sizeField = Rules.fieldByRole(form, "team_size");
    var membersField =
      form.type === FormType.RESERVATION ? Rules.fieldByRole(form, "members") : null;
    var trackProgress = form.type === FormType.TEAM_REGISTRATION;
    if (!sizeField && !membersField && !trackProgress) return {};
    return RequestMemo.getTable(ResponsesRepository.STATS_MEMO_PREFIX + form.sheetId, function () {
      var cacheable = SheetCache.canCache() && !!form.id;
      var key = cacheable ? Constants.CACHE.SC_STATS_PREFIX + form.id : "";
      var rev = cacheable ? SheetCache.readRevision(Constants.PROPS.REV_STATS) : "";
      var cached = cacheable ? SheetCache.getVersioned(key, rev) : null;
      if (cached) return cached;
      var stats = countFormStats_(form, sizeField, membersField, trackProgress);
      if (cacheable) SheetCache.putVersioned(key, Constants.PROPS.REV_STATS, rev, stats);
      return stats;
    });
  }

  return {
    applyDerived: applyDerived_,
    nextRef: nextRef_,
    publicSubmission: publicSubmission_,
    adminView: adminView_,
    slotAvailability: slotAvailability_,
    formStats: formStats_,
  };
})();
