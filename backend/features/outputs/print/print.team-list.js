/**
 * The print tab of everyone, team by team: each member on a row with
 * selectable profile columns, merged team number and project/task columns,
 * cohesive team-group colouring, and auto widths.
 */

var PrintTeamList = (function () {
  var ALLOWED_COLS_ = ["team", "name", "code", "section", "phone", "email", "level", "title"];
  var DEFAULT_COLS_ = ["team", "name", "code", "title"];
  var ALIASES_ = { project: "title", task: "title" };
  var WIDE_COLS_ = 7;
  var ROW_PX_ = 30;
  var NO_TITLE_ = "—";

  /**
   * Builds the column layout descriptor for a team list print sheet.
   *
   * @param {!Object} form The form.
   * @param {?Array<string>=} columns Optional selected column ids.
   * @return {!Object} Compiled layout descriptor.
   */
  function layoutOf_(form, columns) {
    var thing = TeamsService.teamThing(form);
    var cols = PrintColumns.pickColumns(columns, ALLOWED_COLS_, DEFAULT_COLS_, ALIASES_).map((id) =>
      PrintColumns.spec(id, id === "title" ? { label: thing, merged: true, center: true } : null),
    );
    return PrintColumns.compileCols(cols, {
      linkId: "title",
      landscape: cols.length >= WIDE_COLS_,
    });
  }

  /**
   * Rebuilds the print tab of the team list.
   *
   * @param {!Object} form The form.
   * @param {?Array<string>=} columns Optional selected column ids.
   * @return {{sheetName: string, gid: number, count: number, landscape: boolean}} The tab.
   */
  function printList(form, columns) {
    var P = PrintLayout;
    var layout = layoutOf_(form, columns);
    var sh = SheetViewsLayout.freshView(RequestMemo.openById(form.sheetId), "Print - Team list");
    var rows = P.emptyRows();
    TeamsService.teamBlocks(form).forEach(function (t, g) {
      var title = t.response.title || NO_TITLE_;
      var formula = t.response.link ? SheetViewsLayout.linkFormula(t.response.link, title) : "";
      var fb = { email: t.response.email || "", level: t.response.data?.level || "" };
      P.appendBlock(rows, layout, {
        groupIdx: g,
        members: t.members,
        formula,
        readCell: (col, m, i) => {
          if (col.id === "team") return i === 0 ? t.number : "";
          if (col.id === "title") return i === 0 ? title : "";
          return PrintColumns.memberCell(col.id, { i, m, fallback: fb });
        },
      });
    });
    return P.finishSheet(sh, P.titleOf(form, "Team list"), rows, {
      layout,
      emptyNote: "No registrations yet.",
      rowPx: ROW_PX_,
      boldName: true,
      blockFrames: true,
      countBlocks: true,
    });
  }

  return { printList };
})();
