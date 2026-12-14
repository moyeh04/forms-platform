/**
 * The admin actions on submissions: list, edit, delete and reset or show a
 * key.
 */

var AdminSubmissionsController = (function () {
  /**
   * Answers the `admin.submissions` action.
   *
   * @param {!Object} req The request body.
   * @return {*} The answer, sent back as JSON.
   */
  function submissions(req) {
    var form = FormsService.requireForm(req.slug || req.id);
    var loaded = AdminSubmissionsService.adminSubmissions(form, !!req.includeDeleted);
    var out = {
      form: form,
      submissions: loaded.rows,
      transfers: TransfersView.adminTransfers(form, loaded.rows),
    };
    if (form.type === FormType.RESERVATION) {
      out.today = Time.todayIso();
      out.clockNow = Time.clockNow();
    }
    if (loaded.parentForm) {
      out.unbooked = loaded.unbooked;
      out.parentForm = loaded.parentForm;
    }
    if (form.matching?.enabled) {
      var match = MatchingService.matchList(form);
      out.matching = {
        requests: match.requests,
        notRequested: match.notRequested,
      };
    }
    return out;
  }

  /**
   * Answers the `admin.submission.update` action.
   *
   * @param {!Object} req The request body.
   * @return {*} The answer, sent back as JSON.
   */
  function update(req) {
    var form = FormsService.requireForm(req.slug || req.id);
    var patch = req.patch || {};
    var vform = patch.data ? FormsPublic.validationForm(form) : form;
    var changedData = AdminSubmissionsService.patchSubmission(form, vform, req.submissionId, patch);
    ResponsesNotify.afterChange(form);
    if (changedData) ResponsesNotify.afterSourceChange(form);
    return { updated: true, dataChanged: changedData };
  }

  /**
   * Answers the `admin.submission.delete` action.
   *
   * @param {!Object} req The request body.
   * @return {*} The answer, sent back as JSON.
   */
  function remove(req) {
    var form = FormsService.requireForm(req.slug || req.id);
    var cancelled = SubmissionsService.cancelSubmission(form, req.submissionId);
    if (!cancelled) ApiError.fail("submission_not_found", "That submission does not exist.");
    ResponsesNotify.afterChange(form);
    cancelled.changedChildren.forEach(ResponsesNotify.afterChange);
    return { deleted: true };
  }

  /**
   * Answers the `admin.submission.resetKey` action.
   *
   * @param {!Object} req The request body.
   * @return {*} The answer, sent back as JSON.
   */
  function resetKey(req) {
    var form = FormsService.requireForm(req.slug || req.id);
    return AdminSubmissionsService.resetKey(form, req.submissionId);
  }

  /**
   * Answers the `admin.submission.key` action: the admin reads a student's
   * current key, for example when the student lost it.
   *
   * @param {!Object} req The request body.
   * @return {*} The answer, sent back as JSON.
   */
  function submissionKey(req) {
    var form = FormsService.requireForm(req.slug || req.id);
    return AdminSubmissionsService.shownKey(form, req.submissionId);
  }

  /**
   * Answers the `admin.submission.acceptSize` action: records or clears a
   * small-team size exception on one live team submission.
   *
   * @param {!Object} req The request body.
   * @return {*} The answer, sent back as JSON.
   */
  function acceptSize(req) {
    var form = FormsService.requireForm(req.slug || req.id);
    if (!Rules.fieldByRole(form, "team_size")) {
      ApiError.fail("wrong_type", "This form does not track team size.");
    }
    return TeamsService.acceptSmallTeam(form, req.submissionId, !!req.accepted, "admin");
  }

  return { submissions, update, remove, resetKey, submissionKey, acceptSize };
})();
