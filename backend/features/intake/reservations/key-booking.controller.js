/**
 * The booking actions: the team behind a key, and the next week of bookings.
 */

var KeyBookingController = (function () {
  /**
   * Answers the `bookingTeam` action.
   *
   * @param {!Object} req The request body.
   * @return {*} The answer, sent back as JSON.
   */
  function bookingTeam(req) {
    var form = FormsService.requireForm(String(req.slug || ""));
    ResponsesRules.assertAcceptingSubmissions(form);
    return KeyBookingService.bookingTeam(form, req.key);
  }

  /**
   * Answers the `admin.bookings.next` action.
   *
   * @param {!Object} req The request body.
   * @return {*} The answer, sent back as JSON.
   */
  function next(req) {
    return KeyBookingSeries.createNext(FormsService.requireForm(req.source), req.title);
  }

  return { bookingTeam, next };
})();
