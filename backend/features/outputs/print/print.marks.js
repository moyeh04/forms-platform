/**
 * The print tab of the marks of every booking, in timetable order: each
 * member on a row with their individual mark and total, and the time,
 * project and team mark merged down the side of the team.
 */

var PrintMarks = (function () {
  /** The width of each column, in pixels. */
  var COLUMN_PX_ = {
    time: 200,
    name: 300,
    code: 110,
    team: 90,
    own: 100,
    total: 90,
    project: 260,
  };

  /** The widths in column order. */
  var WIDTHS_ = Object.values(COLUMN_PX_);

  /** How many columns the tab has. */
  var COLS_ = WIDTHS_.length;

  /** The height of a member row, in pixels. */
  var ROW_PX_ = 30;

  /** The column of the time. */
  var TIME_COL_ = 1;

  /** The column of the team mark. */
  var TEAM_COL_ = 4;

  /** The column of the project. */
  var PROJECT_COL_ = 7;

  /** The columns merged down a team: time, team mark and project. */
  var MERGED_COLS_ = [TIME_COL_, TEAM_COL_, PROJECT_COL_];

  /** The first column of numbers, which are centred, and how many. */
  var NUMBER_COLS_ = { from: 3, count: 4 };

  /** The mark after the name of a team leader. */
  var LEADER_MARK_ = "  ★";

  /** Where a booking on a day or time the form no longer lists sorts. */
  var UNKNOWN_ = 999;

  /** The sort weight of one day, larger than the times a day has. */
  var DAY_WEIGHT_ = 1000;

  /**
   * Lists the bookings in timetable order, each with its time label.
   *
   * @param {!Object} form The form.
   * @return {!Array<{r: !Object, time: string}>} The bookings.
   */
  function bookings_(form) {
    var days = form.slots?.days || [];
    return ResponsesRepository.readResponses(form)
      .filter(function (r) {
        return r.slot;
      })
      .map(function (r) {
        var p = SlotsRules.slotParts(form, r.slot);
        var di = days.indexOf(p.day);
        var ti = p.day ? p.day.times.indexOf(p.time) : -1;
        var label = p.day ? p.day.label + "  " + Rules.formatSlotLabel(p.day, p.time) : r.slot;
        return {
          r: r,
          time: label,
          order: (di < 0 ? UNKNOWN_ : di) * DAY_WEIGHT_ + (ti < 0 ? UNKNOWN_ : ti),
        };
      })
      .sort(function (a, b) {
        return a.order - b.order;
      });
  }

  /**
   * Makes the rows, their tints and the block of each booking.
   *
   * @param {!Object} form The form.
   * @param {function(!Object): !Object} teamOf Gives the project link and
   *     the team of a booking, as `KeyBookingService.bookingTeams` does.
   * @return {{values: !Array<!Array<*>>, links: !Array<?string>,
   *     shades: !Array<!Array<string>>, blocks: !Array<!Object>}} Rows & links.
   */
  function markRows_(form, teamOf) {
    var out = { values: [], links: [], shades: [], blocks: [] };
    bookings_(form).forEach(function (b, g) {
      var behind = teamOf(b.r);
      var view = Rules.bookingMarksView(form, behind.team, b.r.mark);
      if (!view.members.length) return;
      var tints = SheetStyle.PALETTE.groups[g % 2].shades;
      var start = out.values.length + PrintLayout.FIRST_ROW;
      var link = behind.link;
      var title = behind.title || b.r.title || "—";
      var formula = link ? SheetViewsLayout.linkFormula(link, title) : "";
      view.members.forEach(function (m, i) {
        out.values.push([
          i === 0 ? b.time : "",
          i + 1 + ".  " + m.name + (m.leader ? LEADER_MARK_ : ""),
          m.code,
          i === 0 && view.team !== null ? view.team : "",
          m.mark === null ? "" : m.mark,
          m.total === null ? "" : m.total,
          i === 0 ? (formula ? "" : title) : "",
        ]);
        out.links.push(i === 0 ? formula || null : "");
        out.shades.push(
          WIDTHS_.map(function (_, c) {
            return MERGED_COLS_.indexOf(c + 1) !== -1 ? PrintLayout.LABEL_FILL : tints[i % 2];
          }),
        );
      });
      out.blocks.push({ start: start, length: view.members.length });
    });
    return out;
  }

  /**
   * Writes the member rows under the header, then styles, merges and frames
   * each booking.
   *
   * @param {!SpreadsheetApp.Sheet} sh The tab.
   * @param {!Object} rows The rows of `markRows_`.
   */
  function writeRows_(sh, rows) {
    var first = PrintLayout.FIRST_ROW;
    var n = rows.values.length;
    sh.getRange(first, 1, n, COLS_)
      .setValues(SheetViewsLayout.safeGrid(rows.values))
      .setBackgrounds(rows.shades)
      .setFontFamily(SheetStyle.PALETTE.font)
      .setFontSize(PrintLayout.BODY_FONT)
      .setVerticalAlignment("middle");
    SheetViewsLayout.writeLinks(sh, first, PROJECT_COL_, rows.links);
    sh.getRange(first, NUMBER_COLS_.from, n, NUMBER_COLS_.count).setHorizontalAlignment("center");
    sh.setRowHeights(first, n, ROW_PX_);
    MERGED_COLS_.forEach(function (col) {
      SheetViewsLayout.styleLabelColumn(sh, { row: first, col: col, rows: n }, PrintLayout.BLACK);
      SheetViewsLayout.mergeBlocks(sh, col, rows.blocks);
    });
    var last = n + PrintLayout.HEADER_ROW;
    SheetViewsLayout.frameBlocks(sh, { cols: COLS_, first: first, last: last }, rows.blocks);
    PrintLayout.frame(sh.getRange(PrintLayout.HEADER_ROW, 1, 1, COLS_), SheetStyle.PALETTE.ink);
  }

  /**
   * Rebuilds the print tab of the marks.
   *
   * @param {!Object} form The form.
   * @return {{sheetName: string, gid: number, count: number,
   *     landscape: boolean}} The tab; the count is the number of bookings.
   */
  function printMarks(form) {
    var scale = Rules.marksScale(form);
    var ss = RequestMemo.openById(form.sheetId);
    var sh = SheetViewsLayout.freshView(ss, "Print - Marks");
    var headers = [
      "Time",
      "Team member name",
      "Code",
      "Team / " + scale.team,
      "Individual / " + scale.individual,
      "Total / " + (scale.team + scale.individual),
      "Project",
    ];
    var metadata = FormMetadata.caption(form);
    var caption = metadata ? "  -  " + metadata : "";
    PrintLayout.paintHeader(sh, form.title + caption + "  -  Marks", headers);
    SheetStyle.setWidths(sh, WIDTHS_);
    var rows = markRows_(form, KeyBookingService.bookingTeams(form));
    if (!rows.values.length) {
      PrintLayout.emptyNote(sh, COLS_, "No bookings yet.");
      return PrintLayout.printed(sh, 0);
    }
    writeRows_(sh, rows);
    return PrintLayout.printed(sh, rows.blocks.length);
  }

  return { printMarks };
})();
