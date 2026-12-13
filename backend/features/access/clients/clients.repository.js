/** The Clients tab: the private links of instructors and clients. */

var ClientsRepository = (function () {
  /** The columns of the Clients tab, in sheet order. */
  var CLIENT_COLS_ = [
    "id",
    "name",
    "tokenHash",
    "forms",
    "hiddenColumns",
    "canReview",
    "active",
    "createdAt",
    "keyHash",
    "keySeal",
    "expires",
    "showSizeAlerts",
    "progress",
    "canConfigureMarks",
    "canAcceptSmallTeams",
  ];

  /** The per-request memo key for the Clients tab. */
  var CLIENTS_CACHE_KEY_ = "clients";

  /**
   * Opens the Clients tab of the registry.
   *
   * @return {!SpreadsheetApp.Sheet} The tab.
   */
  function clientsSheet_() {
    return RegistryRepository.registry().getSheetByName(Constants.TABS.clients);
  }

  /**
   * Reads what a link may do with the progress of teams. A link made
   * before the setting existed, or with a value it does not know, can see.
   *
   * @param {*} v The value as stored or sent.
   * @return {string} A ProgressAccess member.
   */
  function progressAccess_(v) {
    return Object.values(ProgressAccess).indexOf(v) === -1 ? ProgressAccess.SEE : v;
  }

  /**
   * Turns a row of the tab into a link.
   *
   * @param {!Object} r The row, by column name.
   * @return {!Object} The link, with its `_row`.
   */
  function rowToClient_(r) {
    var rf = Cell.readFlag;
    return {
      _row: r._row,
      id: String(r.id),
      name: String(r.name),
      tokenHash: String(r.tokenHash),
      forms: Json.parseJson(r.forms, []),
      hiddenColumns: Json.parseJson(r.hiddenColumns, []),
      canReview: rf(r.canReview, false),
      active: rf(r.active, true),
      createdAt: String(r.createdAt),
      keyHash: String(r.keyHash || ""),
      keySeal: String(r.keySeal || ""),
      expires: String(r.expires || ""),
      showSizeAlerts: rf(r.showSizeAlerts, true),
      progress: progressAccess_(r.progress),
      canConfigureMarks: rf(r.canConfigureMarks, false),
      canAcceptSmallTeams: rf(r.canAcceptSmallTeams, false),
    };
  }

  /**
   * Loads every link from the Clients tab.
   *
   * @return {!Array<!Object>} The links.
   */
  function loadClients_() {
    return Table.readTable(clientsSheet_(), CLIENT_COLS_).map(rowToClient_);
  }

  /** Drops the request memo and invalidates the revisioned Clients cache. */
  function clearCache_() {
    RequestMemo.clearTable(CLIENTS_CACHE_KEY_);
    SheetCache.invalidate(Constants.CACHE.SC_CLIENTS, Constants.PROPS.REV_CLIENTS);
  }

  /**
   * Reads every link from the Clients tab. Pass `fresh` inside mutating write
   * paths to bypass `SheetCache` and read live rows.
   *
   * @param {boolean=} fresh True to bypass `SheetCache` and read Sheets.
   * @return {!Array<!Object>} The links.
   */
  function readClients_(fresh) {
    if (fresh) {
      RequestMemo.clearTable(CLIENTS_CACHE_KEY_);
      return loadClients_();
    }
    return RequestMemo.getTable(CLIENTS_CACHE_KEY_, function () {
      var rev = SheetCache.readRevision(Constants.PROPS.REV_CLIENTS);
      var cached = SheetCache.getVersioned(Constants.CACHE.SC_CLIENTS, rev);
      if (cached) return cached;
      var clients = loadClients_();
      SheetCache.putVersioned(
        Constants.CACHE.SC_CLIENTS,
        Constants.PROPS.REV_CLIENTS,
        rev,
        clients,
      );
      return clients;
    });
  }

  /**
   * Turns a link into the values of its row.
   *
   * @param {!Object} c The link.
   * @return {!Object} The row, by column name.
   */
  function clientToRow_(c) {
    var wf = Cell.writeFlag;
    return {
      id: c.id,
      name: c.name,
      tokenHash: c.tokenHash,
      forms: JSON.stringify(c.forms),
      hiddenColumns: JSON.stringify(c.hiddenColumns),
      canReview: wf(c.canReview, "0"),
      active: wf(c.active, "0"),
      createdAt: c.createdAt,
      keyHash: c.keyHash || "",
      keySeal: c.keySeal || "",
      expires: c.expires || "",
      showSizeAlerts: wf(c.showSizeAlerts !== false, "0"),
      progress: progressAccess_(c.progress),
      canConfigureMarks: wf(c.canConfigureMarks, "0"),
      canAcceptSmallTeams: wf(c.canAcceptSmallTeams, "0"),
    };
  }

  /**
   * Writes a link to its row, or to a new row. Call it inside Lock.withLock,
   * with a row read there.
   *
   * @param {!Object} c The link; a new one gets its `_row`.
   * @return {!Object} The same link.
   */
  function saveClient_(c) {
    var sh = clientsSheet_();
    Table.ensureHeaders(sh, CLIENT_COLS_);
    if (c._row) Table.writeRow(sh, c._row, CLIENT_COLS_, clientToRow_(c));
    else c._row = Table.appendPlain(sh, Table.rowValues(CLIENT_COLS_, clientToRow_(c)));
    clearCache_();
    return c;
  }

  /**
   * Deletes the row of a link. Call it inside Lock.withLock, with a row read
   * there.
   *
   * @param {!Object} c The link.
   */
  function deleteClient_(c) {
    clientsSheet_().deleteRow(c._row);
    clearCache_();
  }

  return {
    CLIENT_COLS: CLIENT_COLS_,
    deleteClient: deleteClient_,
    readClients: readClients_,
    saveClient: saveClient_,
    clearCache: clearCache_,
    progressAccess: progressAccess_,
  };
})();
