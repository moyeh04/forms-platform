/**
 * The look of the sheet views: headers, frames, merged labels and links, and
 * of the data tabs of a form's spreadsheet.
 */

var SheetViewsLayout = (function () {
  /** The first row under the header of a view. */
  var FIRST_ROW = 2;

  /** The font size of the rows of a view. */
  var BODY_FONT = 11;

  /** The font size of the header row. */
  var HEADER_FONT_ = 12;

  /** The height of the header row, in pixels. */
  var HEADER_PX_ = 40;

  /** The font size of a merged label. */
  var LABEL_FONT_ = 13;

  /** The colour of the note of an empty view. */
  var EMPTY_INK_ = "#6B5535";

  /** Letters in the Latin alphabet, for A1 column notation. */
  var ALPHABET_LEN_ = 26;

  /** ASCII code of uppercase A, for A1 column notation. */
  var CHAR_A_ = 65;

  /**
   * Opens a view tab empty, making it when it is missing.
   *
   * @param {!SpreadsheetApp.Spreadsheet} ss The spreadsheet.
   * @param {string} name The name of the tab.
   * @return {!SpreadsheetApp.Sheet} The tab, unmerged and cleared.
   */
  function freshView_(ss, name) {
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    sh.getDataRange().breakApart();
    sh.clear();
    return sh;
  }

  /**
   * Paints the dark header row of a view and freezes it.
   *
   * @param {!SpreadsheetApp.Sheet} sh The tab.
   * @param {!Array<string>} headers The column headers.
   */
  function paintHeader_(sh, headers) {
    sh.getRange(1, 1, 1, headers.length)
      .setValues([headers])
      .setBackground(SheetStyle.PALETTE.ink)
      .setFontColor(SheetStyle.PALETTE.onInk)
      .setFontWeight("bold")
      .setFontSize(HEADER_FONT_)
      .setFontFamily(SheetStyle.PALETTE.font)
      .setHorizontalAlignment("center")
      .setVerticalAlignment("middle");
    sh.setRowHeight(1, HEADER_PX_);
    sh.setFrozenRows(1);
  }

  /**
   * Sets the width of each column, from the first one.
   *
   * @param {!SpreadsheetApp.Sheet} sh The tab.
   * @param {!Array<number>} widths The widths, in pixels.
   */
  function setWidths(sh, widths) {
    widths.forEach(function (w, i) {
      sh.setColumnWidth(i + 1, w);
    });
  }

  /**
   * Writes the rows of a view under its header, with their tints.
   *
   * @param {!SpreadsheetApp.Sheet} sh The tab.
   * @param {!Array<!Array<*>>} values The rows.
   * @param {!Array<!Array<string>>} shades The tint of each cell.
   */
  function writeRows(sh, values, shades) {
    sh.getRange(FIRST_ROW, 1, values.length, values[0].length)
      .setValues(values)
      .setBackgrounds(shades)
      .setFontFamily(SheetStyle.PALETTE.font)
      .setFontSize(BODY_FONT)
      .setVerticalAlignment("middle");
  }

  /**
   * Writes one quiet note across the first row of an empty view.
   *
   * @param {!SpreadsheetApp.Sheet} sh The tab.
   * @param {number} cols How many columns it has.
   * @param {string} text The note.
   */
  function emptyView_(sh, cols, text) {
    sh.getRange(FIRST_ROW, 1, 1, cols)
      .merge()
      .setValue(text)
      .setHorizontalAlignment("center")
      .setFontColor(EMPTY_INK_)
      .setFontFamily(SheetStyle.PALETTE.font);
  }

  /**
   * Converts a 1-based column number to its A1 column letters.
   *
   * @param {number} n The 1-based column index.
   * @return {string} The A1 column letters, such as `A`, `Z` or `AA`.
   */
  function colLetter_(n) {
    var out = "";
    var cur = n;
    while (cur > 0) {
      var rem = (cur - 1) % ALPHABET_LEN_;
      out = String.fromCharCode(CHAR_A_ + rem) + out;
      cur = Math.floor((cur - 1) / ALPHABET_LEN_);
    }
    return out;
  }

  /**
   * Builds the A1 range covering all columns of one row block.
   *
   * @param {{start: number, length: number}} b The block.
   * @param {number} cols How many columns the table has.
   * @return {string} The A1 notation, such as `A2:D4`.
   */
  function blockRangeA1_(b, cols) {
    return "A" + b.start + ":" + colLetter_(cols) + (b.start + b.length - 1);
  }

  /**
   * Draws a thin grid inside the rows and a heavy frame around each block in
   * one batched RangeList call.
   *
   * @param {!SpreadsheetApp.Sheet} sh The tab.
   * @param {{cols: number, first: number, last: number}} area How many
   *     columns, and the first and last row of the grid.
   * @param {!Array<{start: number, length: number}>} blocks The blocks.
   */
  function frameBlocks_(sh, area, blocks) {
    var rows = area.last - area.first + 1;
    sh.getRange(area.first, 1, rows, area.cols).setBorder(
      true,
      true,
      true,
      true,
      true,
      true,
      SheetStyle.PALETTE.grid,
      SpreadsheetApp.BorderStyle.SOLID,
    );
    if (!blocks.length) return;
    var ranges = blocks.map(function (b) {
      return blockRangeA1_(b, area.cols);
    });
    sh.getRangeList(ranges).setBorder(
      true,
      true,
      true,
      true,
      false,
      false,
      SheetStyle.PALETTE.ink,
      SpreadsheetApp.BorderStyle.SOLID_THICK,
    );
  }

  /**
   * Styles an entire merged-label column once before block merges.
   *
   * @param {!SpreadsheetApp.Sheet} sh The tab.
   * @param {{row: number, col: number, rows: number}} area The column range.
   * @param {string=} color Optional font colour; defaults to `PALETTE.onInk`.
   */
  function styleLabelColumn_(sh, area, color) {
    sh.getRange(area.row, area.col, area.rows, 1)
      .setFontColor(color || SheetStyle.PALETTE.onInk)
      .setFontWeight("bold")
      .setFontSize(LABEL_FONT_)
      .setHorizontalAlignment("center")
      .setVerticalAlignment("middle")
      .setWrap(true);
  }

  /**
   * Merges multi-row blocks down one column; single-row blocks are skipped.
   *
   * @param {!SpreadsheetApp.Sheet} sh The tab.
   * @param {number} col The 1-based column index.
   * @param {!Array<{start: number, length: number}>} blocks The blocks.
   */
  function mergeBlocks_(sh, col, blocks) {
    blocks.forEach(function (b) {
      if (b.length > 1) sh.getRange(b.start, col, b.length, 1).merge();
    });
  }

  /**
   * Makes a link formula.
   *
   * @param {*} url Where it goes.
   * @param {*} text What it shows.
   * @return {string} The `=HYPERLINK` formula, with its quotes doubled.
   */
  function hyperlink_(url, text) {
    var quoted = [url, text].map(function (s) {
      return '"' + String(s).replace(/"/g, '""') + '"';
    });
    return "=HYPERLINK(" + quoted.join(",") + ")";
  }

  /**
   * Gives the data tabs of one form's spreadsheet their look. Transfers and
   * Requests exist only on forms that used them; a missing tab is skipped.
   *
   * @param {!SpreadsheetApp.Spreadsheet} ss The form's spreadsheet.
   */
  function styleFormTabs(ss) {
    SheetStyle.styleDataTab(ss.getSheetByName("Responses"), ResponsesRepository.RESPONSE_COLS);
    SheetStyle.styleDataTab(
      ss.getSheetByName(TransfersRepository.TRANSFER_TAB),
      TransfersRepository.TRANSFER_COLS,
    );
    SheetStyle.styleDataTab(ss.getSheetByName("Requests"), MatchingRepository.REQUEST_COLS);
  }

  return {
    FIRST_ROW,
    BODY_FONT,
    styleFormTabs,
    freshView: freshView_,
    styleLabelColumn: styleLabelColumn_,
    mergeBlocks: mergeBlocks_,
    hyperlink: hyperlink_,
    frameBlocks: frameBlocks_,
    paintHeader: paintHeader_,
    setWidths,
    writeRows,
    emptyView: emptyView_,
  };
})();
