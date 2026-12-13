/** The transfer actions of the team leader and of the admin. */

var TransfersController = (function () {
  /**
   * Answers the `transfer.decide` action.
   *
   * @param {!Object} req The request body.
   * @return {*} The answer, sent back as JSON.
   */
  function transferDecide(req) {
    var form = FormsService.requireForm(String(req.slug || ""));
    var found = KeysService.findByKey(form, req.key);
    var out = Lock.withLock(function () {
      return TransferDecision.decide(form, req.id, {
        approve: !!req.approve,
        by: "leader",
        fromId: found.id,
        keyHash: found.keyHash,
        next: req.handover,
      });
    });
    ResponsesNotify.afterChange(form);
    TransfersMail.mailDecision(form, out);
    var fresh = TransfersService.findTeam(form, found.id);
    return {
      submission: SubmissionsService.publicSubmission(fresh),
      transfers: TransfersView.teamTransfers(form, fresh),
      underMin: out.underMin,
    };
  }

  /**
   * Answers the `transfer.cancel` action.
   *
   * @param {!Object} req The request body.
   * @return {*} The answer, sent back as JSON.
   */
  function cancel(req) {
    var form = FormsService.requireForm(String(req.slug || ""));
    var found = KeysService.findByKey(form, req.key);
    Lock.withLock(function () {
      TransfersService.cancelTransfer(form, req.id, found.id, found.keyHash);
    });
    return { transfers: TransfersView.teamTransfers(form, found) };
  }

  /**
   * Answers the `admin.transfer.decide` action.
   *
   * @param {!Object} req The request body.
   * @return {*} The answer, sent back as JSON.
   */
  function adminTransferDecide(req) {
    var form = FormsService.requireForm(req.slug || req.id);
    var out = Lock.withLock(function () {
      return TransferDecision.decide(form, req.transfer, {
        approve: !!req.approve,
        by: "admin",
        fromId: "",
        next: req.handover,
        cancelEmpty: !!req.cancelEmpty,
      });
    });
    ResponsesNotify.afterChange(form);
    TransfersMail.mailDecision(form, out);
    return {
      transfers: TransfersView.adminTransfers(form),
      underMin: out.underMin,
      cancelled: out.cancelled || "",
    };
  }

  return { transferDecide, cancel, adminTransferDecide };
})();
