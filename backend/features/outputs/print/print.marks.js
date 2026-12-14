/**
 * The print tab of the marks of every booking, in timetable order: each
 * member on a row with selectable profile columns, dynamic Team and Individual
 * criteria columns, total, cohesive team-group colouring, and auto widths.
 */

var PrintMarks = (function () {
  var ALLOWED_COLS_ = "time,name,code,section,level,phone,email,marks,project".split(",");
  var DEFAULT_COLS_ = ["time", "name", "code", "marks", "project"];
  var ALIASES_ = { title: "project", mark: "marks" };
  var SCORE_MIN_PX_ = 95;
  var SCORE_MAX_PX_ = 180;
  var WIDE_CRITERIA_ = 4;
  var WIDE_COLS_ = 8;
  var ROW_PX_ = 30;
  var UNKNOWN_ = 999;
  var DAY_WEIGHT_ = 1000;

  /**
   * Reads one cell's display value for a member row.
   *
   * @param {!Object} col Column descriptor.
   * @param {!Object} ctx Row context (`i`, `m`, `view`, `behind`, `time`, `title`).
   * @return {*} Cell display value.
   */
  function cellValue_(col, ctx) {
    if (col.id === "time") return ctx.i === 0 ? ctx.time : "";
    if (col.id === "project") return ctx.i === 0 ? ctx.title : "";
    if (col.id === "tc") {
      var tv = ctx.view.team[col.crit.id];
      return ctx.i === 0 && tv !== null ? tv : "";
    }
    if (col.id === "ic") {
      var iv = ctx.m.values[col.crit.id];
      return iv === null ? "" : iv;
    }
    if (col.id === "total") return ctx.m.total === null ? "" : ctx.m.total;
    return PrintColumns.memberCell(col.id, { i: ctx.i, m: ctx.m, fallback: ctx.behind });
  }

  /**
   * Builds a score column descriptor for a team/individual criterion or total.
   *
   * @param {string} id Column kind (`tc`, `ic`, or `total`).
   * @param {string} label Column header text.
   * @param {?Object} crit Criterion descriptor, or null for Total.
   * @param {boolean} merged True for vertically merged team criteria.
   * @return {!Object} Column descriptor.
   */
  function scoreCol_(id, label, crit, merged) {
    return { id, crit, label, min: SCORE_MIN_PX_, max: SCORE_MAX_PX_, merged, center: true };
  }

  /**
   * Computes dynamic columns and layout metadata for the booking marks sheet.
   *
   * @param {!Object} form The booking form.
   * @param {?Array<string>=} columns Optional selected column ids.
   * @return {!Object} Compiled layout descriptor.
   */
  function layoutOf_(form, columns) {
    var cfg = Rules.marksConfig(form);
    var teamC = cfg.criteria.filter((c) => c.scope === MarkScope.TEAM);
    var indC = cfg.criteria.filter((c) => c.scope === MarkScope.INDIVIDUAL);
    var grandMax = Rules.roundMark(cfg.criteria.reduce((sum, c) => sum + c.max, 0));
    var picked = PrintColumns.pickColumns(columns, ALLOWED_COLS_, DEFAULT_COLS_, ALIASES_);
    if (picked.indexOf("marks") === -1) {
      var pi = picked.indexOf("project");
      picked.splice(pi < 0 ? picked.length : pi, 0, "marks");
    }
    var cols = [];
    picked.forEach(function (id) {
      if (id !== "marks") {
        cols.push(PrintColumns.spec(id, id === "time" ? { merged: true } : undefined));
        return;
      }
      teamC.forEach((c) => cols.push(scoreCol_("tc", c.name + " / " + c.max, c, true)));
      indC.forEach((c) => cols.push(scoreCol_("ic", c.name + " / " + c.max, c, false)));
      cols.push(scoreCol_("total", "Total / " + grandMax, null, false));
    });
    var wide =
      (picked.indexOf("marks") !== -1 && cfg.criteria.length >= WIDE_CRITERIA_) ||
      cols.length >= WIDE_COLS_;
    return PrintColumns.compileCols(cols, { linkId: "project", landscape: wide });
  }

  /**
   * Lists the bookings in timetable order, each with its time label.
   *
   * @param {!Object} form The form.
   * @return {!Array<{r: !Object, time: string}>} The bookings.
   */
  function bookings_(form) {
    var days = (form.slots && form.slots.days) || [];
    return ResponsesRepository.readResponses(form)
      .filter((r) => r.slot)
      .map(function (r) {
        var p = SlotsRules.slotParts(form, r.slot);
        var di = days.indexOf(p.day);
        var ti = p.day ? p.day.times.indexOf(p.time) : -1;
        var time = p.day ? p.day.label + "  " + Rules.formatSlotLabel(p.day, p.time) : r.slot;
        return {
          r,
          time,
          order: (di < 0 ? UNKNOWN_ : di) * DAY_WEIGHT_ + (ti < 0 ? UNKNOWN_ : ti),
        };
      })
      .sort((a, b) => a.order - b.order);
  }

  /**
   * Rebuilds the print tab of the marks.
   *
   * @param {!Object} form The form.
   * @param {?Array<string>=} columns Optional selected column ids.
   * @return {{sheetName: string, gid: number, count: number, landscape: boolean}} The tab.
   */
  function printMarks(form, columns) {
    var P = PrintLayout;
    var layout = layoutOf_(form, columns);
    var sh = SheetViewsLayout.freshView(RequestMemo.openById(form.sheetId), "Print - Marks");
    var teamOf = KeyBookingService.bookingTeams(form);
    var rows = P.emptyRows();
    bookings_(form).forEach(function (b) {
      var behind = teamOf(b.r);
      var view = Rules.bookingMarksView(form, behind.team, b.r.mark);
      if (!view.members.length) return;
      var title = behind.title || b.r.title || "—";
      var formula = behind.link ? SheetViewsLayout.linkFormula(behind.link, title) : "";
      P.appendBlock(rows, layout, {
        groupIdx: rows.blocks.length,
        members: view.members,
        formula,
        readCell: (col, m, i) => cellValue_(col, { i, m, view, behind, time: b.time, title }),
      });
    });
    return P.finishSheet(sh, P.titleOf(form, "Marks"), rows, {
      layout,
      emptyNote: "No bookings yet.",
      rowPx: ROW_PX_,
      blockFrames: true,
      countBlocks: true,
    });
  }

  return { printMarks };
})();
