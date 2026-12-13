/**
 * The admin side of submissions: the list, changes to review, status and
 * answers, and resetting or showing a key.
 */

var AdminSubmissionsService = (function () {
  /**
   * Finds a submission among rows.
   *
   * @param {!Array<!Object>} rows The submissions.
   * @param {*} id The id to find.
   * @return {!Object} The submission.
   * @throws {ApiError} `submission_not_found` when none has the id.
   */
  function requireSubmission_(rows, id) {
    var r = rows.find(function (x) {
      return x.id === id;
    });
    if (!r) ApiError.fail("submission_not_found", "That submission does not exist.");
    return r;
  }

  /**
   * Copies live parent registration values onto a booking's admin view so
   * handovers, title edits, and Drive link updates appear everywhere.
   *
   * @param {!Object} form The reservation form.
   * @param {!Object} view The booking view, updated in place.
   * @param {!Object} behind Resolved parent data from `bookingTeams`.
   * @param {boolean} noMembers True when the reservation hides teammates.
   */
  function overlayBooking_(form, view, behind, noMembers) {
    var data = Object.assign({}, view.data);
    ["name", "code", "phone", "email", "title"].forEach(function (role) {
      if (!behind[role]) return;
      view[role] = behind[role];
      var fd = Rules.fieldByRole(form, role);
      if (fd) data[fd.id] = behind[role];
    });
    if (behind.level && data.level !== undefined) data.level = behind.level;
    if (behind.section && data.section !== undefined) data.section = behind.section;
    var linkField =
      Rules.fieldByRole(form, "link") || (form.fields || []).find((f) => f.type === "drive_link");
    if (linkField && (behind.parentRef || behind.link)) data[linkField.id] = behind.link;
    view.link = behind.link;
    if (behind.parentRef) view.parentRef = behind.parentRef;
    view.teamMembers = behind.members;
    view.marks = Rules.bookingMarksView(form, behind.team, view.mark);
    if (noMembers) {
      data.members = [];
      view.members = "";
    } else if (behind.parentRef) {
      data.members = behind.teammates;
      view.members = behind.teammates
        .map(function (m) {
          return m.name + " (" + m.code + ")";
        })
        .join("; ");
    }
    view.data = data;
  }

  /**
   * Lists the submissions of a form for the admin, with their team numbers.
   * A reservation form with its teammates turned off shows none. A booking
   * carries the live parent registration fields, project link, and marks.
   *
   * @param {!Object} form The form.
   * @param {boolean} includeDeleted True to keep cancelled ones.
   * @return {!Array<!Object>} The admin views.
   */
  function adminRows_(form, includeDeleted) {
    var booking = form.type === FormType.RESERVATION;
    var membersField = booking ? Rules.fieldByRole(form, "members") : null;
    var noMembers = booking && !(membersField && membersField.enabled !== false);
    var teamOf = booking ? KeyBookingService.bookingTeams(form) : null;
    return TeamNumbers.numberedResponses(form, includeDeleted).map(function (r) {
      var view = ResponsesService.adminView(r);
      if (teamOf) overlayBooking_(form, view, teamOf(r), noMembers);
      return view;
    });
  }

  /**
   * Applies the review steps of an admin change.
   *
   * @param {!Object} form The form.
   * @param {!Object} r The submission, changed in place.
   * @param {!Object<string, string>} review The new status of some steps.
   * @throws {ApiError} `bad_step` for a step the form does not have.
   */
  function patchReview_(form, r, review) {
    var steps = form.review?.steps || [];
    var ids = steps.map(function (s) {
      return s.id;
    });
    Object.keys(review).forEach(function (k) {
      if (ids.indexOf(k) === -1) ApiError.fail("bad_step", "Unknown review step.");
    });
    steps.forEach(function (s) {
      if (review[s.id] !== undefined) ResponsesReview.setReviewStep(form, r, s.id, review[s.id]);
    });
  }

  /**
   * Sets the status of a submission.
   *
   * @param {!Object} r The submission, changed in place.
   * @param {*} status The new status.
   * @throws {ApiError} `bad_status` for an unknown status.
   */
  function patchStatus_(r, status) {
    if (ResponsesRepository.SUBMISSION_STATUSES.indexOf(status) === -1)
      ApiError.fail("bad_status", "Unknown status.");
    r.status = status;
  }

  /**
   * Replaces the answers of a submission with checked ones.
   *
   * @param {!Object} vform The form as it validates.
   * @param {!Object} r The submission, changed in place.
   * @param {!Object} answers The new answers.
   * @param {!Array<!Object>} live The live submissions.
   * @throws {ApiError} `invalid`, or a broken limit.
   */
  function patchData_(vform, r, answers, live) {
    var v = Rules.validateSubmission(vform, answers);
    if (!v.ok) ApiError.fail("invalid", "Some answers need fixing.", v.errors);
    if (r.data?._source) v.data._source = r.data._source;
    if (r.data?._manual && !v.data._source) v.data._manual = true;
    if (r.data?._sizeAccepted) v.data._sizeAccepted = r.data._sizeAccepted;
    var keyBooking = !!(v.data._source?.ref || FormsBooking.keyBookingSource(vform));
    ResponsesRules.checkLimits(vform, v.data, live, { selfId: r.id, keyBooking: keyBooking });
    r.data = v.data;
    ResponsesService.applyDerived(vform, r);
  }

  /**
   * Applies an admin change to a submission: review steps, status and
   * answers.
   *
   * @param {!Object} form The form.
   * @param {!Object} vform The form as it validates.
   * @param {*} id The id of the submission.
   * @param {!Object} patch The change.
   * @return {boolean} True when the answers changed.
   * @throws {ApiError} `submission_not_found`, `bad_step`, `bad_status` or
   *     `invalid`.
   */
  function patchSubmission_(form, vform, id, patch) {
    return Lock.withLock(function () {
      var live = ResponsesRepository.readResponses(form);
      var r = requireSubmission_(live, id);
      if (patch.review) patchReview_(form, r, patch.review);
      if (patch.status !== undefined) patchStatus_(r, patch.status);
      if (patch.data) patchData_(vform, r, patch.data, live);
      ResponsesRepository.saveResponse(form, r);
      if (patch.data) TransfersService.closeUnheldFrom(form, r);
      return !!patch.data;
    });
  }

  /**
   * Gives a submission a new key.
   *
   * @param {!Object} form The form.
   * @param {*} id The id of the submission.
   * @return {{key: string, keyExpires: string, ref: string}} The new key.
   */
  function resetKey_(form, id) {
    return Lock.withLock(function () {
      var rows = ResponsesRepository.readResponses(form);
      var r = requireSubmission_(rows, id);
      var k = KeysService.issueKey(form, rows);
      r.keyHash = k.hash;
      r.keySeal = KeysService.sealKey(form, r.id, k.key);
      r.keyExpires = KeysService.keyExpiry(form);
      ResponsesRepository.saveResponse(form, r);
      return { key: k.key, keyExpires: r.keyExpires, ref: r.ref };
    });
  }

  /**
   * Opens the current key of a submission, for example when the student
   * lost it.
   *
   * @param {!Object} form The form.
   * @param {*} id The id of the submission.
   * @return {!Object} The key, its end, the ref and whether it ended.
   * @throws {ApiError} `key_unknown` for a key issued before keys were
   *     sealed.
   */
  function shownKey_(form, id) {
    var r = requireSubmission_(ResponsesRepository.readResponses(form), id);
    var key = KeysService.unsealKey(form, r.id, r.keySeal);
    if (!key || KeysService.keyHash(form, key) !== r.keyHash)
      ApiError.fail(
        "key_unknown",
        "This key was issued before keys could be shown. " +
          "Reset it to give the student a new one you can see.",
      );
    return {
      key: key,
      keyExpires: r.keyExpires,
      ref: r.ref,
      expired: KeysService.keyExpired(r),
    };
  }

  return {
    adminRows: adminRows_,
    patchSubmission: patchSubmission_,
    resetKey: resetKey_,
    shownKey: shownKey_,
  };
})();
