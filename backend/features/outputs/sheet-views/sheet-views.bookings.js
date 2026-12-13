/**
 * The Bookings view: every booking in timetable order, each day a block
 * with its label merged down the side.
 */

var SheetViewsBookings = (function () {
  /** The width of each column before the teammates, in pixels. */
  var COLUMN_PX_ = {
    day: 190,
    time: 140,
    leader: 300,
    code: 110,
    phone: 130,
    project: 280,
  };

  /** The widths in column order. */
  var WIDTHS_ = Object.values(COLUMN_PX_);

  /** The width of the teammates column, in pixels. */
  var TEAMMATES_PX_ = 240;

  /** The width of the marks summary column, in pixels. */
  var MARKS_PX_ = 160;

  /** The height of a booking row, in pixels. */
  var ROW_PX_ = 32;

  /** The column of the team leader, which is bold. */
  var LEADER_COL_ = 3;

  /** The column of the code; it and the phone are centred. */
  var CODE_COL_ = 4;

  /** The column of the project title / hyperlink. */
  var PROJECT_COL_ = 6;

  /** Where a day or time missing from the timetable sorts: last. */
  var UNKNOWN_ = 999;

  /** How far one day sorts from the next, more than any day's times. */
  var DAY_WEIGHT_ = 1000;

  /**
   * Gives the place of a booking in the timetable.
   *
   * @param {!Object} form The form.
   * @param {!Object} r The booking.
   * @return {number} Its place; smaller comes first.
   */
  function order_(form, r) {
    var days = form.slots?.days || [];
    var p = SlotsRules.slotParts(form, r.slot);
    var di = days.indexOf(p.day);
    var ti = p.day ? p.day.times.indexOf(p.time) : 0;
    return (di < 0 ? UNKNOWN_ : di) * DAY_WEIGHT_ + (ti < 0 ? UNKNOWN_ : ti);
  }

  /**
   * Reads the bookings in timetable order.
   *
   * @param {!Object} form The form.
   * @return {!Array<!Object>} The registrations that hold a slot.
   */
  function bookings_(form) {
    return ResponsesRepository.readResponses(form)
      .filter(function (r) {
        return r.slot;
      })
      .sort(function (a, b) {
        return order_(form, a) - order_(form, b);
      });
  }

  /**
   * Makes the row of one booking using live parent registration fields,
   * Drive link, and marks summary when available.
   *
   * @param {!Object} form The reservation form.
   * @param {!Object} p The slot of the booking, from `SlotsRules.slotParts`.
   * @param {!Object} r The booking.
   * @param {{withMembers: boolean, withMarks: boolean, teamOf: function(!Object): !Object}} opts
   *     Column flags and parent-team resolver.
   * @return {{vals: !Array<*>, link: ?string}} Plain values and link formula.
   */
  function bookingRow_(form, p, r, opts) {
    var behind = opts.teamOf(r);
    var timeLabel = Rules.formatSlotLabel(p.day, p.time);
    var title = behind.title || r.title || "";
    var formula = behind.link ? SheetViewsLayout.linkFormula(behind.link, title || "Link") : "";
    var row = ["", timeLabel, behind.name, behind.code, behind.phone, formula ? "" : title];
    if (opts.withMembers) {
      row.push(
        behind.teammates
          .map(function (member) {
            return member.name;
          })
          .filter(Boolean)
          .join(", "),
      );
    }
    if (opts.withMarks) {
      row.push(Rules.bookingMarksSummary(Rules.bookingMarksView(form, behind.team, r.mark)));
    }
    return { vals: row, link: formula || (title ? null : "") };
  }

  /**
   * Makes the rows, their tints and the block of each day.
   *
   * @param {!Object} form The form.
   * @param {!Array<!Object>} rows The bookings in order.
   * @param {{withMembers: boolean, withMarks: boolean, cols: number,
   *     teamOf: function(!Object): !Object}} opts Column flags and resolver.
   * @return {{values: !Array<!Array<*>>, links: !Array<?string>,
   *     shades: !Array<!Array<string>>, blocks: !Array<!Object>}} Rows & links.
   */
  function dayRows_(form, rows, opts) {
    var out = { values: [], links: [], shades: [], blocks: [] };
    var current = null;
    rows.forEach(function (r) {
      var p = SlotsRules.slotParts(form, r.slot);
      if (!current || current.dayId !== p.dayId) {
        current = {
          dayId: p.dayId,
          label: p.day ? p.day.label : p.dayId,
          start: out.values.length + SheetViewsLayout.FIRST_ROW,
          length: 0,
          style: SheetStyle.PALETTE.groups[out.blocks.length % 2],
        };
        out.blocks.push(current);
      }
      var tint = current.style.shades[current.length % 2];
      var dayLabel = current.length === 0 ? current.label : "";
      current.length++;
      var built = bookingRow_(form, p, r, opts);
      built.vals[0] = dayLabel;
      out.values.push(built.vals);
      out.links.push(built.link);
      var row = Array.from({ length: opts.cols }, () => tint);
      row[0] = current.style.solid;
      out.shades.push(row);
    });
    return out;
  }

  /**
   * Writes the rows of the bookings, labels each day and frames it.
   *
   * @param {!SpreadsheetApp.Sheet} sh The tab.
   * @param {{values: !Array<!Array<*>>, links: !Array<?string>,
   *     shades: !Array<!Array<string>>, blocks: !Array<!Object>}} rows Data.
   * @param {number} cols Total number of columns in the view.
   * @param {boolean} withMarks True when the trailing Marks column is shown.
   */
  function writeDays_(sh, rows, cols, withMarks) {
    var first = SheetViewsLayout.FIRST_ROW;
    var n = rows.values.length;
    SheetViewsLayout.writeRows(sh, rows.values, rows.shades);
    SheetViewsLayout.writeLinks(sh, first, PROJECT_COL_, rows.links);
    sh.getRange(first, LEADER_COL_, n, 1).setFontWeight("bold");
    sh.getRange(first, 2, n, 1).setHorizontalAlignment("center");
    sh.getRange(first, CODE_COL_, n, 2).setHorizontalAlignment("center");
    if (withMarks) sh.getRange(first, cols, n, 1).setHorizontalAlignment("center");
    SheetViewsLayout.styleLabelColumn(sh, { row: first, col: 1, rows: n });
    sh.setRowHeights(first, n, ROW_PX_);
    SheetViewsLayout.mergeBlocks(sh, 1, rows.blocks);
    SheetViewsLayout.frameBlocks(sh, { cols: cols, first: first, last: n + 1 }, rows.blocks);
  }

  /**
   * Rebuilds the Bookings view.
   *
   * @param {!Object} form The form as it validates.
   * @param {!SpreadsheetApp.Spreadsheet} ss The form's spreadsheet.
   */
  function build(form, ss) {
    var sh = SheetViewsLayout.freshView(ss, "Bookings");
    var membersField = Rules.fieldByRole(form, "members");
    var withMembers = !!(membersField && membersField.enabled !== false);
    var withMarks = Rules.marksOn(form);
    var headers = ["Day", "Time", "Team leader", "Code", "Phone", "Project"];
    var widths = WIDTHS_.slice();
    if (withMembers) {
      headers.push("Teammates");
      widths.push(TEAMMATES_PX_);
    }
    if (withMarks) {
      headers.push("Marks");
      widths.push(MARKS_PX_);
    }
    SheetViewsLayout.paintHeader(sh, headers);
    SheetStyle.setWidths(sh, widths);
    var rows = bookings_(form);
    if (!rows.length) {
      SheetViewsLayout.emptyView(sh, headers.length, "No bookings yet.");
      return;
    }
    var opts = {
      withMembers,
      withMarks,
      cols: headers.length,
      teamOf: KeyBookingService.bookingTeams(form),
    };
    writeDays_(sh, dayRows_(form, rows, opts), headers.length, withMarks);
  }

  return { build };
})();
