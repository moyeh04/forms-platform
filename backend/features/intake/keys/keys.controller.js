/** The admin actions on edit keys: list them and move their end date. */

var KeysController = (function () {
  /**
   * Answers the `admin.keys.list` action.
   *
   * @param {!Object} req The request body.
   * @return {*} The answer, sent back as JSON.
   */
  function list(req) {
    return { keys: KeysService.listKeys(FormsService.requireForm(req.slug || req.id)) };
  }

  /**
   * Answers the `admin.keys.extend` action.
   *
   * @param {!Object} req The request body.
   * @return {*} The answer, sent back as JSON.
   */
  function extend(req) {
    return KeysService.extendFromRequest(FormsService.requireForm(req.slug || req.id), req);
  }

  return { list, extend };
})();
