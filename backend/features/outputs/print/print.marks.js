/**
 * The print tab of the marks of every booking, in timetable order: each
 * member on a row with dynamic Team and Individual criteria columns, total,
 * and merged team-level columns (time, team criteria, clickable project).
 */

var PrintMarks = (function () {
  /** Base column widths in pixels. */
  var COL_PX_ = {
    time: 200,
    name: 300,
    code: 110,
    criterion: 95,
    total: 95,
    project: 260,
  };

  /** Minimum criteria count that switches the PDF to landscape. */
  var WIDE_CRITERIA_ = 4;

  /** Minimum total column count that switches the PDF to landscape. */
  var WIDE_COLS_ = 8;

  /** The height of a member row, in pixels. */
  var ROW_PX_ = 30;

  /** The 1-based column of the time. */
  var TIME_COL_ = 1;

  /** The 1-based column of the student code (start of centered columns). */
  var CODE_COL_ = 3;

  /** The mark after the name of a team leader. */
  var LEADER_MARK_ = "  ★";

  /** Where a booking on a day or time the form no longer lists sorts. */
  var UNKNOWN_ = 999;

  /** The sort weight of one day, larger than the times a day has. */
  var DAY_WEIGHT_ = 1000;

  /**
   * Computes dynamic headers, column widths, merged team columns, and
   * landscape flag from the form's configured mark criteria.
   *
   * @param {!Object} form The booking form.
   * @return {!Object} Layout descriptor.
   */
  function layoutOf_(form) {
    var cfg = Rules.marksConfig(form);
    var teamC = cfg.criteria.filter((c) => c.scope === MarkScope.TEAM);
    var indC = cfg.criteria.filter((c) => c.scope === MarkScope.INDIVIDUAL);
    var grandMax = Rules.roundMark(cfg.criteria.reduce((sum, c) => sum + c.max, 0));
    var headers = ["Time", "Team member name", "Code"]
      .concat(teamC.map((c) => c.name + " / " + c.max))
      .concat(indC.map((c) => c.name + " / " + c.max))
      .concat(["Total / " + grandMax, "Project"])
      .map(SheetViewsLayout.safeCell);
    var widths = [COL_PX_.time, COL_PX_.name, COL_PX_.code]
      .concat(teamC.concat(indC).map(() => COL_PX_.criterion))
      .concat([COL_PX_.total, COL_PX_.project]);
    var cols = headers.length;
    var mergedCols = [TIME_COL_].concat(teamC.map((_, idx) => CODE_COL_ + 1 + idx)).concat([cols]);
    return {
      teamC,
      indC,
      headers,
      widths,
      cols,
      projectCol: cols,
      mergedCols,
      numCols: { from: CODE_COL_, count: 1 + teamC.length + indC.length + 1 },
      landscape: cfg.criteria.length >= WIDE_CRITERIA_ || cols >= WIDE_COLS_,
    };
  }

  /**
   * Lists the bookings in timetable order, each with its time label.
   *
   * @param {!Object} form The form.
   * @return {!Array<{r: !Object, time: string}>} The bookings.
   */
  function bookings_(form) {
    var days = form.slots?.days || [];
    return ResponsesRepository.readResponses(form)
      .filter((r) => r.slot)
      .map(function (r) {
        var p = SlotsRules.slotParts(form, r.slot);
        var di = days.indexOf(p.day);
        var ti = p.day ? p.day.times.indexOf(p.time) : -1;
        var label = p.day ? p.day.label + "  " + Rules.formatSlotLabel(p.day, p.time) : r.slot;
        return {
          r,
          time: label,
          order: (di < 0 ? UNKNOWN_ : di) * DAY_WEIGHT_ + (ti < 0 ? UNKNOWN_ : ti),
        };
      })
      .sort((a, b) => a.order - b.order);
  }

  /**
   * Builds one member row of cell values for the marks print sheet.
   *
   * @param {!Object} layout Dynamic layout descriptor.
   * @param {!Object} view Booking marks view.
   * @param {!Object} m Member row from `view.members`.
   * @param {{i: number, time: string, title: string, formula: string}} meta Row metadata.
   * @return {!Array<*>} Raw cell values for the row.
   */
  function memberValues_(layout, view, m, meta) {
    var row = [
      meta.i === 0 ? meta.time : "",
      meta.i + 1 + ".  " + m.name + (m.leader ? LEADER_MARK_ : ""),
      m.code,
    ];
    layout.teamC.forEach((c) =>
      row.push(meta.i === 0 && view.team[c.id] !== null ? view.team[c.id] : ""),
    );
    layout.indC.forEach((c) => row.push(m.values[c.id] === null ? "" : m.values[c.id]));
    row.push(m.total === null ? "" : m.total, meta.i === 0 ? (meta.formula ? "" : meta.title) : "");
    return row;
  }

  /**
   * Makes the rows, their tints and the block of each booking.
   *
   * @param {!Object} form The form.
   * @param {function(!Object): !Object} teamOf Gives the project link and team of a booking.
   * @param {!Object} layout Dynamic layout descriptor.
   * @return {{values: !Array<!Array<*>>, links: !Array<?string>,
   *     shades: !Array<!Array<string>>, blocks: !Array<!Object>}} Rows & links.
   */
  function markRows_(form, teamOf, layout) {
    var L = SheetViewsLayout;
    var P = PrintLayout;
    var out = { values: [], links: [], shades: [], blocks: [] };
    bookings_(form).forEach(function (b, g) {
      var behind = teamOf(b.r);
      var view = Rules.bookingMarksView(form, behind.team, b.r.mark);
      if (!view.members.length) return;
      var tints = SheetStyle.PALETTE.groups[g % 2].shades;
      var start = out.values.length + P.FIRST_ROW;
      var title = behind.title || b.r.title || "—";
      var formula = behind.link ? L.linkFormula(behind.link, title) : "";
      view.members.forEach(function (m, i) {
        out.values.push(memberValues_(layout, view, m, { i, time: b.time, title, formula }));
        out.links.push(i === 0 ? formula || null : "");
        out.shades.push(
          layout.widths.map((_, c) =>
            layout.mergedCols.indexOf(c + 1) !== -1 ? P.LABEL_FILL : tints[i % 2],
          ),
        );
      });
      out.blocks.push({ start, length: view.members.length });
    });
    return out;
  }

  /**
   * Writes the member rows under the header, then styles, merges team-level
   * columns only for multi-row blocks, and frames each booking.
   *
   * @param {!SpreadsheetApp.Sheet} sh The tab.
   * @param {!Object} rows The rows of `markRows_`.
   * @param {!Object} layout Dynamic layout descriptor.
   */
  function writeRows_(sh, rows, layout) {
    var L = SheetViewsLayout;
    var P = PrintLayout;
    var S = SheetStyle;
    var first = P.FIRST_ROW;
    var n = rows.values.length;
    sh.getRange(first, 1, n, layout.cols)
      .setValues(L.safeGrid(rows.values))
      .setBackgrounds(rows.shades)
      .setFontFamily(S.PALETTE.font)
      .setFontSize(P.BODY_FONT)
      .setVerticalAlignment("middle");
    L.writeLinks(sh, first, layout.projectCol, rows.links);
    sh.getRange(first, layout.numCols.from, n, layout.numCols.count).setHorizontalAlignment(
      "center",
    );
    sh.setRowHeights(first, n, ROW_PX_);
    layout.mergedCols.forEach(function (col) {
      L.styleLabelColumn(sh, { row: first, col, rows: n }, P.BLACK);
      L.mergeBlocks(sh, col, rows.blocks);
    });
    var last = n + P.HEADER_ROW;
    L.frameBlocks(sh, { cols: layout.cols, first, last }, rows.blocks);
    P.frame(sh.getRange(P.HEADER_ROW, 1, 1, layout.cols), S.PALETTE.ink);
  }

  /**
   * Rebuilds the print tab of the marks.
   *
   * @param {!Object} form The form.
   * @return {{sheetName: string, gid: number, count: number,
   *     landscape: boolean}} The tab; the count is the number of bookings.
   */
  function printMarks(form) {
    var L = SheetViewsLayout;
    var P = PrintLayout;
    var layout = layoutOf_(form);
    var ss = RequestMemo.openById(form.sheetId);
    var sh = L.freshView(ss, "Print - Marks");
    var metadata = FormMetadata.caption(form);
    var caption = metadata ? "  -  " + metadata : "";
    var title = String(L.safeCell(form.title + caption + "  -  Marks"));
    P.paintHeader(sh, title, layout.headers);
    SheetStyle.setWidths(sh, layout.widths);
    var rows = markRows_(form, KeyBookingService.bookingTeams(form), layout);
    if (!rows.values.length) {
      P.emptyNote(sh, layout.cols, "No bookings yet.");
      return P.printed(sh, 0, layout.landscape);
    }
    writeRows_(sh, rows, layout);
    return P.printed(sh, rows.blocks.length, layout.landscape);
  }

  return { printMarks };
})();
