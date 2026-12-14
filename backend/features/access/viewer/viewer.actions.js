/**
 * Mutating and rubric-usage actions for private links: review steps,
 * client mark criteria configuration, and non-PII booking marks usage.
 */

var ViewerActions = (function () {
  /**
   * Sets the status of one review step of a submission and notifies views.
   *
   * @param {!Object} form The form.
   * @param {string} submissionId The id of the submission.
   * @param {string} stepId The review step.
   * @param {string} status Its new status.
   * @throws {ApiError} `submission_not_found`.
   */
  function reviewSubmission_(form, submissionId, stepId, status) {
    Lock.withLock(() => {
      var r = ResponsesRepository.readResponses(form).find((x) => x.id === submissionId);
      if (!r) ApiError.fail("submission_not_found", "That submission does not exist.");
      ResponsesReview.setReviewStep(form, r, stepId, status);
      ResponsesRepository.saveResponse(form, r);
    });
    ResponsesNotify.afterChange(form);
  }

  /**
   * Computes non-PII grading counts per criterion from already-memoized rows.
   *
   * @param {!Object} form The reservation form.
   * @return {!Object} `{gradedBookings, byCriterion}` usage summary.
   */
  function marksUsage_(form) {
    return Rules.marksUsage(form, ResponsesRepository.readResponses(form));
  }

  /**
   * Re-checks live form status and marks eligibility inside `Lock.withLock`.
   *
   * @param {!Object} fresh Freshly loaded form row.
   * @throws {ApiError} `forbidden` or `wrong_type`.
   */
  function checkMarksWritable_(fresh) {
    if (fresh.status === FormStatus.DRAFT || fresh.status === FormStatus.ARCHIVED) {
      ApiError.fail("forbidden", "You do not have access to this form.");
    }
    if (fresh.type !== FormType.RESERVATION || !Rules.marksOn(fresh)) {
      ApiError.fail("wrong_type", "Marks are not enabled on this form.");
    }
  }

  /**
   * Saves updated mark criteria on a reservation form for an authorized
   * client link. Forces `enabled: true` and updates ONLY `form.marks`.
   *
   * @param {!Object} form The reservation form.
   * @param {!Object} req Request body carrying `marks` and required `base`.
   * @return {{marks: !Object, updatedAt: string, usage: !Object}} Saved rubric.
   * @throws {ApiError} `bad_scale`, `stale`, `forbidden`, or `wrong_type`.
   */
  function configureMarks_(form, req) {
    if (!req.marks || typeof req.marks !== "object" || Array.isArray(req.marks)) {
      ApiError.fail("bad_scale", "Provide mark criteria to save.");
    }
    var base = String(req.base || "").trim();
    if (!base) ApiError.fail("stale", "Reload the latest mark criteria before saving.");
    var next = {
      enabled: true,
      criteria: Array.isArray(req.marks.criteria) ? req.marks.criteria : [],
    };
    var saved = FormsPatch.updateForm(form.id, { marks: next }, base, checkMarksWritable_);
    ResponsesNotify.afterChange(saved);
    return {
      marks: saved.marks,
      updatedAt: saved.updatedAt,
      usage: marksUsage_(saved),
    };
  }

  return {
    reviewSubmission: reviewSubmission_,
    marksUsage: marksUsage_,
    configureMarks: configureMarks_,
  };
})();
