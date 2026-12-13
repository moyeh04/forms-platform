/** The Lists tab: the values of each list and what kind of list it is. */

var ListsRepository = (function () {
  /*
   * A row of the Lists tab is one list: its key and its choices as JSON. The
   * row with the key `_info` holds the name and the kind of each list an
   * admin made, so the tab keeps its two columns. A key that starts with "_"
   * is never a list.
   */
  var LIST_INFO_KEY_ = "_info";

  /**
   * The kind of each built-in list; a list an admin made has its kind in
   * `_info`.
   */
  var BUILTIN_LIST_KINDS_ = {
    levels: ListKind.NAMED,
    curricula: ListKind.PLAIN,
    majors: ListKind.NAMED,
    sections: ListKind.SECTIONS,
    groups: ListKind.PLAIN,
    wa_sections: ListKind.NUMBERS,
  };

  /** The name each built-in list is shown with. */
  var BUILTIN_LIST_NAMES_ = {
    levels: "Levels",
    curricula: "Bylaws",
    majors: "Majors",
    sections: "Sections",
    groups: "Groups",
    wa_sections: "WhatsApp section numbers",
  };

  /** The columns of the Lists tab. */
  var COLS_ = ["key", "values"];

  /** The per-request memo key for raw rows of the Lists tab. */
  var LISTS_CACHE_KEY_ = "lists_raw";

  /**
   * Opens the Lists tab of the registry.
   *
   * @return {?SpreadsheetApp.Sheet} The tab, or null when it is missing.
   */
  function listsSheet_() {
    return RegistryRepository.registry().getSheetByName(Constants.TABS.lists);
  }

  /**
   * Reads the rows of the Lists tab.
   *
   * @return {!Array<!Object>} The rows, or none when the tab is missing.
   */
  function listRows_() {
    return RequestMemo.getTable(LISTS_CACHE_KEY_, function () {
      var rev = SheetCache.readRevision(Constants.PROPS.REV_LISTS);
      if (SheetCache.canCache()) {
        var cached = SheetCache.getVersioned(Constants.CACHE.SC_LISTS, rev);
        if (cached) return cached;
      }
      var sh = listsSheet_();
      var rows = sh ? Table.readTable(sh, COLS_) : [];
      if (sh && SheetCache.canCache()) {
        SheetCache.putLongVersioned(Constants.CACHE.SC_LISTS, Constants.PROPS.REV_LISTS, rev, rows);
      }
      return rows;
    });
  }

  /**
   * Reads every list.
   *
   * @return {!Object<string, !Array<*>>} The choices of each list by key.
   */
  function readLists() {
    var out = {};
    listRows_().forEach(function (r) {
      if (String(r.key).charAt(0) !== "_") out[r.key] = Json.parseJson(r.values, []);
    });
    return out;
  }

  /**
   * Reads the name and kind of each list an admin made.
   *
   * @return {!Object<string, {name: string, kind: string}>} The info by key.
   */
  function readListInfo() {
    var row = listRows_().find(function (r) {
      return r.key === LIST_INFO_KEY_;
    });
    return row ? Json.parseJson(row.values, {}) : {};
  }

  /**
   * Gives the kind of a list.
   *
   * @param {string} key The key of the list.
   * @param {?Object} info The info of the lists an admin made.
   * @return {string} The kind; `plain` when nothing names one.
   */
  function listKind_(key, info) {
    if (info && Object.prototype.hasOwnProperty.call(info, key) && info[key]?.kind) {
      return info[key].kind;
    }
    if (Object.prototype.hasOwnProperty.call(BUILTIN_LIST_KINDS_, key)) {
      return BUILTIN_LIST_KINDS_[key];
    }
    return "plain";
  }

  /**
   * Writes the row of a key, adding it when the tab has none.
   *
   * @param {string} key The key.
   * @param {string} json The value, as JSON.
   */
  function writeListRow_(key, json) {
    var sh = listsSheet_();
    var row = listRows_().find(function (r) {
      return r.key === key;
    });
    if (row) Table.writeRow(sh, row._row, COLS_, { key: key, values: json });
    else Table.appendPlain(sh, [key, json]);
    RequestMemo.clearTable(LISTS_CACHE_KEY_);
    SheetCache.invalidate(Constants.CACHE.SC_LISTS, Constants.PROPS.REV_LISTS);
  }

  /**
   * Saves the already-normalized choices of a list.
   *
   * @param {string} key The key of the list.
   * @param {!Array<*>} values The cleaned choices.
   */
  function saveList(key, values) {
    writeListRow_(key, JSON.stringify(values));
  }

  /**
   * Saves the name and kind of each list an admin made.
   *
   * @param {!Object} info The info by key.
   */
  function saveListInfo_(info) {
    writeListRow_(LIST_INFO_KEY_, JSON.stringify(info));
  }

  /**
   * Deletes a list and its info.
   *
   * @param {string} key The key of the list.
   */
  function deleteList_(key) {
    var sh = listsSheet_();
    var rows = listRows_();
    var row = rows.find(function (r) {
      return r.key === key;
    });
    var infoRow = rows.find(function (r) {
      return r.key === LIST_INFO_KEY_;
    });
    var info = infoRow ? Json.parseJson(infoRow.values, {}) : {};
    delete info[key];
    var infoJson = JSON.stringify(info);
    if (row) sh.deleteRow(row._row);
    if (infoRow) {
      var infoAt = row && infoRow._row > row._row ? infoRow._row - 1 : infoRow._row;
      Table.writeRow(sh, infoAt, COLS_, { key: LIST_INFO_KEY_, values: infoJson });
    } else {
      Table.appendPlain(sh, [LIST_INFO_KEY_, infoJson]);
    }
    RequestMemo.clearTable(LISTS_CACHE_KEY_);
    SheetCache.invalidate(Constants.CACHE.SC_LISTS, Constants.PROPS.REV_LISTS);
  }

  return {
    readLists,
    readListInfo,
    listKind: listKind_,
    BUILTIN_LIST_NAMES: BUILTIN_LIST_NAMES_,
    saveList,
    BUILTIN_LIST_KINDS: BUILTIN_LIST_KINDS_,
    saveListInfo: saveListInfo_,
    deleteList: deleteList_,
  };
})();
