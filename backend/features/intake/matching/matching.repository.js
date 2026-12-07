/** The WhatsApp requests tab of a form. */

var MatchingRepository = (function () {
  /** The columns of the Requests tab, in sheet order. */
  var REQUEST_COLS_ = ["id", "raw", "phone", "label", "added", "decision", "note"];

  /**
   * Opens the Requests tab of a form, making it when it is missing.
   *
   * @param {!Object} form The form.
   * @return {!SpreadsheetApp.Sheet} The tab.
   */
  function requestsSheet_(form) {
    return Table.ensureTab(RequestMemo.openById(form.sheetId), "Requests", REQUEST_COLS_);
  }

  /**
   * Reads the pasted join requests of a form without creating the tab on reads.
   *
   * @param {!Object} form The form.
   * @return {!Array<!Object>} One request for each row, with its `_row`.
   */
  function readRequests_(form) {
    var sh = RequestMemo.openById(form.sheetId).getSheetByName("Requests");
    if (!sh) return [];
    return Table.readTable(sh, REQUEST_COLS_).map(function (r) {
      return {
        _row: r._row,
        id: String(r.id),
        raw: String(r.raw),
        phone: String(r.phone),
        label: String(r.label),
        added: String(r.added),
        decision: String(r.decision || ReviewStatus.PENDING),
        note: String(r.note),
      };
    });
  }

  /**
   * Adds requests at the end of the tab.
   *
   * @param {!Object} form The form.
   * @param {!Array<!Object>} requests The new requests, without `_row`.
   */
  function addRequests_(form, requests) {
    if (!requests.length) return;
    var rows = requests.map(function (q) {
      return Table.rowValues(REQUEST_COLS_, q);
    });
    Table.appendManyPlain(requestsSheet_(form), rows);
  }

  /**
   * Writes a changed request back to its row.
   *
   * @param {!Object} form The form.
   * @param {!Object} q The request, as read with its `_row`.
   */
  function saveRequest_(form, q) {
    Table.writeRow(requestsSheet_(form), q._row, REQUEST_COLS_, q);
  }

  /**
   * Deletes requests from the tab in descending contiguous runs so rows
   * above never shift and adjacent deletions coalesce into one `deleteRows`.
   *
   * @param {!Object} form The form.
   * @param {!Array<!Object>} requests The requests, as read with `_row`.
   */
  function deleteRequests_(form, requests) {
    if (!requests.length) return;
    var sh = requestsSheet_(form);
    var rows = requests
      .map(function (q) {
        return q._row;
      })
      .sort(function (a, b) {
        return b - a;
      });
    var i = 0;
    while (i < rows.length) {
      var end = rows[i];
      var start = end;
      while (i + 1 < rows.length && rows[i + 1] >= start - 1) {
        i++;
        start = rows[i];
      }
      sh.deleteRows(start, end - start + 1);
      i++;
    }
  }

  return {
    REQUEST_COLS: REQUEST_COLS_,
    readRequests: readRequests_,
    addRequests: addRequests_,
    saveRequest: saveRequest_,
    deleteRequests: deleteRequests_,
  };
})();
