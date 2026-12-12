/**
 * Reservations: each day is its own block with its bookings in the order
 * of the timetable.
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
   * Gives the Drive link of a booking: the answer to the link question, or
   * to the first Drive link question when none has that role.
   *
   * @param {!Object} form The form.
   * @param {!Object} s The submission.
   * @return {string} The link, or "" when there is none.
   */
  function driveLinkOf(form, s) {
    if (s.link) return s.link;
    var f = (form.fields || []).find(function (fd) {
      return fd.type === "drive_link" && s.data[fd.id];
    });
    return f ? s.data[f.id] : "";
  }

  /**
   * Draws the project title, a link to its Drive files when it has one.
   *
   * @param {!Object} form The form.
   * @param {!Object} s The submission.
   * @return {!Element} The cell.
   */
  function projectCell(form, s) {
    var link = driveLinkOf(form, s);
    if (!link) return h("td", null, s.title);
    return h(
      "td",
      null,
      h(
        "a",
        { href: link, target: "_blank", rel: "noopener" },
        s.title || "Open link",
        icon("link", LINK_ICON),
      ),
    );
  }

  /**
   * Draws a booking as a row of its day.
   *
   * @param {!Object} form The form.
   * @param {!Object} s The submission.
   * @param {boolean} showTeammates Whether the form asks for teammates.
   * @param {(!Object|function())} page Responses page state or reload callback.
   * @return {!Element} The row.
   */
  function bookingRow(form, s, showTeammates, page) {
    var L = R.labelled;
    var day = (form.slots?.days || []).find(function (d) {
      return d.id === s.data.slot.day;
    });
    var timeLabel = Rules.formatSlotLabel(day || null, s.data.slot.time);
    var teammates = (s.data.members || [])
      .map(function (member) {
        return member.name;
      })
      .filter(Boolean)
      .join(", ");
    return h(
      "tr",
      null,
      L("Time", h("td", { class: "mono" }, timeLabel)),
      L("Team leader", h("td", { class: "nm" }, R.bdi(s.name))),
      L("Code", h("td", { class: "mono" }, s.code)),
      L("Phone", h("td", { class: "mono" }, s.phone)),
      L("Project", projectCell(form, s)),
      showTeammates ? L("Teammates", h("td", null, teammates)) : null,
      L("Status", h("td", null, R.statusSelect(form, s, page?.onStatusChange))),
      h("td", null, R.detailsButton(form, s, page)),
    );
  }

  /**
   * Draws the head of the table of a day.
   *
   * @param {boolean} showTeammates Whether the form asks for teammates.
   * @return {!Element} The head.
   */
  function tableHead(showTeammates) {
    return h(
      "thead",
      null,
      h(
        "tr",
        null,
        h("th", null, "Time"),
        h("th", null, "Team leader"),
        h("th", null, "Code"),
        h("th", null, "Phone"),
        h("th", null, "Project"),
        showTeammates ? h("th", null, "Teammates") : null,
        h("th", null, "Status"),
        h("th", null),
      ),
    );
  }

  /**
   * Draws the bookings, grouped by day.
   *
   * @param {!Object} form The form.
   * @param {!Array<!Object>} rows The submissions.
   * @param {(!Object|function())} page Responses page state or reload callback.
   * @return {!Element} The list.
   */
  R.bookings = function (form, rows, page) {
    var members = Rules.fieldByRole(form, "members");
    var showTeammates = !!members && members.enabled !== false;
    return h(
      "div",
      null,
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
            { class: "scroll-x" },
            h(
              "table",
              { class: "mini" },
              tableHead(showTeammates),
              h(
                "tbody",
                null,
                g.rows.map(function (s) {
                  return bookingRow(form, s, showTeammates, page);
                }),
              ),
            ),
          ),
        );
      }),
    );
  };
})(window.App);
