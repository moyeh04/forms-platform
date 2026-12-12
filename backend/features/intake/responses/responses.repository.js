/** The Responses tab of a form: reading and saving submissions. */

var ResponsesRepository = (function () {
  /** The columns of the Responses tab, in sheet order. */
  var RESPONSE_COLS = (
    "id,ref,created,updated,status,review,email,name,code,phone,title," +
    "link,slot,members,data,keyHash,keyExpires,deleted,keySeal,number,progress,mark"
  ).split(",");

  /** The statuses a submission can have. */
  var SUBMISSION_STATUSES = ["new", "in_review", "approved", "rejected", "done"];

  /** How many digits the count at the end of a reference has. */
  var REF_DIGITS_ = 4;

  /** The letters a reference starts with, by form type. */
  var REF_PREFIX_ = {
    team_registration: "TR",
    task_submission: "TK",
    reservation: "RS",
    whatsapp_registration: "WA",
  };
  var STR_COLS_ = (
    "id,ref,created,updated,email,name,code,phone,title," +
    "link,slot,members,keyHash,keyExpires,mark"
  ).split(",");
  var DERIVED_ROLES_ = ["email", "name", "code", "phone", "title", "link"];
  var MEMO_ = {
    raw: "resp_raw:",
    parsed: "resp:",
    all: "resp_all:",
    slots: "resp_slots:",
    stats: "resp_stats:",
  };
  var UPDATED_COL_ = RESPONSE_COLS.indexOf("updated") + 1;
  var KEY_EXPIRES_COL_ = RESPONSE_COLS.indexOf("keyExpires") + 1;

  /**
   * Opens the Responses tab of a form.
   * @param {!Object} form The form.
   * @return {?SpreadsheetApp.Sheet} The tab.
   */
  function responsesSheet(form) {
    var ss = RequestMemo.openById(form.sheetId);
    return ss.getSheetByName("Responses");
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
      status: String(r.status || "new"),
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
      var cacheable = !Lock.isLocked() && form.type === FormType.RESERVATION && !!form.id;
      var key = cacheable ? Constants.CACHE.SC_SLOTS_PREFIX + form.id : "";
      var rev = cacheable ? SheetCache.readRevision(Constants.PROPS.REV_SLOTS) : "";
      if (cacheable) {
        var cached = SheetCache.getVersioned(key, rev);
        if (cached) return cached;
      }
      var taken = {};
      rawRows_(form).forEach((r) => {
        if (Cell.readFlag(r.deleted, false)) return;
        var slot = String(r.slot || "");
        if (slot) taken[slot] = (taken[slot] || 0) + 1;
      });
      if (cacheable) SheetCache.putVersioned(key, Constants.PROPS.REV_SLOTS, rev, taken);
      return taken;
    });
  }

  /**
   * Finds the live response matching a hashed edit key, parsing JSON only
   * for the matched row.
   * @param {!Object} form The form.
   * @param {string} hash The hashed edit key.
   * @return {?Object} The matched response, or null.
   */
  function findByKeyHash_(form, hash) {
    if (!hash) return null;
    var hit = rawRows_(form).find(
      (r) => !Cell.readFlag(r.deleted, false) && String(r.keyHash) === hash,
    );
    return hit ? rowToResponse_(hit) : null;
  }

  /**
   * Gives the marks of a team as its progress cell keeps them.
   * @param {?Object} progress The marks, by milestone id.
   * @return {string} JSON, or '' when there is none.
   */
  function progressCell_(progress) {
    return Object.keys(progress || {}).length ? JSON.stringify(progress) : "";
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
    o.progress = progressCell_(r.progress);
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
   * Call it inside Lock.withLock.
   * @param {!Object} form The form.
   * @param {!Array<{_row: number, keyExpires: string}>} updates Target rows.
   */
  function updateKeyExpiry_(form, updates) {
    if (!updates.length) return;
    var byRow = Object.create(null);
    var minRow = updates[0]._row;
    var maxRow = minRow;
    updates.forEach(function (u) {
      byRow[u._row] = u.keyExpires;
      if (u._row < minRow) minRow = u._row;
      if (u._row > maxRow) maxRow = u._row;
    });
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
    sh.getRange(minRow, UPDATED_COL_, updatedCol.length, 1).setValues(updatedCol);
    sh.getRange(minRow, KEY_EXPIRES_COL_, expiresCol.length, 1).setValues(expiresCol);
    clearCache_(form);
  }

  /**
   * Saves only the progress cell of a response without touching `updated`.
   * @param {!Object} form The form.
   * @param {!Object} r The response, with its `_row` and `progress`.
   */
  function writeProgress_(form, r) {
    var sh = responsesSheet(form);
    Table.ensureHeaders(sh, RESPONSE_COLS);
    sh.getRange(r._row, RESPONSE_COLS.indexOf("progress") + 1).setValue(progressCell_(r.progress));
    clearCache_(form);
    if (form.id) {
      SheetCache.invalidate(Constants.CACHE.SC_STATS_PREFIX + form.id, Constants.PROPS.REV_STATS);
    }
  }

  /**
   * Fills the readable columns from the validated data.
   *
   * @param {!Object} form The form.
   * @param {!Object} r The response, changed in place.
   * @return {!Object} The same response.
   */
  function applyDerived_(form, r) {
    var d = r.data;
    var slotField = Rules.fieldByRole(form, "slot");
    DERIVED_ROLES_.forEach((role) => (r[role] = Rules.valueByRole(form, d, role) || ""));
    r.slot =
      slotField && d[slotField.id] ? Rules.slotKey(d[slotField.id].day, d[slotField.id].time) : "";
    r.members = Rules.membersOf(form, d)
      .filter((m) => !m.leader)
      .map((m) => m.name + " (" + m.code + ")")
      .join("; ");
    return r;
  }

  /**
   * Makes the reference of the next response, such as `TR-2026-0007`.
   *
   * @param {!Object} form The form.
   * @return {string} The reference.
   */
  function nextRef_(form) {
    var cached = RequestMemo.tableLength(MEMO_.raw + form.sheetId);
    var count = cached >= 0 ? cached : Math.max(0, responsesSheet(form).getLastRow() - 1);
    var pad = ("0".repeat(REF_DIGITS_ - 1) + (count + 1)).slice(-REF_DIGITS_);
    return (REF_PREFIX_[form.type] || "FM") + "-" + new Date().getUTCFullYear() + "-" + pad;
  }

  return {
    RESPONSE_COLS,
    STATS_MEMO_PREFIX: MEMO_.stats,
    readResponses,
    maxTeamNumber: maxTeamNumber_,
    readSlotCounts: readSlotCounts_,
    findByKeyHash: findByKeyHash_,
    clearCache: clearCache_,
    saveResponse: saveResponse_,
    updateKeyExpiry: updateKeyExpiry_,
    writeProgress: writeProgress_,
    SUBMISSION_STATUSES,
    applyDerived: applyDerived_,
    nextRef: nextRef_,
    responsesSheet,
  };
})();
