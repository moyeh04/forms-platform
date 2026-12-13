/** The student actions: submit, look up, update and cancel a submission. */

var SubmissionsController = (function () {
  /**
   * Answers the `submit` action.
   *
   * @param {!Object} req The request body.
   * @return {*} The answer, sent back as JSON.
   */
  function submit(req) {
    var form = FormsService.requireForm(String(req.slug || ""));
    ResponsesRules.assertAcceptingSubmissions(form);
    var source = FormsBooking.keyBookingSource(form);
    var vform = source ? form : FormsPublic.validationForm(form);
    if (source) KeysService.assertAttemptAllowed(source);
    var data = source ? req.data : SubmissionsService.checkedAnswers(vform, req.data);
    var result = SubmissionsService.addSubmission(form, vform, data, {
      source: source,
      sourceKey: req.sourceKey,
      transfer: req.transfer,
    });
    var savedData = result.savedData;
    delete result.savedData;
    ResponsesNotify.afterChange(form);
    ResponsesNotify.afterSourceChange(form);
    result.emailed = ResponsesNotify.sendConfirmation(vform, result, savedData);
    return SubmissionsService.transferResult(vform, result, savedData);
  }

  /**
   * Answers the `lookup` action.
   *
   * @param {!Object} req The request body.
   * @return {*} The answer, sent back as JSON.
   */
  function lookup(req) {
    var form = FormsService.requireForm(String(req.slug || ""));
    var r = KeysService.findByKey(form, req.key);
    var locked = SubmissionsService.taskLocked(form);
    var scope = SubmissionsService.editScope(form);
    var submission = ResponsesService.publicSubmission(r);
    if (form.type === FormType.RESERVATION && FormsBooking.keyBookingSource(form)) {
      submission = KeyBookingService.publicBooking(form, r, submission);
    }
    return {
      submission: submission,
      transfers: TransfersView.teamTransfers(form, r),
      keyExpires: r.keyExpires,
      canEdit: !!scope,
      slotOnly: scope === "slot",
      canDelete: !!form.editKey.allowDelete && !locked,
      locked: locked,
      progress: Rules.progressForStudents(form) ? Rules.studentProgress(form, r.progress) : null,
    };
  }

  /**
   * Answers the `update` action.
   *
   * @param {!Object} req The request body.
   * @return {*} The answer, sent back as JSON.
   */
  function update(req) {
    var form = FormsService.requireForm(String(req.slug || ""));
    var found = KeysService.findByKey(form, req.key);
    SubmissionsService.assertTaskOpen(form);
    var scope = SubmissionsService.editScope(form);
    if (!scope) ApiError.fail("edit_disabled", "Editing is turned off for this form.");
    var vform = scope === "slot" ? form : FormsPublic.validationForm(form);
    var data =
      scope === "slot"
        ? KeyBookingService.movedBooking(vform, found.data, req.data || {})
        : SubmissionsService.checkedAnswers(vform, req.data);
    var asked = SubmissionsService.editSubmission(form, vform, found.id, {
      data: data,
      transfer: req.transfer,
      keyHash: found.keyHash,
    });
    ResponsesNotify.afterChange(form);
    ResponsesNotify.afterSourceChange(form);
    return SubmissionsService.transferResult(vform, { ref: found.ref, asked: asked }, data);
  }

  /**
   * Answers the `remove` action.
   *
   * @param {!Object} req The request body.
   * @return {*} The answer, sent back as JSON.
   */
  function remove(req) {
    var form = FormsService.requireForm(String(req.slug || ""));
    var found = KeysService.findByKey(form, req.key);
    if (!form.editKey.allowDelete)
      ApiError.fail("delete_disabled", "Deleting is turned off for this form.");
    SubmissionsService.assertTaskOpen(form);
    var cancelled = SubmissionsService.cancelSubmission(form, found.id, found.keyHash);
    if (!cancelled) ApiError.fail("bad_key", "That key is not right.");
    ResponsesNotify.afterChange(form);
    cancelled.changedChildren.forEach(ResponsesNotify.afterChange);
    return { removed: true, ref: found.ref };
  }

  return { submit, lookup, update, remove };
})();
