/** The Responses tab of a form: reading and saving submissions. */

var ResponsesRepository = (function () {
  var RESPONSE_COLS = Constants.RESPONSE_COLS;
  var SUBMISSION_STATUSES = Object.values(SubmissionStatus);
  var STR_COLS_ = (
    "id,ref,created,updated,email,name,code,phone," +
    "title,link,slot,members,keyHash,keyExpires,mark"
  ).split(",");
  var MEMO_ = {
    raw: "resp_raw:",
    parsed: "resp:",
    all: "resp_all:",
    slots: "resp_slots:",
    stats: "resp_stats:",
  };
  var COL_ = {
    updated: RESPONSE_COLS.indexOf("updated") + 1,
    keyExpires: RESPONSE_COLS.indexOf("keyExpires") + 1,
    number: RESPONSE_COLS.indexOf("number") + 1,
    progress: RESPONSE_COLS.indexOf("progress") + 1,
    mark: RESPONSE_COLS.indexOf("mark") + 1,
  };

  /**
   * Opens the Responses tab of a form.
   * @param {!Object} form The form.
   * @return {?SpreadsheetApp.Sheet} The tab.
   */
  function responsesSheet(form) {
    return RequestMemo.openById(form.sheetId).getSheetByName("Responses");
  }

  /**
   * Drops memoized raw and parsed responses for a form.
   * @param {!Object} form The form.
   */
  function clearCache_(form) {
    Object.keys(MEMO_).forEach((k) => RequestMemo.clearTable(MEMO_[k] + form.sheetId));
  }

  /**
   * Reads the raw rows of a form's Responses tab, memoized per request.
   * @param {!Object} form The form.
   * @return {!Array<!Object>} The raw rows by column name.
   */
  function rawRows_(form) {
    return RequestMemo.getTable(MEMO_.raw + form.sheetId, () =>
      Table.readTable(responsesSheet(form), RESPONSE_COLS),
    );
  }

  /**
   * Turns a row of the tab into a response.
   * @param {!Object} r The row, by column name.
   * @return {!Object} The response, with its `_row`.
   */
  function rowToResponse_(r) {
    var out = {
      _row: r._row,
      status: String(r.status || SubmissionStatus.NEW),
      review: Json.parseJson(r.review, {}),
      data: Json.parseJson(r.data, {}),
      deleted: Cell.readFlag(r.deleted, false),
      keySeal: String(r.keySeal || ""),
      number: parseInt(r.number, 10) || 0,
      progress: Rules.readProgress(r.progress),
    };
    STR_COLS_.forEach((k) => (out[k] = String(r[k])));
    return out;
  }

  /**
   * Reads the responses of a form. Live-only reads skip soft-deleted rows
   * before parsing JSON.
   * @param {!Object} form The form.
   * @param {boolean=} includeDeleted True to keep cancelled ones.
   * @return {!Array<!Object>} The responses.
   */
  function readResponses(form, includeDeleted) {
    var prefix = includeDeleted ? MEMO_.all : MEMO_.parsed;
    return RequestMemo.getTable(prefix + form.sheetId, () => {
      var rows = rawRows_(form);
      if (!includeDeleted) rows = rows.filter((r) => !Cell.readFlag(r.deleted, false));
      return rows.map(rowToResponse_);
    });
  }

  /**
   * Finds the highest stored team number across all rows without parsing JSON.
   * @param {!Object} form The form.
   * @return {number} The highest stored team number, or 0 when none.
   */
  function maxTeamNumber_(form) {
    var top = 0;
    rawRows_(form).forEach((r) => (top = Math.max(top, parseInt(r.number, 10) || 0)));
    return top;
  }

  /**
   * Counts bookings per slot from scalar columns, reading through `SheetCache`
   * when unlocked and always reading live Sheets inside `Lock.withLock`.
   * @param {!Object} form The form.
   * @return {!Object<string, number>} The count by `day|time` key.
   */
  function readSlotCounts_(form) {
    return RequestMemo.getTable(MEMO_.slots + form.sheetId, function () {
      var cacheable = SheetCache.canCache() && form.type === FormType.RESERVATION && !!form.id;
      var key = cacheable ? Constants.CACHE.SC_SLOTS_PREFIX + form.id : "";
      var rev = cacheable ? SheetCache.readRevision(Constants.PROPS.REV_SLOTS) : "";
      var cached = cacheable ? SheetCache.getVersioned(key, rev) : null;
      if (cached) return cached;
      var taken = Object.create(null);
      rawRows_(form).forEach((r) => {
        var slot = !Cell.readFlag(r.deleted, false) && String(r.slot || "");
        if (slot) taken[slot] = (taken[slot] || 0) + 1;
      });
      if (cacheable) SheetCache.putVersioned(key, Constants.PROPS.REV_SLOTS, rev, taken);
      return taken;
    });
  }

  /**
   * Reads live rows that hold an edit key using scalar columns only.
   * @param {!Object} form The form.
   * @return {!Array<!Object>} Scalar keyed rows with `_row`.
   */
  function readKeyedRows_(form) {
    return rawRows_(form)
      .filter((r) => !Cell.readFlag(r.deleted, false) && !!r.keyHash)
      .map((r) => ({
        _row: r._row,
        id: String(r.id),
        ref: String(r.ref),
        name: String(r.name || ""),
        title: String(r.title || ""),
        keyHash: String(r.keyHash),
        keyExpires: String(r.keyExpires || ""),
      }));
  }

  /**
   * Finds the live response matching a hashed edit key.
   * @param {!Object} form The form.
   * @param {string} hash The hashed edit key.
   * @return {?Object} The matched response, or null.
   */
  function findByKeyHash_(form, hash) {
    var hit =
      hash && rawRows_(form).find((r) => !Cell.readFlag(r.deleted, false) && r.keyHash === hash);
    return hit ? rowToResponse_(hit) : null;
  }

  /**
   * Turns a response into the values of its row.
   * @param {!Object} r The response.
   * @return {!Object} The row, by column name.
   */
  function responseToRow_(r) {
    var o = Json.clone(r);
    o.review = JSON.stringify(r.review || {});
    o.data = JSON.stringify(r.data || {});
    o.deleted = Cell.writeFlag(r.deleted, "");
    o.number = r.number ? String(r.number) : "";
    o.progress = Object.keys(r.progress || {}).length ? JSON.stringify(r.progress) : "";
    return o;
  }

  /**
   * Saves a response to its row, or adds a row for a new one.
   * @param {!Object} form The form.
   * @param {!Object} r The response; its time of change and `_row` are set.
   * @return {!Object} The same response.
   */
  function saveResponse_(form, r) {
    r.updated = Time.nowIso();
    var sh = responsesSheet(form);
    Table.ensureHeaders(sh, RESPONSE_COLS);
    if (r._row) Table.writeRow(sh, r._row, RESPONSE_COLS, responseToRow_(r));
    else r._row = Table.appendPlain(sh, Table.rowValues(RESPONSE_COLS, responseToRow_(r)));
    clearCache_(form);
    if (form.id) {
      SheetCache.invalidate(Constants.CACHE.SC_STATS_PREFIX + form.id, Constants.PROPS.REV_STATS);
      if (form.type === FormType.RESERVATION) {
        SheetCache.invalidate(Constants.CACHE.SC_SLOTS_PREFIX + form.id, Constants.PROPS.REV_SLOTS);
      }
    }
    return r;
  }

  /**
   * Updates `keyExpires` and `updated` for target rows in two column writes.
   * @param {!Object} form The form.
   * @param {!Array<{_row: number, keyExpires: string}>} updates Target rows.
   */
  function updateKeyExpiry_(form, updates) {
    if (!updates.length) return;
    var byRow = Object.create(null);
    var rowNums = updates.map((u) => ((byRow[u._row] = u.keyExpires), u._row));
    var minRow = Math.min.apply(null, rowNums);
    var maxRow = Math.max.apply(null, rowNums);
    var existing = Object.create(null);
    rawRows_(form).forEach((r) => (existing[r._row] = r));
    var now = Time.nowIso();
    var updatedCol = [];
    var expiresCol = [];
    for (var row = minRow; row <= maxRow; row++) {
      var cur = existing[row] || {};
      var hit = byRow[row] !== undefined;
      updatedCol.push([hit ? now : cur.updated || ""]);
      expiresCol.push([hit ? byRow[row] : cur.keyExpires || ""]);
    }
    var sh = responsesSheet(form);
    Table.ensureHeaders(sh, RESPONSE_COLS);
    sh.getRange(minRow, COL_.updated, updatedCol.length, 1).setValues(updatedCol);
    sh.getRange(minRow, COL_.keyExpires, expiresCol.length, 1).setValues(expiresCol);
    clearCache_(form);
  }

  /**
   * Updates one cell on a response row without touching `updated` or slot caches.
   * @param {!Object} form The form.
   * @param {number} row 1-based sheet row.
   * @param {number} col 1-based sheet column.
   * @param {string} value Cell value.
   */
  function writeCell_(form, row, col, value) {
    var sh = responsesSheet(form);
    Table.ensureHeaders(sh, RESPONSE_COLS);
    sh.getRange(row, col).setValue(Table.safeCell(value));
    clearCache_(form);
    if (form.id) {
      SheetCache.invalidate(Constants.CACHE.SC_STATS_PREFIX + form.id, Constants.PROPS.REV_STATS);
    }
  }

  /**
   * Saves only the progress cell without touching `updated` or `REV_SLOTS`.
   * @param {!Object} form The form.
   * @param {!Object} r The response, with `_row` and `progress`.
   */
  function writeProgress_(form, r) {
    var val = Object.keys(r.progress || {}).length ? JSON.stringify(r.progress) : "";
    writeCell_(form, r._row, COL_.progress, val);
  }

  /**
   * Saves only the mark cell without touching `updated` or `REV_SLOTS`.
   * @param {!Object} form The form.
   * @param {!Object} r The response, with `_row` and `mark`.
   */
  function writeMark_(form, r) {
    writeCell_(form, r._row, COL_.mark, String(r.mark || ""));
  }

  /**
   * Writes assigned team numbers to the `number` column in one range update.
   * @param {!Object} form The form.
   * @param {!Array<{_row: number, number: number}>} stored Numbered rows.
   */
  function writeTeamNumbers_(form, stored) {
    if (!stored.length) return;
    var sh = responsesSheet(form);
    Table.ensureHeaders(sh, RESPONSE_COLS);
    var col = sh.getRange(2, COL_.number, sh.getLastRow() - 1, 1);
    var values = col.getValues();
    stored.forEach((r) => (values[r._row - 2][0] = String(r.number)));
    col.setNumberFormat("@").setValues(values);
    clearCache_(form);
  }

  /**
   * Returns total response rows on the sheet (excluding header).
   * @param {!Object} form The form.
   * @return {number} Total stored rows.
   */
  function rowCount_(form) {
    var cached = RequestMemo.tableLength(MEMO_.raw + form.sheetId);
    return cached >= 0 ? cached : Math.max(0, responsesSheet(form).getLastRow() - 1);
  }

  return {
    RESPONSE_COLS,
    STATS_MEMO_PREFIX: MEMO_.stats,
    readResponses,
    readKeyedRows: readKeyedRows_,
    rowCount: rowCount_,
    maxTeamNumber: maxTeamNumber_,
    readSlotCounts: readSlotCounts_,
    findByKeyHash: findByKeyHash_,
    clearCache: clearCache_,
    saveResponse: saveResponse_,
    updateKeyExpiry: updateKeyExpiry_,
    writeProgress: writeProgress_,
    writeMark: writeMark_,
    writeTeamNumbers: writeTeamNumbers_,
    SUBMISSION_STATUSES,
    responsesSheet,
  };
})();
