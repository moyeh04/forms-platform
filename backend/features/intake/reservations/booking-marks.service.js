/**
 * Booking marks service: keyed mark updates with optimistic concurrency,
 * single-cell storage writes outside parent-team lock contention, view
 * notifications after lock release, and restricted-link PII redaction.
 */

var BookingMarksService = (function () {
  var R = Rules;

  /** Hex characters kept on opaque salted member keys when codes are hidden. */
  var MEMBER_KEY_LEN_ = 12;

  /** The sentence of each reason a change is refused. */
  var REFUSED_ = {
    bad_mark: "A mark must be a number from 0 to its maximum.",
    wrong_type: "Marks are not enabled on this form.",
    marks_changed: "Marks were updated in another session.",
  };

  /**
   * Computes a salted irreversible member key for restricted viewer links whose
   * `hiddenColumns` strip student codes.
   *
   * @param {?Object} form The booking form.
   * @param {string} code Student code.
   * @return {string} Opaque member key prefixed with `m_`.
   */
  function memberKey_(form, code) {
    var payload = Properties.pepper() + "|mark|" + (form ? form.id : "") + "|" + code;
    return "m_" + Crypto.sha256Hex(payload).slice(0, MEMBER_KEY_LEN_);
  }

  /**
   * Finds a booking that is not cancelled.
   *
   * @param {!Object} form The form.
   * @param {*} id The id of the booking.
   * @return {!Object} The booking.
   * @throws {ApiError} `submission_not_found`.
   */
  function liveBooking_(form, id) {
    var r = ResponsesRepository.readResponses(form).find(function (x) {
      return x.id === String(id || "");
    });
    if (!r) ApiError.fail("submission_not_found", "This booking no longer exists.");
    return r;
  }

  /**
   * Resolves opaque `m_...` viewer member keys back to real student codes.
   *
   * @param {!Object} form The booking form.
   * @param {{form: !Object, data: ?Object}} team The resolved team behind the booking.
   * @param {*} rawMembers Incoming keyed members map.
   * @return {*} Normalized members map keyed by student code.
   */
  function resolveMembers_(form, team, rawMembers) {
    if (!rawMembers || typeof rawMembers !== "object" || Array.isArray(rawMembers)) {
      return rawMembers;
    }
    var byToken = Object.create(null);
    R.membersOf(team.form, team.data).forEach(function (p) {
      if (p.code) byToken[memberKey_(form, p.code)] = p.code;
    });
    var out = {};
    Object.keys(rawMembers).forEach(function (k) {
      if (!R.hasSafeMarkKey(rawMembers, k)) return;
      var code = k.indexOf("m_") === 0 && byToken[k] ? byToken[k] : k;
      out[code] = rawMembers[k];
    });
    return out;
  }

  /**
   * Builds the domain change object from a request payload.
   *
   * @param {!Object} form The booking form.
   * @param {{form: !Object, data: ?Object}} team The resolved team behind the booking.
   * @param {!Object} req The request body.
   * @return {!Object} Change payload for `Rules.applyBookingMarks`.
   */
  function changeOf_(form, team, req) {
    var out = { nowIso: Time.nowIso() };
    if (req.baseAt !== undefined) out.baseAt = req.baseAt;
    if (req.team !== undefined) out.team = req.team;
    if (req.members !== undefined) out.members = resolveMembers_(form, team, req.members);
    return out;
  }

  /**
   * Redacts member names and codes hidden by a private link, attaching an
   * opaque salted `key` wherever a member's code is stripped so restricted
   * reviewers can still save marks without exposing student codes.
   *
   * @param {!Object} view The marks view from `Rules.bookingMarksView`.
   * @param {!Array<string>} hidden The columns the link hides.
   * @param {?Object=} form Optional booking form used to scope opaque keys.
   * @return {!Object} The same view, redacted in place.
   */
  function linkView_(view, hidden, form) {
    var hideName = hidden.indexOf("name") !== -1;
    var hideCode = hidden.indexOf("code") !== -1;
    var hideMembers = hidden.indexOf("members") !== -1;
    view.members.forEach(function (m) {
      var hideMate = hideMembers && !m.leader;
      if ((hideCode || hideMate) && m.code) m.key = memberKey_(form || null, m.code);
      if (hideName || hideMate) m.name = "";
      if (hideCode || hideMate) m.code = "";
    });
    return view;
  }

  /**
   * Saves a keyed change to the marks of one booking. Parent team lookup runs
   * outside the script lock, only the `mark` cell is written inside the lock,
   * conflict payloads respect `hidden`, and sheet views are notified afterward.
   *
   * @param {!Object} form The form.
   * @param {!Object} req The request: `submissionId`, optional `baseAt`, `team`, `members`.
   * @param {!Array<string>=} hidden Optional hidden columns for restricted viewer links.
   * @return {!Object} The saved marks view (redacted when `hidden` is provided).
   * @throws {ApiError} `wrong_type`, `bad_mark`, `marks_changed`, or `submission_not_found`.
   */
  function save_(form, req, hidden) {
    if (!R.marksOn(form)) ApiError.fail("wrong_type", REFUSED_.wrong_type);
    var teamOf = KeyBookingService.bookingTeams(form);
    var saved = Lock.withLock(function () {
      var r = liveBooking_(form, req.submissionId);
      var team = teamOf(r).team;
      var out = R.applyBookingMarks(form, team, r.mark, changeOf_(form, team, req));
      if (out.problem === "marks_changed") {
        var latest = R.bookingMarksView(form, team, r.mark);
        if (hidden) linkView_(latest, hidden, form);
        ApiError.fail("marks_changed", REFUSED_.marks_changed, { marks: latest });
      }
      if (out.problem) ApiError.fail(out.problem, REFUSED_[out.problem] || REFUSED_.bad_mark);
      r.mark = R.bookingMarksCell(out.marks);
      ResponsesRepository.writeMark(form, r);
      var view = R.bookingMarksView(form, team, r.mark);
      return hidden ? linkView_(view, hidden, form) : view;
    });
    ResponsesNotify.afterChange(form);
    return saved;
  }

  return { save: save_, linkView: linkView_ };
})();
