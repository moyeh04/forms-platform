/**
 * The print tab of one day of reservations: each booking in timetable
 * order, with its teammates when the form asks for them and an empty
 * column to sign.
 */

var PrintReservations = (function () {
  /** The width of each column before the teammates, in pixels. */
  var COLUMN_PX_ = {
    number: 60,
    time: 150,
    leader: 300,
    code: 110,
    project: 260,
  };

  /** The widths in column order. */
  var WIDTHS_ = Object.values(COLUMN_PX_);

  /** The width of the teammates column, in pixels. */
  var TEAMMATES_PX_ = 240;

  /** The width of the signature column, in pixels. */
  var SIGNATURE_PX_ = 160;

  /** The height of a booking row, in pixels. */
  var ROW_PX_ = 38;

  /** The column of the code, which is centred. */
  var CODE_COL_ = 4;

  /** The column of the project title / hyperlink. */
  var PROJECT_COL_ = 5;

  /**
   * Finds a day of the timetable.
   *
   * @param {!Object} vform The form as the rules read it.
   * @param {string} dayId The id of the day.
   * @return {!Object} The day.
   */
  function requireDay_(vform, dayId) {
    var days = vform.slots?.days || [];
    var day = days.find(function (d) {
      return d.id === dayId;
    });
    if (!day) {
      ApiError.fail("day_not_found", "That day is not in the timetable.");
    }
    return day;
  }

  /**
   * Groups the bookings of one day by their time.
   *
   * @param {!Object} form The form.
   * @param {!Object} vform The form as the rules read it.
   * @param {string} dayId The id of the day.
   * @return {!Object<string, !Array<!Object>>} The bookings by time.
   */
  function bookingsByTime_(form, vform, dayId) {
    var byTime = {};
    ResponsesRepository.readResponses(form).forEach(function (r) {
      var p = SlotsRules.slotParts(vform, r.slot);
      if (p.dayId !== dayId) return;
      byTime[p.time] = byTime[p.time] || [];
      byTime[p.time].push(r);
    });
    return byTime;
  }

  /**
   * Makes the row of one booking using live parent registration fields and
   * Drive link when available, returning plain cell values and any link formula.
   *
   * @param {string} time The time of the slot.
   * @param {!Object} r The booking.
   * @param {{withMembers: boolean, teamOf: function(!Object): !Object}} opts
   *     Teammate toggle and parent-team resolver.
   * @return {{vals: !Array<*>, link: ?string}} Plain values and link formula.
   */
  function bookingRow_(time, r, opts) {
    var behind = opts.teamOf(r);
    var title = behind.title || r.title || "";
    var formula = behind.link ? SheetViewsLayout.linkFormula(behind.link, title || "Link") : "";
    var row = ["", time, behind.name, behind.code, formula ? "" : title];
    if (opts.withMembers) {
      row.push(
        behind.teammates
          .map(function (m) {
            return m.name;
          })
          .filter(Boolean)
          .join(", "),
      );
    }
    row.push("");
    return { vals: row, link: formula || (title ? null : "") };
  }

  /**
   * Makes the row of a free time, with its number left empty.
   *
   * @param {string} time The time of the slot.
   * @param {number} cols How many columns the tab has.
   * @return {!Array<string>} The row.
   */
  function emptyRow_(time, cols) {
    var row = Array.from({ length: cols }, () => "");
    row[1] = time;
    return row;
  }

  /**
   * Makes the numbered rows of a day, in timetable order, followed by any
   * bookings left on slots that were switched off.
   *
   * @param {!Object} day The day.
   * @param {!Object<string, !Array<!Object>>} byTime The bookings by time.
   * @param {{withMembers: boolean, includeEmpty: boolean, slots: ?Object}} opts
   *     Options for teammates, free times, and slot formatting.
   * @return {{values: !Array<!Array<*>>, links: !Array<?string>}} Rows & links.
   */
  function dayRows_(day, byTime, opts) {
    var values = [];
    var links = [];
    var cols = WIDTHS_.length + (opts.withMembers ? 2 : 1);
    var seen = {};
    day.times.forEach(function (t) {
      seen[t] = true;
      var label = Rules.formatSlotLabel(day, t);
      var list = byTime[t] || [];
      if (!list.length && opts.includeEmpty) {
        values.push(emptyRow_(label, cols));
        links.push("");
      }
      list.forEach(function (r) {
        var built = bookingRow_(label, r, opts);
        values.push(built.vals);
        links.push(built.link);
      });
    });
    Object.keys(byTime)
      .filter(function (t) {
        return !seen[t];
      })
      .sort()
      .forEach(function (t) {
        var label = Rules.formatSlotLabel(day, t);
        byTime[t].forEach(function (r) {
          var built = bookingRow_(label, r, opts);
          values.push(built.vals);
          links.push(built.link);
        });
      });
    values.forEach(function (v, i) {
      v[0] = i + 1;
    });
    return { values: values, links: links };
  }

  /**
   * Writes the rows of a day under the header and frames them.
   *
   * @param {!SpreadsheetApp.Sheet} sh The tab.
   * @param {{values: !Array<!Array<*>>, links: !Array<?string>}} rows Data.
   * @param {number} cols How many columns the tab has.
   */
  function writeRows_(sh, rows, cols) {
    var first = PrintLayout.FIRST_ROW;
    var values = rows.values;
    sh.getRange(first, 1, values.length, cols)
      .setValues(SheetViewsLayout.safeGrid(values))
      .setFontFamily(SheetStyle.PALETTE.font)
      .setFontSize(PrintLayout.BODY_FONT)
      .setVerticalAlignment("middle");
    SheetViewsLayout.writeLinks(sh, first, PROJECT_COL_, rows.links);
    sh.getRange(first, 1, values.length, 2).setHorizontalAlignment("center");
    sh.getRange(first, CODE_COL_, values.length, 1).setHorizontalAlignment("center");
    sh.setRowHeights(first, values.length, ROW_PX_);
    PrintLayout.frame(
      sh.getRange(PrintLayout.HEADER_ROW, 1, values.length + 1, cols),
      PrintLayout.BLACK,
    );
  }

  /**
   * Rebuilds the print tab of one day of reservations.
   *
   * @param {!Object} form The form.
   * @param {string} dayId The id of the day.
   * @param {boolean} includeEmpty Whether free times get an empty row.
   * @return {{sheetName: string, gid: number, count: number,
   *     landscape: boolean}} The tab.
   */
  function printDay(form, dayId, includeEmpty) {
    var day = requireDay_(form, dayId);
    var membersField = Rules.fieldByRole(form, "members");
    var withMembers = !!(membersField && membersField.enabled !== false);
    var byTime = bookingsByTime_(form, form, dayId);
    var rows = dayRows_(day, byTime, {
      withMembers: withMembers,
      includeEmpty: includeEmpty,
      slots: form.slots,
      teamOf: Object.keys(byTime).length ? KeyBookingService.bookingTeams(form) : null,
    });
    var ss = RequestMemo.openById(form.sheetId);
    var sh = SheetViewsLayout.freshView(ss, PrintLayout.sheetName(day.label));
    var headers = ["No.", "Time", "Team leader", "Code", "Project"];
    if (withMembers) headers.push("Teammates");
    headers.push("Signature");
    var date = day.date ? "  (" + day.date + ")" : "";
    PrintLayout.paintHeader(sh, form.title + "  -  " + day.label + date, headers);
    SheetStyle.setWidths(sh, WIDTHS_.concat(withMembers ? [TEAMMATES_PX_] : [], [SIGNATURE_PX_]));
    if (rows.values.length) writeRows_(sh, rows, headers.length);
    else {
      PrintLayout.emptyNote(sh, headers.length, "No bookings for this day.");
    }
    return PrintLayout.printed(sh, rows.values.length);
  }

  return { printDay };
})();
