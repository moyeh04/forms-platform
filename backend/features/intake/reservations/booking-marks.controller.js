/**
 * The booking mark actions: a change by the admin, and a change by a
 * private link that may review and shows the Mark column.
 */

var BookingMarksController = (function () {
  /**
   * Answers the `admin.marks.save` action.
   *
   * @param {!Object} req The request body.
   * @return {*} The answer, sent back as JSON.
   */
  function adminSave(req) {
    var form = FormsService.requireForm(req.slug || req.id);
    return { marks: BookingMarksService.save(form, req) };
  }

  /**
   * Answers the `viewer.marks.save` action. Only a link that may review and
   * does not hide the Mark column changes marks.
   *
   * @param {!Object} req The request body.
   * @param {!Object} client The private link, checked by the router.
   * @return {*} The answer, sent back as JSON.
   */
  function viewerSave(req, client) {
    var form = ViewerService.requireClientForm(client, req.slug);
    if (!client.canReview || client.hiddenColumns.indexOf("mark") !== -1) {
      ApiError.fail("forbidden", "This link cannot change marks.");
    }
    var view = BookingMarksService.save(form, req);
    return { marks: BookingMarksService.linkView(view, client.hiddenColumns) };
  }

  return { adminSave, viewerSave };
})();
