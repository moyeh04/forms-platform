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
   * Gives what a student sees of a submission, stripping internal `_`-prefixed keys.
   *
   * @param {!Object} r The submission.
   * @return {!Object} Its ref, status, times and public answers.
   */
  function publicSubmission_(r) {
    var data = {};
    Object.keys(r.data || {}).forEach(function (k) {
      if (k.charAt(0) !== "_") data[k] = r.data[k];
    });
    return {
      ref: r.ref,
      status: r.status,
      created: r.created,
      updated: r.updated,
      data: data,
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
    o.sizeAccepted = Rules.readSizeAccepted(r.data);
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
   * `progressMarks`, `marksUsage`) in a single pass over live responses.
   *
   * @param {!Object} form The form.
   * @param {{sizeField: ?Object, membersField: ?Object, trackProgress: boolean,
   *     trackMarks: boolean}} opts Counters to collect.
   * @return {!Object} Non-PII integer bucket maps for the form editor.
   */
  function countFormStats_(form, opts) {
    var rows = ResponsesRepository.readResponses(form);
    var out = {};
    var sizes = opts.sizeField ? {} : null;
    var mates = opts.membersField ? {} : null;
    var marks = opts.trackProgress ? [] : null;
    rows.forEach(function (r) {
      if (sizes) {
        var n = parseInt(r.data[opts.sizeField.id], 10) || 0;
        sizes[n] = (sizes[n] || 0) + 1;
      }
      if (mates) {
        var list = r.data[opts.membersField.id];
        var m = Array.isArray(list) ? list.length : 0;
        mates[m] = (mates[m] || 0) + 1;
      }
      if (marks) marks.push(r.progress);
    });
    if (sizes) out.teamSizes = sizes;
    if (mates) out.teammateCounts = mates;
    if (marks) out.progressMarks = Rules.markCounts(marks);
    if (opts.trackMarks) out.marksUsage = Rules.marksUsage(form, rows);
    return out;
  }

  /**
   * Reads non-PII admin summary counters for `admin.forms.get`, serving from
   * revision-guarded `SheetCache` when unlocked and live Sheets inside locks.
   *
   * @param {!Object} form The form.
   * @return {!Object} Zero or more of `teamSizes`, `teammateCounts`,
   *     `progressMarks`, and `marksUsage`.
   */
  function formStats_(form) {
    var reservation = form.type === FormType.RESERVATION;
    var opts = {
      sizeField: Rules.fieldByRole(form, "team_size"),
      membersField: reservation ? Rules.fieldByRole(form, "members") : null,
      trackProgress: form.type === FormType.TEAM_REGISTRATION,
      trackMarks: reservation,
    };
    if (!opts.sizeField && !opts.membersField && !opts.trackProgress && !opts.trackMarks) return {};
    return RequestMemo.getTable(ResponsesRepository.STATS_MEMO_PREFIX + form.sheetId, function () {
      var cacheable = SheetCache.canCache() && !!form.id;
      var key = cacheable ? Constants.CACHE.SC_STATS_PREFIX + form.id : "";
      var rev = cacheable ? SheetCache.readRevision(Constants.PROPS.REV_STATS) : "";
      var cached = cacheable ? SheetCache.getVersioned(key, rev) : null;
      if (cached) return cached;
      var stats = countFormStats_(form, opts);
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
