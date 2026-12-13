/**
 * Reservations: each day is its own block with its bookings in the order
 * of the timetable, each with its marks, and the switch that shows or hides
 * the Mark column.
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
   * Draws the project title, a link to the team's Drive files when it has
   * one. The server gives the link of the team's registration.
   *
   * @param {!Object} s The submission.
   * @return {!Element} The cell.
   */
  function projectCell(s) {
    if (!s.link) return h("td", null, s.title);
    return h(
      "td",
      null,
      h(
        "a",
        { href: s.link, target: "_blank", rel: "noopener" },
        s.title || "Open link",
        icon("link", LINK_ICON),
      ),
    );
  }

  /**
   * Draws the Mark cell of a booking, which opens its marks.
   *
   * @param {!Object} form The form.
   * @param {!Object} s The submission, with `marks` as the server gives
   *     them for the team behind it; they change on save.
   * @return {!Element} The cell.
   */
  function markCell(form, s) {
    return App.marks.cell({
      title: "Marks · " + (s.title || s.ref),
      view: s.marks,
      canEdit: true,
      save: function (change) {
        return A.call(
          "admin.marks.save",
          Object.assign({ slug: form.slug, submissionId: s.id }, change),
        ).then(function (out) {
          s.marks = out.marks;
          return out.marks;
        });
      },
    });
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
    var slot = s.data?.slot || {};
    var day = (form.slots?.days || []).find(function (d) {
      return d.id === slot.day;
    });
    var timeLabel = slot.time ? Rules.formatSlotLabel(day || null, slot.time) : "";
    var mateList = s.data.members?.length
      ? s.data.members
      : (s.teamMembers || []).filter(function (m) {
          return !m.leader;
        });
    var teammates = mateList
      .map(function (member) {
        return member.name;
      })
      .filter(Boolean)
      .join(", ");
    return h(
      "tr",
      null,
      L("Time", h("td", { class: "mono" }, timeLabel)),
      L("Team leader", h("td", { class: "nm" }, ui.bdi(s.name))),
      L("Code", h("td", { class: "mono" }, s.code)),
      L("Phone", h("td", { class: "mono" }, s.phone)),
      L("Project", projectCell(s)),
      showTeammates ? L("Teammates", h("td", null, teammates)) : null,
      L("Mark", markCell(form, s)),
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
        h("th", { scope: "col" }, "Time"),
        h("th", { scope: "col" }, "Team leader"),
        h("th", { scope: "col" }, "Code"),
        h("th", { scope: "col" }, "Phone"),
        h("th", { scope: "col" }, "Project"),
        showTeammates ? h("th", { scope: "col" }, "Teammates") : null,
        h("th", { scope: "col", class: "col-mark" }, "Mark"),
        h("th", { scope: "col" }, "Status"),
        h("th", { scope: "col" }),
      ),
    );
  }

  /**
   * Draws the bookings, grouped by day, under the switch of the Mark
   * column.
   *
   * @param {!Object} form The form.
   * @param {!Array<!Object>} rows The submissions.
   * @param {(!Object|function())} page Responses page state or reload callback.
   * @return {!Element} The list.
   */
  R.bookings = function (form, rows, page) {
    var members = Rules.fieldByRole(form, "members");
    var showTeammates = !!members && members.enabled !== false;
    var list = h(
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
    return h("div", null, h("div", { class: "marks-bar" }, App.marks.toggle(list)), list);
  };
})(window.App);
