/**
 * Reservations: each day is its own block with its bookings in timetable
 * order, using semantic column classes for desktop budgets and <=900px
 * editorial stacked cards.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var R = A.responses;
  var Rules = window.Rules;
  var ui = App.ui;
  var h = ui.h;
  var icon = ui.icon;

  /** The size of the link icon beside a project title. */
  var LINK_ICON = 15;

  /**
   * Draws the project title, linked to the team's Drive files when present.
   * Leaves blank cells truly empty so mobile cards omit unused lines.
   *
   * @param {!Object} s The submission.
   * @return {!Element} The cell.
   */
  function projectCell(s) {
    var href = App.ui.safeHref(s.link);
    if (!href) return h("td", { class: "col-title" }, s.title || "");
    return h(
      "td",
      { class: "col-title" },
      h(
        "a",
        { href: href, target: "_blank", rel: "noopener noreferrer" },
        s.title || "Open link",
        icon("link", LINK_ICON),
      ),
    );
  }

  /**
   * Draws the teammates cell with each Arabic name isolated in `<bdi>`.
   *
   * @param {!Array<!Object>} list Teammate objects.
   * @return {!Element} The cell.
   */
  function teammatesCell(list) {
    var names = list.map((m) => m.name).filter(Boolean);
    if (!names.length) return h("td", { class: "col-members" });
    var nodes = [];
    names.forEach((name, i) => {
      if (i) nodes.push(", ");
      nodes.push(ui.bdi(name));
    });
    return h("td", { class: "col-members" }, nodes);
  }

  /**
   * Builds the marks dialog subtitle (`Day · Time · N members` or `Solo`).
   *
   * @param {?Object} day Slot day descriptor.
   * @param {string} timeLabel Formatted time label.
   * @param {?Object} view Booking marks view.
   * @return {string} Subtitle text.
   */
  function markSubtitle(day, timeLabel, view) {
    var count = (view?.members || []).length;
    var teamText = count === 1 ? "Solo" : count > 1 ? count + " members" : "";
    return [day?.label || "", timeLabel || "", teamText].filter(Boolean).join(" · ");
  }

  /**
   * Draws the Mark cell of a booking, which opens its marks.
   *
   * @param {!Object} form The form.
   * @param {!Object} s The submission, with `marks` as the server gives them.
   * @param {{day: ?Object, time: string, page: (!Object|function())}} ctx Cell context.
   * @return {!Element} The cell.
   */
  function markCell(form, s, ctx) {
    var td = App.marks.cell({
      title: "Marks · " + (s.title || s.name || s.ref),
      subtitle: markSubtitle(ctx.day, ctx.time, s.marks),
      view: s.marks,
      canEdit: true,
      onSync: function (view) {
        s.marks = view;
        ctx.page?.syncSnap?.();
        if (App.printSheet) App.printSheet.reset();
      },
      save: function (change) {
        return A.call(
          "admin.marks.save",
          Object.assign({ slug: form.slug, submissionId: s.id }, change),
        ).then((out) => out.marks);
      },
    });
    td.classList.add("col-mark");
    return td;
  }

  /**
   * Draws a booking as a row of its day.
   *
   * @param {!Object} form The form.
   * @param {!Object} s The submission.
   * @param {{teammates: boolean, marks: boolean, dayMap: !Object}} cols Column options and day map.
   * @param {(!Object|function())} page Responses page state or reload callback.
   * @return {!Element} The row.
   */
  function bookingRow(form, s, cols, page) {
    var L = R.labelled;
    var slot = s.data?.slot || {};
    var day = slot.day ? cols.dayMap[slot.day] || null : null;
    var timeLabel = slot.time ? Rules.formatSlotLabel(day, slot.time) : "";
    var mateList = s.data.members?.length
      ? s.data.members
      : (s.teamMembers || []).filter((m) => !m.leader);
    return h(
      "tr",
      null,
      L("Time", h("td", { class: "col-time mono" }, timeLabel)),
      L("Team leader", h("td", { class: "col-name nm" }, ui.bdi(s.name))),
      L("Code", h("td", { class: "col-code mono" }, s.code || "")),
      L(
        "Phone",
        h(
          "td",
          { class: "col-phone mono tel" },
          s.phone ? h("a", { href: "tel:" + s.phone }, s.phone) : "",
        ),
      ),
      L("Project", projectCell(s)),
      cols.teammates ? L("Teammates", teammatesCell(mateList)) : null,
      cols.marks ? L("Mark", markCell(form, s, { day, time: timeLabel, page })) : null,
      L("Status", h("td", { class: "col-status" }, R.statusSelect(form, s, page?.onStatusChange))),
      h(
        "td",
        { class: "col-actions" },
        h(
          "div",
          { class: "row-actions" },
          R.detailsButton(form, s, page),
          R.moveButton(form, s, page),
          R.cancelButton(form, s, page),
        ),
      ),
    );
  }

  /**
   * Draws the head of the table of a day.
   *
   * @param {{teammates: boolean, marks: boolean}} cols Optional columns to show.
   * @return {!Element} The head.
   */
  function tableHead(cols) {
    return h(
      "thead",
      null,
      h(
        "tr",
        null,
        h("th", { scope: "col", class: "col-time" }, "Time"),
        h("th", { scope: "col", class: "col-name" }, "Team leader"),
        h("th", { scope: "col", class: "col-code" }, "Code"),
        h("th", { scope: "col", class: "col-phone" }, "Phone"),
        h("th", { scope: "col", class: "col-title" }, "Project"),
        cols.teammates ? h("th", { scope: "col", class: "col-members" }, "Teammates") : null,
        cols.marks ? h("th", { scope: "col", class: "col-mark" }, "Mark") : null,
        h("th", { scope: "col", class: "col-status" }, "Status"),
        h("th", { scope: "col", class: "col-actions" }),
      ),
    );
  }

  /**
   * Draws the bookings, grouped by day, inside a `.marks-host` container
   * synced with the toolbar's Show marks toggle.
   *
   * @param {!Object} form The form.
   * @param {!Array<!Object>} rows The submissions.
   * @param {(!Object|function())} page Responses page state or reload callback.
   * @return {!Element} The list.
   */
  R.bookings = function (form, rows, page) {
    var members = Rules.fieldByRole(form, "members");
    var showMarks = Rules.marksOn(form);
    var dayMap = Object.create(null);
    (form.slots?.days || []).forEach((d) => {
      dayMap[d.id] = d;
    });
    var cols = { teammates: !!members && members.enabled !== false, marks: showMarks, dayMap };
    var hostCls = "marks-host" + (showMarks && !App.marks.shown() ? " marks-hidden" : "");
    return h(
      "div",
      { class: hostCls },
      R.dayGroups(form, rows).map(function (g, i) {
        return h(
          "section",
          {
            class: "block single " + (i % 2 ? "tint-b" : "tint-a"),
            dataset: { day: g.id },
          },
          h(
            "div",
            { class: "day-head" },
            h("span", null, g.label + (g.date ? " (" + g.date + ")" : "")),
            h("span", null, g.rows.length + " booked"),
          ),
          h(
            "div",
            { class: "booking-scroll" },
            h(
              "table",
              { class: "mini booking-table" },
              tableHead(cols),
              h(
                "tbody",
                null,
                g.rows.map((s) => bookingRow(form, s, cols, page)),
              ),
            ),
          ),
        );
      }),
    );
  };
})(window.App);
