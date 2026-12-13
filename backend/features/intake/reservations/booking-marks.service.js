/**
 * The marks of bookings: a change to the team mark and the individual
 * marks of one booking, saved inside the lock, and
 * the marks as a private link may see them.
 */

var BookingMarksService = (function () {
  /** The sentence of each reason a change is refused. */
  var REFUSED_ = {
    bad_mark: "A mark must be a number from 0 to its maximum.",
    wrong_type: "Only booking forms take marks.",
  };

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
   * Reads the change a request asks for: `team` and `members`, each
   * optional.
   *
   * @param {!Object} req The request body.
   * @return {!Object} The change.
   */
  function changeOf_(req) {
    var out = {};
    if (req.team !== undefined) out.team = req.team;
    if (Array.isArray(req.members)) out.members = req.members;
    return out;
  }

  /**
   * Saves a change to the marks of one booking. The booking is read again
   * inside the lock, so the last change wins.
   *
   * @param {!Object} form The form.
   * @param {!Object} req The request: `submissionId`, `team` and `members`.
   * @return {!Object} The marks of the booking after the change, with its
   *     members, as `Rules.bookingMarksView` gives them.
   * @throws {ApiError} `wrong_type`, `bad_mark` or `submission_not_found`.
   */
  function save_(form, req) {
    if (!Rules.marksOn(form)) ApiError.fail("wrong_type", REFUSED_.wrong_type);
    return Lock.withLock(function () {
      var r = liveBooking_(form, req.submissionId);
      var team = KeyBookingService.bookingTeams(form)(r).team;
      var out = Rules.applyBookingMarks(form, team, r.mark, changeOf_(req));
      if (out.problem) ApiError.fail(out.problem, REFUSED_[out.problem]);
      r.mark = Rules.bookingMarksCell(out.marks);
      ResponsesRepository.saveResponse(form, r);
      return Rules.bookingMarksView(form, team, r.mark);
    });
  }

  /**
   * Gives the marks of a booking as a private link sees them: the names
   * and codes of the members only when the link shows those columns.
   *
   * @param {!Object} view The marks, as `Rules.bookingMarksView` gives them.
   * @param {!Array<string>} hidden The columns the link hides.
   * @return {!Object} The same marks, changed in place.
   */
  function linkView_(view, hidden) {
    var hideName = hidden.indexOf("name") !== -1;
    var hideCode = hidden.indexOf("code") !== -1;
    var hideMembers = hidden.indexOf("members") !== -1;
    view.members.forEach(function (m) {
      var hideMate = hideMembers && !m.leader;
      if (hideName || hideMate) m.name = "";
      if (hideCode || hideMate) m.code = "";
    });
    return view;
  }

  return { save: save_, linkView: linkView_ };
})();
