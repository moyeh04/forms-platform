/**
 * The print tab of reservations: either one timetable day or an "All Bookings"
 * overview across all days, with selectable columns, clickable project links,
 * alternating editorial tints, and auto column widths.
 */

var PrintReservations = (function () {
  var ALLOWED_COLS_ = [
    "number,day,time,name,code,section,level,phone",
    "email,title,members,marks,status,signature",
  ]
    .join(",")
    .split(",");
  var ALIASES_ = { project: "title", mark: "marks" };
  var STATUS_LABEL_ = {
    new: "New",
    in_review: "In review",
    approved: "Approved",
    rejected: "Rejected",
  };
  var WIDE_COLS_ = 8;
  var ROW_PX_ = 38;

  /**
   * Reads one cell's display value for a booking row.
   *
   * @param {string} id Column id.
   * @param {!Object} ctx Row context (`form`, `dayText`, `time`, `r`, `behind`, `title`).
   * @return {*} Cell display value.
   */
  function cellValue_(id, ctx) {
    if (id === "number") return "99";
    if (id === "day") return ctx.dayText;
    if (id === "time" || id === "title") return ctx[id];
    if (id === "members") {
      return ctx.behind.teammates
        .map((m) => m.name)
        .filter(Boolean)
        .join(", ");
    }
    if (id === "marks") {
      return ctx.marksOn
        ? Rules.bookingMarksSummary(Rules.bookingMarksView(ctx.form, ctx.behind.team, ctx.r.mark))
        : "";
    }
    if (id === "status") return STATUS_LABEL_[ctx.r.status] || ctx.r.status || "";
    return id === "signature" ? "" : ctx.behind[id] || "";
  }

  /**
   * Builds the column layout descriptor for a single day or all-days overview.
   *
   * @param {!Object} form The reservation form.
   * @param {boolean} isAll True when building the all-bookings overview.
   * @param {?Array<string>=} columns Optional selected column ids.
   * @return {!Object} Compiled layout descriptor.
   */
  function layoutOf_(form, isAll, columns) {
    var mf = Rules.fieldByRole(form, "members");
    var fallback = (isAll ? ["number", "day"] : ["number"]).concat(
      ["time", "name", "code", "title"],
      mf && mf.enabled !== false ? ["members"] : [],
      ["signature"],
    );
    var picked = PrintColumns.pickColumns(columns, ALLOWED_COLS_, fallback, ALIASES_);
    if (isAll && picked.indexOf("day") === -1) {
      picked.splice(picked[0] === "number" ? 1 : 0, 0, "day");
    }
    var cols = picked.map((id) =>
      PrintColumns.spec(id, id === "name" ? { label: "Team leader" } : undefined),
    );
    var lay = PrintColumns.compileCols(cols, {
      linkId: "title",
      landscape: cols.length >= WIDE_COLS_,
    });
    lay.marksOn = Rules.marksOn(form);
    return lay;
  }

  /**
   * Groups bookings by day id and slot time.
   *
   * @param {!Object} form The form.
   * @return {!Object<string, !Object<string, !Array<!Object>>>} Map `dayId -> time -> rows`.
   */
  function bookingsByDay_(form) {
    var byDay = Object.create(null);
    ResponsesRepository.readResponses(form).forEach(function (r) {
      if (!r.slot) return;
      var p = SlotsRules.slotParts(form, r.slot);
      var bucket = byDay[p.dayId] || (byDay[p.dayId] = Object.create(null));
      (bucket[p.time] = bucket[p.time] || []).push(r);
    });
    return byDay;
  }

  /**
   * Appends one rendered row to `out` with its alternating day-group shade.
   *
   * @param {!Object} out Accumulator (`values`, `display`, `links`, `shades`).
   * @param {!Object} row Built row (`vals`, `disp`, `link`).
   * @param {!Object} opts Build options (`layout`, `palette`).
   * @param {number} start 1-based starting row of the current day block.
   */
  function pushRow_(out, row, opts, start) {
    var tint = opts.palette[(out.values.length + PrintLayout.FIRST_ROW - start) % 2];
    out.values.push(row.vals);
    out.display.push(row.disp);
    out.links.push(row.link);
    out.shades.push(
      opts.layout.cols.map((c) => (c.id === "day" && opts.dayFill ? opts.dayFill : tint)),
    );
  }

  /**
   * Appends rows for one time slot (optional empty slot row or booked rows).
   *
   * @param {!Object} slotCtx Slot descriptor (`day`, `dayText`, `t`, `list`, `start`).
   * @param {!Object} opts Build options (`form`, `layout`, `includeEmpty`, `teamOf`, `palette`).
   * @param {!Object} out Accumulator.
   */
  function appendSlot_(slotCtx, opts, out) {
    var lay = opts.layout;
    var time = Rules.formatSlotLabel(slotCtx.day, slotCtx.t);
    if (!slotCtx.list.length && opts.includeEmpty) {
      var empty = lay.cols.map((c) =>
        c.id === "day" ? slotCtx.dayText : c.id === "time" ? time : "",
      );
      pushRow_(out, { vals: empty, disp: empty, link: "" }, opts, slotCtx.start);
    }
    slotCtx.list.forEach(function (r) {
      var behind = opts.teamOf(r);
      var title = behind.title || r.title || "";
      var formula = behind.link ? SheetViewsLayout.linkFormula(behind.link, title || "Link") : "";
      var ctx = {
        form: opts.form,
        dayText: slotCtx.dayText,
        time,
        r,
        behind,
        title,
        marksOn: lay.marksOn,
      };
      var disp = lay.cols.map((c) => cellValue_(c.id, ctx));
      var vals = disp.slice();
      if (formula && lay.linkCol) vals[lay.linkCol - 1] = "";
      pushRow_(out, { vals, disp, link: formula || (title ? null : "") }, opts, slotCtx.start);
    });
  }

  /**
   * Appends one day's rows in timetable order (plus booked switched-off slots).
   *
   * @param {!Object} day Timetable day descriptor.
   * @param {!Object<string, !Array<!Object>>} byTime Bookings keyed by time.
   * @param {!Object} opts Build options (`form`, `layout`, `includeEmpty`, `teamOf`, `palette`).
   * @param {!Object} out Accumulator (`values`, `display`, `links`, `shades`, `blocks`).
   */
  function appendDay_(day, byTime, opts, out) {
    var start = out.values.length + PrintLayout.FIRST_ROW;
    var dayText = day.label + (day.date ? " (" + day.date + ")" : "");
    var seen = Object.create(null);
    (day.times || []).forEach(function (t) {
      seen[t] = true;
      appendSlot_({ day, dayText, t, list: byTime[t] || [], start }, opts, out);
    });
    Object.keys(byTime)
      .filter((t) => !seen[t])
      .sort()
      .forEach((t) => appendSlot_({ day, dayText, t, list: byTime[t], start }, opts, out));
    var len = out.values.length + PrintLayout.FIRST_ROW - start;
    if (len > 0) out.blocks.push({ start, length: len });
  }

  /**
   * Lists the days to render: one named day or every timetable day + orphans.
   *
   * @param {!Object} form The reservation form.
   * @param {string} dayId Day id, or `"all"`.
   * @param {!Object} byDay Bookings grouped by day id.
   * @return {!Array<!Object>} Ordered day descriptors.
   */
  function targetDays_(form, dayId, byDay) {
    var days = (form.slots?.days || []).slice();
    if (dayId !== "all") {
      var found = days.find((d) => d.id === dayId);
      if (!found) ApiError.fail("day_not_found", "That day is not in the timetable.");
      return [found];
    }
    var known = Object.create(null);
    days.forEach((d) => (known[d.id] = true));
    Object.keys(byDay)
      .filter((id) => !known[id])
      .sort()
      .forEach((id) => days.push({ id, label: id, date: "", times: [] }));
    return days;
  }

  /**
   * Rebuilds the print tab of one day or `"all"` days of reservations.
   *
   * @param {!Object} form The form.
   * @param {string} dayId The day id, or `"all"` for the overview tab.
   * @param {boolean} includeEmpty Whether free times get an empty row.
   * @param {?Array<string>=} columns Optional selected column ids.
   * @return {{sheetName: string, gid: number, count: number, landscape: boolean}} The tab.
   */
  function printDay(form, dayId, includeEmpty, columns) {
    var P = PrintLayout;
    var isAll = dayId === "all";
    var layout = layoutOf_(form, isAll, columns);
    var byDay = bookingsByDay_(form);
    var days = targetDays_(form, dayId, byDay);
    var hasBookings = days.some((d) => Object.keys(byDay[d.id] || {}).length > 0);
    var teamOf = hasBookings ? KeyBookingService.bookingTeams(form) : null;
    var out = P.emptyRows();
    days.forEach(function (day, idx) {
      var group = P.GROUPS[idx % 2];
      var palette = isAll ? group.rows : P.ROW_STRIPES;
      var dayFill = isAll ? group.merged : "";
      appendDay_(
        day,
        byDay[day.id] || {},
        { form, layout, includeEmpty, teamOf, palette, dayFill },
        out,
      );
    });
    var numIdx = layout.cols.findIndex((c) => c.id === "number");
    if (numIdx !== -1) out.values.forEach((v, i) => (v[numIdx] = i + 1));
    var sh = SheetViewsLayout.freshView(
      RequestMemo.openById(form.sheetId),
      P.sheetName(isAll ? "All Bookings" : days[0].label),
    );
    var title = isAll
      ? P.titleOf(form, "All Bookings")
      : form.title + "  -  " + days[0].label + (days[0].date ? "  (" + days[0].date + ")" : "");
    return P.finishSheet(sh, title, out, {
      layout,
      emptyNote: isAll ? "No bookings yet." : "No bookings for this day.",
      rowPx: ROW_PX_,
      blockFrames: isAll,
    });
  }

  return { printDay };
})();
