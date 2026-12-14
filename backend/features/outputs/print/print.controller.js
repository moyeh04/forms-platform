/** The print actions of the admin. */

var PrintController = (function () {
  /**
   * Answers the `admin.print.reservations` action.
   *
   * @param {!Object} req The request body.
   * @return {*} The answer, sent back as JSON.
   */
  function reservations(req) {
    var form = FormsService.requireForm(req.slug || req.id);
    if (form.type !== FormType.RESERVATION)
      ApiError.fail("wrong_type", "Only reservation forms have days to print.");
    return PrintService.printResult(
      form,
      PrintService.printReservations(
        form,
        String(req.dayId || ""),
        !!req.includeEmpty,
        req.columns,
      ),
    );
  }

  /**
   * Answers the `admin.print.teamList` action for team and task forms.
   *
   * @param {!Object} req The request body.
   * @return {*} The answer, sent back as JSON.
   */
  function teamList(req) {
    var form = FormsService.requireForm(req.slug || req.id);
    if (!Rules.isTeamForm(form))
      ApiError.fail("wrong_type", "Only team and task forms have a team list.");
    return PrintService.printResult(form, PrintService.printTeamList(form, req.columns));
  }

  /**
   * Answers the `admin.print.marks` action for reservation forms with marks on.
   *
   * @param {!Object} req The request body.
   * @return {*} The answer, sent back as JSON.
   */
  function marks(req) {
    var form = FormsService.requireForm(req.slug || req.id);
    if (!Rules.marksOn(form)) ApiError.fail("wrong_type", "Marks are not enabled on this form.");
    return PrintService.printResult(form, PrintService.printMarks(form, req.columns));
  }

  return { reservations, teamList, marks };
})();
