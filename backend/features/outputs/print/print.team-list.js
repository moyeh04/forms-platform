/**
 * The print tab of everyone, team by team: each member on a row, with the
 * team number and the task merged down the side of the team.
 */

var PrintTeamList = (function () {
  /** The width of each column, in pixels. */
  var COLUMN_PX_ = {
    team: 70,
    name: 330,
    code: 120,
    task: 300,
  };

  /** The widths in column order. */
  var WIDTHS_ = Object.values(COLUMN_PX_);

  /** How many columns the tab has. */
  var COLS_ = WIDTHS_.length;

  /** The height of a member row, in pixels. */
  var ROW_PX_ = 30;

  /** The column of the member names, which are bold. */
  var NAME_COL_ = 2;

  /** The column of the codes, which are centred. */
  var CODE_COL_ = 3;

  /** The column of the merged task. */
  var TASK_COL_ = 4;

  /** The mark after the name of a team leader. */
  var LEADER_MARK_ = "  ★";

  /** What a task without a title shows. */
  var NO_TITLE_ = "—";

  /**
   * Makes the rows, their tints and the block of each team.
   *
   * @param {!Object} form The form.
   * @return {{values: !Array<!Array<*>>, links: !Array<?string>,
   *     shades: !Array<!Array<string>>, blocks: !Array<!Object>}} Rows & links.
   */
  function teamRows_(form) {
    var out = { values: [], links: [], shades: [], blocks: [] };
    TeamsService.teamBlocks(form).forEach(function (t, g) {
      var tints = SheetStyle.PALETTE.groups[g % 2].shades;
      var start = out.values.length + PrintLayout.FIRST_ROW;
      var title = t.response.title || NO_TITLE_;
      var formula = t.response.link ? SheetViewsLayout.linkFormula(t.response.link, title) : "";
      t.members.forEach(function (m, i) {
        var mark = m.leader ? LEADER_MARK_ : "";
        out.values.push([
          i === 0 ? t.number : "",
          i + 1 + ".  " + m.name + mark,
          m.code,
          i === 0 ? (formula ? "" : title) : "",
        ]);
        out.links.push(i === 0 ? formula || null : "");
        out.shades.push([
          PrintLayout.LABEL_FILL,
          tints[i % 2],
          tints[i % 2],
          PrintLayout.LABEL_FILL,
        ]);
      });
      out.blocks.push({ start: start, length: t.members.length });
    });
    return out;
  }

  /**
   * Writes the member rows under the header, then styles, merges and frames
   * each team.
   *
   * @param {!SpreadsheetApp.Sheet} sh The tab.
   * @param {{values: !Array<!Array<*>>, links: !Array<?string>,
   *     shades: !Array<!Array<string>>, blocks: !Array<!Object>}} rows Data.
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
    SheetViewsLayout.writeLinks(sh, first, TASK_COL_, rows.links);
    sh.getRange(first, NAME_COL_, n, 1).setFontWeight("bold");
    sh.getRange(first, CODE_COL_, n, 1).setHorizontalAlignment("center");
    SheetViewsLayout.styleLabelColumn(sh, { row: first, col: 1, rows: n }, PrintLayout.BLACK);
    SheetViewsLayout.styleLabelColumn(
      sh,
      { row: first, col: TASK_COL_, rows: n },
      PrintLayout.BLACK,
    );
    sh.setRowHeights(first, n, ROW_PX_);
    SheetViewsLayout.mergeBlocks(sh, 1, rows.blocks);
    SheetViewsLayout.mergeBlocks(sh, TASK_COL_, rows.blocks);
    var last = n + PrintLayout.HEADER_ROW;
    SheetViewsLayout.frameBlocks(sh, { cols: COLS_, first: first, last: last }, rows.blocks);
    PrintLayout.frame(sh.getRange(PrintLayout.HEADER_ROW, 1, 1, COLS_), SheetStyle.PALETTE.ink);
  }

  /**
   * Rebuilds the print tab of the team list.
   *
   * @param {!Object} form The form.
   * @return {{sheetName: string, gid: number, count: number,
   *     landscape: boolean}} The tab; the count is the number of teams.
   */
  function printList(form) {
    var ss = RequestMemo.openById(form.sheetId);
    var sh = SheetViewsLayout.freshView(ss, "Print - Team list");
    var headers = ["Team", "Team member name", "Code"];
    headers.push(TeamsService.teamThing(form));
    var metadata = FormMetadata.caption(form);
    var caption = metadata ? "  -  " + metadata : "";
    PrintLayout.paintHeader(sh, form.title + caption + "  -  Team list", headers);
    SheetStyle.setWidths(sh, WIDTHS_);
    var rows = teamRows_(form);
    if (!rows.values.length) {
      PrintLayout.emptyNote(sh, COLS_, "No registrations yet.");
      return PrintLayout.printed(sh, 0);
    }
    writeRows_(sh, rows);
    return PrintLayout.printed(sh, rows.blocks.length);
  }

  return { printList };
})();
