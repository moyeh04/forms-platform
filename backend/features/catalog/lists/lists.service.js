/** The lists of the registry: read, fill, make, rename and delete them. */

var ListsService = (function () {
  /** The longest name a list may have. */
  var MAX_NAME_LENGTH_ = 60;

  /** The longest key made from a list name. */
  var MAX_KEY_LENGTH_ = 30;

  /** The first number added to a key another list has. */
  var FIRST_KEY_SUFFIX_ = 2;

  /** Injected collaborators wired from the composition root (`routes.js`). */
  var hooks_ = { listForms: null };

  /**
   * Wires cross-feature dependencies from the composition root.
   *
   * @param {{listForms: (function(): !Array<!Object>|undefined)}} deps Hook map.
   */
  function configure(deps) {
    if (deps && deps.listForms) hooks_.listForms = deps.listForms;
  }

  /**
   * Returns a required composition-root hook or throws loudly if unwired.
   *
   * @param {string} name Hook name.
   * @return {!Function} Configured callback.
   */
  function requireHook_(name) {
    if (!hooks_[name]) throw new Error("ListsService." + name + " not configured");
    return hooks_[name];
  }

  /**
   * Says whether some fields, or nested member fields, read a list.
   *
   * @param {?Array<!Object>} fields The fields.
   * @param {string} key The key of the list.
   * @return {boolean} True when one of them reads it.
   */
  function fieldsUse_(fields, key) {
    return (fields || []).some(function (f) {
      return f.list === key || fieldsUse_(f.fields, key);
    });
  }

  /**
   * Filters forms whose questions, or member questions, read a list.
   *
   * @param {!Array<!Object>} forms Every form.
   * @param {string} key The key of the list.
   * @return {!Array<!Object>} The forms using the list.
   */
  function formsUsingList_(forms, key) {
    return forms.filter(function (f) {
      return fieldsUse_(f.fields, key);
    });
  }

  /**
   * Says whether an object has a key of its own.
   *
   * @param {!Object} object The object.
   * @param {string} key The key.
   * @return {boolean} True when the key is the object's own.
   */
  function hasKey_(object, key) {
    return Object.keys(object).indexOf(key) !== -1;
  }

  /**
   * Reads every list and the name and kind of each list an admin made.
   *
   * @return {{lists: !Object, info: !Object}} The lists and their info.
   */
  function listsView_() {
    return {
      lists: ListsRepository.readLists(),
      info: ListsRepository.readListInfo(),
    };
  }

  /**
   * Checks that a key names a list.
   *
   * @param {*} key The key.
   * @return {string} The key.
   * @throws {ApiError} `list_not_found` when there is no such list.
   */
  function requireList_(key) {
    key = String(key || "");
    if (!key || key.charAt(0) === "_" || !hasKey_(ListsRepository.readLists(), key))
      ApiError.fail("list_not_found", "There is no such list.");
    return key;
  }

  /**
   * Gives the name a list is shown with.
   *
   * @param {string} key The key of the list.
   * @param {!Object} info The info of the lists an admin made.
   * @return {string} The name, or an empty string.
   */
  function shownName_(key, info) {
    return info[key]?.name || ListsRepository.BUILTIN_LIST_NAMES[key] || "";
  }

  /**
   * Cleans a list name as the admin typed it, cut to length.
   *
   * @param {*} name The typed name.
   * @param {!Object} lists Every list.
   * @param {!Object} info The info of the lists an admin made.
   * @param {string=} self The key of the list being renamed.
   * @return {string} The name.
   * @throws {ApiError} `list_name` when it is empty, `list_name_taken` when
   *     another list has it.
   */
  function freeListName_(name, lists, info, self) {
    name = String(name || "")
      .trim()
      .slice(0, MAX_NAME_LENGTH_);
    if (!name) ApiError.fail("list_name", "Give the list a name.");
    var taken = Object.keys(lists).some(function (k) {
      return k !== self && shownName_(k, info).toLowerCase() === name.toLowerCase();
    });
    if (taken) ApiError.fail("list_name_taken", "Another list has that name.");
    return name;
  }

  /**
   * Makes a key for a new list from its name, one no list has.
   *
   * @param {string} name The name of the list.
   * @param {!Object} lists Every list.
   * @return {string} The key.
   */
  function freeKey_(name, lists) {
    var base =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, MAX_KEY_LENGTH_) || "list";
    var key = base;
    var n = FIRST_KEY_SUFFIX_;
    while (hasKey_(lists, key) || hasKey_(ListsRepository.BUILTIN_LIST_KINDS, key))
      key = base + "_" + n++;
    return key;
  }

  /**
   * Reads every list, custom list metadata, and forms for the admin Lists tab.
   *
   * @return {{lists: !Object, info: !Object, forms: !Array<!Object>}} Payload.
   */
  function adminLists_() {
    return Object.assign(listsView_(), { forms: requireHook_("listForms")() });
  }

  /**
   * Replaces the choices of a list under the lock and returns the updated view.
   *
   * @param {*} key The key of the list.
   * @param {!Array<*>} values The new choices.
   * @return {{lists: !Object, info: !Object}} Updated lists view.
   */
  function setValues_(key, values) {
    return Lock.withLock(function () {
      ListsRepository.saveList(requireList_(key), ListsRules.normalizeListValues(values));
      return listsView_();
    });
  }

  /**
   * Makes a new list under the lock and returns the updated view with its key.
   *
   * @param {*} name Its name.
   * @param {*} kind Its kind; an unknown kind makes a plain list.
   * @param {*} copyOf The key of a list to copy the choices of, or nothing.
   * @return {{lists: !Object, info: !Object, key: string}} View and new key.
   */
  function createList_(name, kind, copyOf) {
    return Lock.withLock(function () {
      var lists = ListsRepository.readLists();
      var info = ListsRepository.readListInfo();
      var cleanName = freeListName_(name, lists, info);
      var key = freeKey_(cleanName, lists);
      var raw = copyOf ? lists[requireList_(copyOf)] : [];
      ListsRepository.saveList(key, ListsRules.normalizeListValues(raw));
      info[key] = {
        name: cleanName,
        kind: Object.values(ListKind).indexOf(kind) === -1 ? ListKind.PLAIN : kind,
      };
      ListsRepository.saveListInfo(info);
      return Object.assign(listsView_(), { key: key });
    });
  }

  /**
   * Renames a list an admin made under the lock and returns the updated view.
   *
   * @param {*} key The key of the list.
   * @param {*} name The new name.
   * @return {{lists: !Object, info: !Object}} Updated lists view.
   * @throws {ApiError} `list_builtin` for a list that came with the platform.
   */
  function renameList_(key, name) {
    return Lock.withLock(function () {
      var target = requireList_(key);
      var info = ListsRepository.readListInfo();
      if (!info[target])
        ApiError.fail("list_builtin", "The lists that came with the platform keep their names.");
      info[target].name = freeListName_(name, ListsRepository.readLists(), info, target);
      ListsRepository.saveListInfo(info);
      return listsView_();
    });
  }

  /**
   * Deletes a list an admin made under the lock while no form asks it.
   *
   * @param {*} key The key of the list.
   * @return {{lists: !Object, info: !Object}} Updated lists view.
   * @throws {ApiError} `list_builtin` or `list_in_use`.
   */
  function removeList_(key) {
    return Lock.withLock(function () {
      var target = requireList_(key);
      if (!ListsRepository.readListInfo()[target])
        ApiError.fail("list_builtin", "The lists that came with the platform cannot be deleted.");
      var users = formsUsingList_(requireHook_("listForms")(), target);
      if (users.length)
        ApiError.fail(
          "list_in_use",
          "A form still asks this list: " + users.map((f) => f.title).join(", ") + ".",
        );
      ListsRepository.deleteList(target);
      return listsView_();
    });
  }

  return {
    configure,
    listsView: listsView_,
    adminLists: adminLists_,
    setValues: setValues_,
    createList: createList_,
    renameList: renameList_,
    removeList: removeList_,
  };
})();
