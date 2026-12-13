/**
 * The admin booking mark action.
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

  return { adminSave };
})();
