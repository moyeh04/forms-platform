/**
 * The progress actions: a mark by the admin, a mark by an instructor link
 * that may mark, and a team reading its own progress with its key.
 */

var ProgressController = (function () {
  /**
   * Gives the marks of a team as the admin sees them: all of them.
   *
   * @param {!Object} progress The marks.
   * @return {!Object} The same marks.
   */
  function whole_(progress) {
    return progress;
  }

  /**
   * Answers the `admin.progress.mark` action.
   *
   * @param {!Object} req The request body.
   * @return {*} The answer, sent back as JSON.
   */
  function adminMark(req) {
    var form = FormsService.requireForm(req.slug || req.id);
    return { progress: ProgressService.mark(form, req, "a", whole_) };
  }

  /**
   * Answers the `progress.mine` action.
   *
   * @param {!Object} req The request body: `slug` and `key`.
   * @return {*} The answer, sent back as JSON.
   */
  function mine(req) {
    var form = FormsService.requireForm(String(req.slug || ""));
    return { progress: ProgressService.mine(form, req.key) };
  }

  return { adminMark, mine };
})();
