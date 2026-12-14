/**
 * Shared layout for Google Sheets print tabs: emoji-safe titles, editorial
 * teal headers, cohesive alternating team palettes, batched grid styling,
 * merged blocks, frames, and empty notes.
 */

var PrintLayout = (function () {
  var HEADER_ROW = 3;
  var FIRST_ROW = 4;
  var BODY_FONT = 12;
  var HEADER_FILL = "#2E5E58";
  var HEADER_TEXT = "#FFFFFF";
  var BLACK = "#000000";

  /** Cohesive alternating team palettes: soft sage and warm parchment. */
  var GROUPS = Object.freeze([
    Object.freeze({ merged: "#DCEAE4", rows: Object.freeze(["#EEF5F1", "#FFFFFF"]) }),
    Object.freeze({ merged: "#EFE3C8", rows: Object.freeze(["#F9F3E5", "#FFFFFF"]) }),
  ]);

  /** Alternating row tints for flat single-day reservation print sheets. */
  var ROW_STRIPES = Object.freeze(["#FFFFFF", "#F4F8F6"]);

  var TITLE_FONT_ = 16;
  var TITLE_PX_ = 44;
  var HEADER_PX_ = 40;
  var MAX_NAME_LENGTH_ = 90;
  var BAD_NAME_CHARS_ = /[[\]*?:/\\]/g;
  var EMOJI_RE_ = new RegExp(
    "\\u200D|\\uFE0E|\\uFE0F|\\u20E3|[\\u{1F1E6}-\\u{1F1FF}]|\\p{Extended_Pictographic}",
    "gu",
  );

  /**
   * Strips emojis and collapses excess whitespace inside one title segment.
   *
   * @param {*} part Raw title segment.
   * @return {string} Cleaned segment.
   */
  function cleanPart_(part) {
    return String(part == null ? "" : part)
      .replace(EMOJI_RE_, " ")
      .replace(/[ \t]+/g, " ")
      .replace(/\s+([,.;:)])/g, "$1")
      .replace(/\(\s+/g, "(")
      .trim();
  }

  /**
   * Cleans one divider-separated segment while avoiding empty or unmatched parens.
   *
   * @param {string} seg Title segment between `  -  ` dividers.
   * @return {string} Cleaned segment.
   */
  function cleanSegment_(seg) {
    var parts = seg.split("  (");
    var head = cleanPart_(parts[0]);
    var rest = parts
      .slice(1)
      .map((p) => {
        var closed = p.slice(-1) === ")";
        var inner = cleanPart_(closed ? p.slice(0, -1) : p);
        return inner ? (closed ? inner + ")" : inner) : "";
      })
      .filter(Boolean);
    if (!head) return rest.map((p) => (p.slice(-1) === ")" ? p.slice(0, -1) : p)).join("  -  ");
    return rest.length ? head + "  (" + rest.join("  (") : head;
  }

  /**
   * Strips Unicode emoji sequences unsupported by Google Sheets' PDF export
   * while preserving `★` leader marks and `  -  ` dividers.
   *
   * @param {*} text Raw title text.
   * @return {string} Emoji-safe PDF title.
   */
  function cleanTitle(text) {
    return String(text == null ? "" : text)
      .split("  -  ")
      .map(cleanSegment_)
      .filter(Boolean)
      .join("  -  ");
  }

  /**
   * Formats a form's title with optional metadata caption and print suffix.
   *
   * @param {!Object} form The form.
   * @param {string} suffix Trailing label such as `"Marks"` or `"All Bookings"`.
   * @return {string} Full sheet title before emoji cleaning.
   */
  function titleOf(form, suffix) {
    var meta = FormMetadata.caption(form);
    return form.title + (meta ? "  -  " + meta : "") + "  -  " + suffix;
  }

  /**
   * Makes the name of a print tab.
   *
   * @param {*} label What the tab shows, such as a day.
   * @return {string} `Print - ` and the cleaned label, cut to max length.
   */
  function sheetName(label) {
    var clean = cleanTitle(label) || String(label || "Sheet");
    return ("Print - " + clean.replace(BAD_NAME_CHARS_, "-")).slice(0, MAX_NAME_LENGTH_);
  }

  /**
   * Creates an empty row-grid accumulator for print tab builders.
   *
   * @return {!Object} Empty `{values, display, links, shades, blocks}` object.
   */
  function emptyRows() {
    return { values: [], display: [], links: [], shades: [], blocks: [] };
  }

  /**
   * Appends one cohesive team/booking block of member rows to `out`.
   *
   * @param {!Object} out Row-grid accumulator.
   * @param {!Object} layout Compiled layout descriptor.
   * @param {!Object} opts Block inputs (`groupIdx`, `members`, `formula`, `readCell`).
   */
  function appendBlock(out, layout, opts) {
    var group = GROUPS[opts.groupIdx % 2];
    var start = out.values.length + FIRST_ROW;
    opts.members.forEach(function (m, i) {
      var disp = layout.cols.map((col) => opts.readCell(col, m, i));
      var vals = disp.slice();
      if (i === 0 && opts.formula && layout.linkCol) vals[layout.linkCol - 1] = "";
      out.values.push(vals);
      out.display.push(disp);
      out.links.push(i === 0 ? opts.formula || null : "");
      out.shades.push(layout.cols.map((col) => (col.merged ? group.merged : group.rows[i % 2])));
    });
    out.blocks.push({ start, length: opts.members.length });
  }

  /**
   * Paints the emoji-safe merged title row and deep-teal wrapped header row.
   *
   * @param {!SpreadsheetApp.Sheet} sh The tab.
   * @param {string} title The title.
   * @param {!Array<string>} headers The column headers.
   */
  function paintHeader_(sh, title, headers) {
    var cols = headers.length;
    sh.getRange(1, 1, 1, cols)
      .merge()
      .setValue(Table.safeCell(cleanTitle(title)))
      .setFontFamily(SheetStyle.PALETTE.font)
      .setFontSize(TITLE_FONT_)
      .setFontWeight("bold")
      .setFontColor(BLACK)
      .setHorizontalAlignment("center")
      .setVerticalAlignment("middle");
    sh.setRowHeight(1, TITLE_PX_);
    sh.getRange(HEADER_ROW, 1, 1, cols)
      .setValues([headers.map(Table.safeCell)])
      .setFontFamily(SheetStyle.PALETTE.font)
      .setFontSize(BODY_FONT)
      .setFontWeight("bold")
      .setBackground(HEADER_FILL)
      .setFontColor(HEADER_TEXT)
      .setHorizontalAlignment("center")
      .setVerticalAlignment("middle")
      .setWrap(true);
    sh.setRowHeight(HEADER_ROW, HEADER_PX_);
  }

  /**
   * Styles merged columns and draws block or outer table borders.
   *
   * @param {!SpreadsheetApp.Sheet} sh The tab.
   * @param {!Object} rows Row arrays and blocks.
   * @param {!Object} opts Options (`layout`, `boldName`, `blockFrames`).
   */
  function styleBlocks_(sh, rows, opts) {
    var L = SheetViewsLayout;
    var lay = opts.layout;
    var n = rows.values.length;
    if (opts.boldName && lay.nameCol) {
      sh.getRange(FIRST_ROW, lay.nameCol, n, 1).setFontWeight("bold");
    }
    lay.mergedCols.forEach(function (col) {
      L.styleLabelColumn(sh, { row: FIRST_ROW, col, rows: n }, BLACK);
      L.mergeBlocks(sh, col, rows.blocks);
    });
    var frameR = opts.blockFrames && rows.blocks.length;
    if (frameR) {
      L.frameBlocks(sh, { cols: lay.count, first: FIRST_ROW, last: n + HEADER_ROW }, rows.blocks);
    }
    sh.getRange(HEADER_ROW, 1, frameR ? 1 : n + 1, lay.count).setBorder(
      true,
      true,
      true,
      true,
      true,
      true,
      frameR ? HEADER_FILL : BLACK,
      SheetStyle.borderStyle(false),
    );
  }

  /**
   * Paints header, auto-sizes columns, writes rows/links/merges/frames, and
   * returns the printed-tab descriptor.
   *
   * @param {!SpreadsheetApp.Sheet} sh The tab.
   * @param {string} title Sheet title text.
   * @param {!Object} rows Row arrays (`values`, `display`, `links`, `shades`, `blocks`).
   * @param {!Object} opts Options (`layout`, `emptyNote`, `rowPx`, `boldName`,
   *     `blockFrames`, `countBlocks`).
   * @return {{sheetName: string, gid: number, count: number, landscape: boolean}} The tab.
   */
  function finishSheet(sh, title, rows, opts) {
    var L = SheetViewsLayout;
    var lay = opts.layout;
    var n = rows.values.length;
    paintHeader_(sh, title, lay.headers);
    SheetStyle.setWidths(sh, PrintColumns.autoWidths(lay.headers, rows.display, lay.specs));
    if (!n) {
      sh.getRange(FIRST_ROW, 1, 1, lay.count)
        .merge()
        .setValue(opts.emptyNote)
        .setHorizontalAlignment("center");
      return { sheetName: sh.getName(), gid: sh.getSheetId(), count: 0, landscape: lay.landscape };
    }
    sh.getRange(FIRST_ROW, 1, n, lay.count)
      .setValues(L.safeGrid(rows.values))
      .setBackgrounds(rows.shades)
      .setFontFamily(SheetStyle.PALETTE.font)
      .setFontSize(BODY_FONT)
      .setVerticalAlignment("middle")
      .setWrap(true);
    if (lay.linkCol) L.writeLinks(sh, FIRST_ROW, lay.linkCol, rows.links);
    lay.centerRuns.forEach((run) =>
      sh.getRange(FIRST_ROW, run.from, n, run.count).setHorizontalAlignment("center"),
    );
    sh.setRowHeights(FIRST_ROW, n, opts.rowPx);
    styleBlocks_(sh, rows, opts);
    return {
      sheetName: sh.getName(),
      gid: sh.getSheetId(),
      count: opts.countBlocks ? rows.blocks.length : n,
      landscape: lay.landscape,
    };
  }

  return {
    FIRST_ROW,
    HEADER_FILL,
    HEADER_TEXT,
    GROUPS,
    ROW_STRIPES,
    cleanTitle,
    titleOf,
    sheetName,
    emptyRows,
    appendBlock,
    finishSheet,
  };
})();
