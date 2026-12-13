/** The list actions of the admin: read, fill, make, rename and delete lists. */

var ListsController = (function () {
  /**
   * Answers the `admin.lists.get` action.
   *
   * @return {*} The answer, sent back as JSON.
   */
  function get() {
    return ListsService.adminLists();
  }

  /**
   * Answers the `admin.lists.set` action.
   *
   * @param {!Object} req The request body.
   * @return {*} The updated lists view.
   */
  function set(req) {
    return ListsService.setValues(req.key, req.values || []);
  }

  /**
   * Answers the `admin.lists.create` action: a new list with a name, a kind,
   * and the choices to start with (empty, or a copy of another list).
   *
   * @param {!Object} req The request body.
   * @return {*} The answer, sent back as JSON.
   */
  function create(req) {
    return ListsService.createList(req.name, req.kind, req.copyOf);
  }

  /**
   * Answers the `admin.lists.rename` action.
   *
   * @param {!Object} req The request body.
   * @return {*} The updated lists view.
   */
  function rename(req) {
    return ListsService.renameList(req.key, req.name);
  }

  /**
   * Answers the `admin.lists.remove` action: only a list an admin made, and
   * only while no form asks it.
   *
   * @param {!Object} req The request body.
   * @return {*} The updated lists view.
   */
  function remove(req) {
    return ListsService.removeList(req.key);
  }

  return { get, set, create, rename, remove };
})();
