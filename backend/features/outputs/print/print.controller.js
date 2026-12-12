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
      PrintService.printReservations(form, String(req.dayId || ""), !!req.includeEmpty),
    );
  }

  /**
   * Answers the `admin.print.teamList` action: a booking form prints its
   * teams with their marks.
   *
   * @param {!Object} req The request body.
   * @return {*} The answer, sent back as JSON.
   */
  function teamList(req) {
    var form = FormsService.requireForm(req.slug || req.id);
    if (Rules.marksOn(form)) return PrintService.printResult(form, PrintService.printMarks(form));
    if (!TeamsService.isTeamForm(form))
      ApiError.fail("wrong_type", "Only team and task forms have a team list.");
    return PrintService.printResult(form, PrintService.printTeamList(form));
  }

  return { reservations, teamList };
})();
