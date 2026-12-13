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
   * Computes a domain-separated salted irreversible member key scoped to one
   * form, booking, and viewer link when student codes are hidden.
   *
   * @param {?Object} form The booking form.
   * @param {string} submissionId The booking submission id.
   * @param {string} clientId The private link id.
   * @param {string} code Student code.
   * @return {string} Opaque member key prefixed with `m_`.
   */
  function memberKey_(form, submissionId, clientId, code) {
    var payload =
      Properties.pepper() +
      "|mark|" +
      (form ? form.id : "") +
      "|" +
      String(submissionId || "") +
      "|" +
      String(clientId || "") +
      "|" +
      code;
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
   * Resolves opaque `m_...` viewer member keys back to real student codes and
   * drops any raw code belonging to a redacted member before validation so
   * restricted viewers cannot probe or attribute marks by raw student code.
   *
   * @param {!Object} form The booking form.
   * @param {{form: !Object, data: ?Object}} team The resolved team behind the booking.
   * @param {*} rawMembers Incoming keyed members map.
   * @param {?{hidden: !Array<string>, submissionId: string, clientId: string}} opts Viewer scope.
   * @return {*} Normalized members map keyed by allowed student codes.
   */
  function resolveMembers_(form, team, rawMembers, opts) {
    if (!rawMembers || typeof rawMembers !== "object" || Array.isArray(rawMembers)) {
      return rawMembers;
    }
    if (!opts || !opts.hidden) return rawMembers;
    var hidden = opts.hidden;
    var hideCode = hidden.indexOf("code") !== -1;
    var hideMembers = hidden.indexOf("members") !== -1;
    var byToken = Object.create(null);
    var allowedRaw = Object.create(null);
    R.membersOf(team.form, team.data).forEach(function (p) {
      if (!p.code) return;
      if (hideCode || (hideMembers && !p.leader)) {
        byToken[memberKey_(form, opts.submissionId, opts.clientId, p.code)] = p.code;
      } else {
        allowedRaw[p.code] = true;
      }
    });
    var out = {};
    Object.keys(rawMembers).forEach(function (k) {
      if (!R.hasSafeMarkKey(rawMembers, k)) return;
      if (byToken[k]) out[byToken[k]] = rawMembers[k];
      else if (allowedRaw[k]) out[k] = rawMembers[k];
    });
    return out;
  }

  /**
   * Builds the domain change object from a request payload.
   *
   * @param {!Object} form The booking form.
   * @param {{form: !Object, data: ?Object}} team The resolved team behind the booking.
   * @param {!Object} req The request body.
   * @param {?{hidden: !Array<string>, submissionId: string, clientId: string}} opts Viewer scope.
   * @return {!Object} Change payload for `Rules.applyBookingMarks`.
   */
  function changeOf_(form, team, req, opts) {
    var out = { nowIso: Time.nowIso() };
    if (req.baseAt !== undefined) out.baseAt = req.baseAt;
    if (req.team !== undefined) out.team = req.team;
    if (req.members !== undefined) out.members = resolveMembers_(form, team, req.members, opts);
    return out;
  }

  /** Member profile keys redacted when hidden on a viewer link. */
  var REDACT_FIELDS_ = ["name", "code", "section", "level", "phone", "email"];

  /**
   * Redacts member identity and profile fields hidden by a private link,
   * attaching an opaque salted `key` wherever a member's code is stripped so
   * restricted reviewers can still save marks without exposing student codes.
   *
   * @param {!Object} view The marks view from `Rules.bookingMarksView`.
   * @param {?Object} form Booking form used to scope opaque keys.
   * @param {{hidden: !Array<string>, submissionId: string, clientId: string}} opts Link scope.
   * @return {!Object} The same view, redacted in place.
   */
  function linkView_(view, form, opts) {
    var hidden = (opts && opts.hidden) || [];
    var hideCode = hidden.indexOf("code") !== -1;
    var hideMembers = hidden.indexOf("members") !== -1;
    var hiddenFields = REDACT_FIELDS_.filter(function (k) {
      return hidden.indexOf(k) !== -1;
    });
    view.members.forEach(function (m) {
      var hideMate = hideMembers && !m.leader;
      if ((hideCode || hideMate) && m.code) {
        m.key = memberKey_(form || null, opts && opts.submissionId, opts && opts.clientId, m.code);
      }
      var keys = hideMate ? REDACT_FIELDS_ : hiddenFields;
      keys.forEach(function (k) {
        m[k] = "";
      });
    });
    return view;
  }

  /**
   * Saves a keyed change to the marks of one booking. Parent team lookup runs
   * outside the script lock, only the `mark` cell is written inside the lock,
   * conflict payloads respect `opts`, and sheet views are notified afterward.
   *
   * @param {!Object} form The form.
   * @param {!Object} req The request: `submissionId`, optional `baseAt`, `team`, `members`.
   * @param {{hidden: !Array<string>, submissionId: (string|undefined), clientId: string}=} opts
   *     Optional viewer link redaction and token scope.
   * @return {!Object} The saved marks view (redacted when `opts` is provided).
   * @throws {ApiError} `wrong_type`, `bad_mark`, `marks_changed`, or `submission_not_found`.
   */
  function save_(form, req, opts) {
    if (!R.marksOn(form)) ApiError.fail("wrong_type", REFUSED_.wrong_type);
    var teamOf = KeyBookingService.bookingTeams(form);
    var saved = Lock.withLock(function () {
      var r = liveBooking_(form, req.submissionId);
      var team = teamOf(r).team;
      var scope = opts
        ? { hidden: opts.hidden || [], submissionId: r.id, clientId: opts.clientId || "" }
        : null;
      var out = R.applyBookingMarks(form, team, r.mark, changeOf_(form, team, req, scope));
      if (out.problem === "marks_changed") {
        var latest = R.bookingMarksView(form, team, r.mark);
        if (scope) linkView_(latest, form, scope);
        ApiError.fail("marks_changed", REFUSED_.marks_changed, { marks: latest });
      }
      if (out.problem) ApiError.fail(out.problem, REFUSED_[out.problem] || REFUSED_.bad_mark);
      r.mark = R.bookingMarksCell(out.marks);
      ResponsesRepository.writeMark(form, r);
      var view = R.bookingMarksView(form, team, r.mark);
      return scope ? linkView_(view, form, scope) : view;
    });
    ResponsesNotify.afterChange(form);
    return saved;
  }

  return { save: save_, linkView: linkView_ };
})();
