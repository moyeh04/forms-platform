/**
 * The admin side of submissions: the list, changes to review, status and
 * answers, and resetting or showing a key.
 */

var AdminSubmissionsService = (function () {
  var [R, AE] = [Rules, ApiError];

  /**
   * Finds a submission among rows.
   *
   * @param {!Array<!Object>} rows The submissions.
   * @param {*} id The id to find.
   * @return {!Object} The submission.
   * @throws {ApiError} `submission_not_found` when none has the id.
   */
  function requireSubmission_(rows, id) {
    var r = rows.find((x) => x.id === id);
    if (!r) AE.fail("submission_not_found", "That submission does not exist.");
    return r;
  }

  /**
   * Lists the submissions of a form for the admin, with team numbers and live
   * parent overlays, plus unbooked parent teams for key-booked reservations
   * using the same single parent-sheet read.
   *
   * @param {!Object} form The form.
   * @param {boolean} includeDeleted True to keep cancelled ones.
   * @return {{rows: !Array<!Object>, unbooked: ?Array<!Object>, parentForm: ?Object}}
   *     Submissions and optional unbooked parent teams.
   */
  function adminSubmissions_(form, includeDeleted) {
    var [kb, ka] = [KeyBookingService, KeyBookingAdmin];
    var booking = form.type === FormType.RESERVATION;
    var membersField = booking ? R.fieldByRole(form, "members") : null;
    var noMembers = booking && !(membersField && membersField.enabled !== false);
    var idx = booking ? kb.bookingIndex(form) : null;
    var matchedRefs = Object.create(null);
    var rows = TeamNumbers.numberedResponses(form, includeDeleted).map((r) => {
      var view = ResponsesService.adminView(r);
      if (idx) {
        var parent = idx.matchParent(r);
        ka.overlayBooking(form, view, kb.resolvedBooking(form, idx.source, r, parent), noMembers);
        if (!r.deleted && parent && parent.ref) matchedRefs[parent.ref] = true;
        var src = r.data && r.data._source;
        if (!r.deleted && src && src.ref) matchedRefs[src.ref] = true;
      }
      return view;
    });
    if (!idx || !idx.source) return { rows: rows, unbooked: null, parentForm: null };
    return {
      rows: rows,
      unbooked: ka.unbookedTeams(idx.source, matchedRefs),
      parentForm: { id: idx.source.id, slug: idx.source.slug, title: idx.source.title },
    };
  }

  /**
   * Lists the submissions of a form for the admin, with their team numbers.
   *
   * @param {!Object} form The form.
   * @param {boolean} includeDeleted True to keep cancelled ones.
   * @return {!Array<!Object>} The admin views.
   */
  function adminRows_(form, includeDeleted) {
    return adminSubmissions_(form, includeDeleted).rows;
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
    var steps = (form.review && form.review.steps) || [];
    var ids = steps.map((s) => s.id);
    Object.keys(review).forEach((k) => {
      if (ids.indexOf(k) === -1) AE.fail("bad_step", "Unknown review step.");
    });
    steps.forEach((s) => {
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
      AE.fail("bad_status", "Unknown status.");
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
    var slotField = vform.type === FormType.RESERVATION ? R.fieldByRole(vform, "slot") : null;
    var keys = Object.keys(answers || {});
    var slotMove = !!(slotField && keys.length === 1 && keys[0] === slotField.id);
    var nextData;
    if (slotMove) {
      nextData = KeyBookingService.movedBooking(vform, r.data, answers);
    } else {
      var v = R.validateSubmission(vform, answers);
      if (!v.ok) AE.fail("invalid", "Some answers need fixing.", v.errors);
      nextData = v.data;
      if (r.data && r.data._source) nextData._source = r.data._source;
      if (r.data && r.data._manual && !nextData._source) nextData._manual = true;
      if (
        r.data &&
        r.data._sizeAccepted &&
        R.membersOf(vform, nextData).length >= R.membersOf(vform, r.data).length
      ) {
        nextData._sizeAccepted = r.data._sizeAccepted;
      }
    }
    var keyBooking = !!(
      (nextData._source && nextData._source.ref) ||
      FormsBooking.keyBookingSource(vform)
    );
    ResponsesRules.checkLimits(vform, nextData, live, { selfId: r.id, keyBooking: keyBooking });
    r.data = nextData;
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
    var rr = ResponsesRepository;
    return Lock.withLock(function () {
      var f = FormsPublic.formsInLock(form, vform);
      var live = rr.readResponses(f.form);
      var r = requireSubmission_(live, id);
      if (patch.review) patchReview_(f.form, r, patch.review);
      if (patch.status !== undefined) patchStatus_(r, patch.status);
      if (patch.data) patchData_(f.vform, r, patch.data, live);
      rr.saveResponse(f.form, r);
      if (patch.data) TransfersService.closeUnheldFrom(f.form, r);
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
    var [rr, ks] = [ResponsesRepository, KeysService];
    return Lock.withLock(function () {
      var rows = rr.readResponses(form);
      var r = requireSubmission_(rows, id);
      var k = ks.issueKey(form, rows);
      r.keyHash = k.hash;
      r.keySeal = ks.sealKey(form, r.id, k.key);
      r.keyExpires = ks.keyExpiry(form);
      rr.saveResponse(form, r);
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
    var ks = KeysService;
    var r = requireSubmission_(ResponsesRepository.readResponses(form), id);
    var key = ks.unsealKey(form, r.id, r.keySeal);
    if (!key || ks.keyHash(form, key) !== r.keyHash) {
      AE.fail(
        "key_unknown",
        "This key was issued before keys could be shown. " +
          "Reset it to give the student a new one you can see.",
      );
    }
    return { key: key, keyExpires: r.keyExpires, ref: r.ref, expired: ks.keyExpired(r) };
  }

  return {
    adminSubmissions: adminSubmissions_,
    adminRows: adminRows_,
    patchSubmission: patchSubmission_,
    resetKey: resetKey_,
    shownKey: shownKey_,
  };
})();
