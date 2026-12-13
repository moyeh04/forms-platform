/** The Responses tab of a form: reading and saving submissions. */

var ResponsesRepository = (function () {
  var [RM, SC, CC, CP] = [RequestMemo, SheetCache, Constants.CACHE, Constants.PROPS];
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
   * Says whether a raw response row is live (not soft-deleted).
   * @param {!Object} r Raw row.
   * @return {boolean} True when not deleted.
   */
  function isLive_(r) {
    return !Cell.readFlag(r.deleted, false);
  }

  /**
   * Opens the Responses tab of a form, optionally ensuring headers first.
   * @param {!Object} form The form.
   * @param {boolean=} prepare True to verify header columns before writing.
   * @return {?SpreadsheetApp.Sheet} The tab.
   */
  function responsesSheet(form, prepare) {
    var sh = RM.openById(form.sheetId).getSheetByName("Responses");
    if (prepare) Table.ensureHeaders(sh, RESPONSE_COLS);
    return sh;
  }

  /**
   * Drops memoized raw and parsed responses for a form.
   * @param {!Object} form The form.
   */
  function clearCache_(form) {
    Object.keys(MEMO_).forEach((k) => RM.clearTable(MEMO_[k] + form.sheetId));
  }

  /**
   * Reads the raw rows of a form's Responses tab, memoized per request.
   * @param {!Object} form The form.
   * @return {!Array<!Object>} The raw rows by column name.
   */
  function rawRows_(form) {
    return RM.getTable(MEMO_.raw + form.sheetId, () =>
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
    return RM.getTable((includeDeleted ? MEMO_.all : MEMO_.parsed) + form.sheetId, () => {
      var rows = rawRows_(form);
      return (includeDeleted ? rows : rows.filter(isLive_)).map(rowToResponse_);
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
    return RM.getTable(MEMO_.slots + form.sheetId, function () {
      var cacheable = SC.canCache() && form.type === FormType.RESERVATION && !!form.id;
      var [key, rev] = cacheable
        ? [CC.SC_SLOTS_PREFIX + form.id, SC.readRevision(CP.REV_SLOTS)]
        : ["", ""];
      var cached = cacheable ? SC.getVersioned(key, rev) : null;
      if (cached) return cached;
      var taken = Object.create(null);
      rawRows_(form).forEach((r) => {
        var slot = isLive_(r) && String(r.slot || "");
        if (slot) taken[slot] = (taken[slot] || 0) + 1;
      });
      if (cacheable) SC.putVersioned(key, CP.REV_SLOTS, rev, taken);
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
      .filter((r) => isLive_(r) && !!r.keyHash)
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
    var hit = hash && rawRows_(form).find((r) => isLive_(r) && r.keyHash === hash);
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
    var [sh, row] = [responsesSheet(form, true), responseToRow_(r)];
    if (r._row) Table.writeRow(sh, r._row, RESPONSE_COLS, row);
    else r._row = Table.appendPlain(sh, Table.rowValues(RESPONSE_COLS, row));
    clearCache_(form);
    if (form.id) {
      SC.invalidate(CC.SC_STATS_PREFIX + form.id, CP.REV_STATS);
      if (form.type === FormType.RESERVATION)
        SC.invalidate(CC.SC_SLOTS_PREFIX + form.id, CP.REV_SLOTS);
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
    var [byRow, existing] = [Object.create(null), Object.create(null)];
    var rowNums = updates.map((u) => ((byRow[u._row] = u.keyExpires), u._row));
    var [minRow, maxRow] = [Math.min.apply(null, rowNums), Math.max.apply(null, rowNums)];
    rawRows_(form).forEach((r) => (existing[r._row] = r));
    var [now, updatedCol, expiresCol] = [Time.nowIso(), [], []];
    for (var row = minRow; row <= maxRow; row++) {
      var cur = existing[row] || {};
      var hit = byRow[row] !== undefined;
      updatedCol.push([hit ? now : cur.updated || ""]);
      expiresCol.push([hit ? byRow[row] : cur.keyExpires || ""]);
    }
    var sh = responsesSheet(form, true);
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
    responsesSheet(form, true).getRange(row, col).setValue(Table.safeCell(value));
    clearCache_(form);
    if (form.id) SC.invalidate(CC.SC_STATS_PREFIX + form.id, CP.REV_STATS);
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
    var sh = responsesSheet(form, true);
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
    var cached = RM.tableLength(MEMO_.raw + form.sheetId);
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
