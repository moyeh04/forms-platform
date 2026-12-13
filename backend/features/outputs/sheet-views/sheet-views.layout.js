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
      .setValues([headers.map(Table.safeCell)])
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

  /** Allowed URL scheme for spreadsheet hyperlinks. */
  var SAFE_URL_ = /^https?:\/\//i;

  /** Line break characters stripped from hyperlink formulas. */
  var LINE_BREAKS_ = /[\r\n]/g;

  /**
   * Neutralizes every cell of a 2D value grid against spreadsheet formula
   * injection.
   *
   * @param {!Array<!Array<*>>} values Raw 2D cell grid.
   * @return {!Array<!Array<*>>} Sanitized 2D cell grid.
   */
  function safeGrid_(values) {
    return values.map(function (row) {
      return row.map(Table.safeCell);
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
      .setValues(safeGrid_(values))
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
   * Builds the A1 range covering all columns of one row block.
   *
   * @param {{start: number, length: number}} b The block.
   * @param {number} cols How many columns the table has.
   * @return {string} The A1 notation, such as `A2:D4`.
   */
  function blockRangeA1_(b, cols) {
    return "A" + b.start + ":" + SheetStyle.colLetter(cols) + (b.start + b.length - 1);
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
      SheetStyle.borderStyle(false),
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
      SheetStyle.borderStyle(true),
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
   * Makes a `=HYPERLINK` formula when `url` is a valid HTTP(S) address,
   * stripping line breaks; returns `""` otherwise.
   *
   * @param {*} url Where it goes.
   * @param {*} text What it shows.
   * @return {string} The `=HYPERLINK` formula, or `""` when URL is unsafe.
   */
  function linkFormula_(url, text) {
    var cleanUrl = String(url == null ? "" : url)
      .replace(LINE_BREAKS_, "")
      .trim();
    if (!SAFE_URL_.test(cleanUrl)) return "";
    var cleanText = String(text == null ? "" : text).replace(LINE_BREAKS_, " ");
    var quoted = [cleanUrl, cleanText].map(function (s) {
      return '"' + s.replace(/"/g, '""') + '"';
    });
    return "=HYPERLINK(" + quoted.join(",") + ")";
  }

  /**
   * Makes a link formula, falling back to safe plain text when `url` is not
   * HTTP(S).
   *
   * @param {*} url Where it goes.
   * @param {*} text What it shows.
   * @return {string} The `=HYPERLINK` formula, or neutralized plain text.
   */
  function hyperlink_(url, text) {
    var cleanText = String(text == null ? "" : text).replace(LINE_BREAKS_, " ");
    return linkFormula_(url, cleanText) || String(Table.safeCell(cleanText));
  }

  /**
   * Writes hyperlink formulas into one column in minimal batched `setFormulas`
   * calls. Entries of `null` preserve plain-text cells; `""` are empty cells.
   *
   * @param {!SpreadsheetApp.Sheet} sh The tab.
   * @param {number} firstRow 1-based starting sheet row.
   * @param {number} col 1-based column index.
   * @param {!Array<?string>} links Formula strings, `""`, or `null`.
   */
  function writeLinks_(sh, firstRow, col, links) {
    var i = 0;
    while (i < links.length) {
      while (i < links.length && !links[i]) i++;
      if (i >= links.length) break;
      var start = i;
      var end = i;
      while (i < links.length && links[i] !== null) {
        if (links[i]) end = i;
        i++;
      }
      var batch = [];
      for (var k = start; k <= end; k++) batch.push([links[k] || ""]);
      sh.getRange(firstRow + start, col, batch.length, 1).setFormulas(batch);
    }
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
    safeCell: Table.safeCell,
    safeGrid: safeGrid_,
    styleFormTabs,
    freshView: freshView_,
    styleLabelColumn: styleLabelColumn_,
    mergeBlocks: mergeBlocks_,
    linkFormula: linkFormula_,
    hyperlink: hyperlink_,
    writeLinks: writeLinks_,
    frameBlocks: frameBlocks_,
    paintHeader: paintHeader_,
    writeRows,
    emptyView: emptyView_,
  };
})();
