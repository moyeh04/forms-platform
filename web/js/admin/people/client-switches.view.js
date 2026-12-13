/**
 * Client link permission switchboard and compact hidden-column selector used
 * inside the private link dialog.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var h = App.ui.h;

  /** Columns a private link can hide from its instructor table. */
  var COLUMNS = [
    ["time", "Time"],
    ["name", "Name"],
    ["code", "Code"],
    ["phone", "Phone"],
    ["email", "Email"],
    ["title", "Project or task"],
    ["level", "Level"],
    ["section", "Section"],
    ["group", "Group"],
    ["members", "Teammates"],
    ["link", "Link"],
    ["review", "Review"],
    ["mark", "Mark"],
  ];

  /**
   * Adds a value to a list, or takes it out.
   *
   * @param {!Array<string>} list The list.
   * @param {string} value The value.
   * @param {boolean} on True to add it.
   * @return {!Array<string>} The new list.
   */
  function toggled(list, value, on) {
    var out = list.filter(function (x) {
      return x !== value;
    });
    if (on) out.push(value);
    return out;
  }

  /** Switchboard items in the Access & grading fieldset. */
  var SWITCHES = [
    {
      key: "canReview",
      label: "Review registrations & enter marks",
      help: "Approve review steps and enter booking marks.",
    },
    {
      key: "canConfigureMarks",
      label: "Configure mark criteria & max marks",
      help: "Edit booking rubric criteria and max scores on reservation forms.",
    },
    {
      key: "canAcceptSmallTeams",
      label: "Accept small teams below limit",
      help: "Approve individual small teams when small-team alerts are shown.",
    },
    {
      key: "showSizeAlerts",
      label: "Show small-team size alerts",
      help: "Only on forms where alerts are switched on in Setup.",
    },
  ];

  /**
   * Draws the Access & grading switchboard of a private link.
   *
   * @param {!Object} st The dialog state; permission booleans change in place.
   * @return {!Element} The switchboard fieldset.
   */
  A.clientSwitchboard = function (st) {
    return h(
      "fieldset",
      { class: "switchboard" },
      h("legend", null, "Access & grading"),
      SWITCHES.map(function (item) {
        return A.toggle(
          item.label,
          st[item.key],
          function (v) {
            st[item.key] = v;
          },
          { name: item.key, help: item.help },
        );
      }),
    );
  };

  /**
   * Draws the compact grid of columns a private link can hide.
   *
   * @param {!Object} st The dialog state; `hidden` changes in place.
   * @return {!Element} The field row.
   */
  A.clientColumnsField = function (st) {
    return h(
      "div",
      { class: "field-row" },
      h("span", { class: "label" }, "Hide these columns"),
      h(
        "div",
        { class: "col-grid" },
        COLUMNS.map(function (c) {
          var label = A.check(c[1], st.hidden.indexOf(c[0]) !== -1, function (v) {
            st.hidden = toggled(st.hidden, c[0], v);
          });
          label.classList.add("col-pill");
          return label;
        }),
      ),
    );
  };

  /**
   * Draws the consolidated Permissions cell for a client row: capability badges
   * plus a quiet hidden-columns summary when columns are hidden.
   *
   * @param {!Object} c The client record.
   * @return {!Element} Permissions cell content.
   */
  A.clientPermissionsCell = function (c) {
    var tags = [];
    if (c.canReview) tags.push(A.badge("Reviews & marks", "badge--sea"));
    if (c.canConfigureMarks) tags.push(A.badge("Configures marks", "badge--gold"));
    if (c.canAcceptSmallTeams) tags.push(A.badge("Accepts small teams", "badge--sea"));
    if (!tags.length) tags.push(A.badge("Read-only", "badge--muted"));
    if (c.showSizeAlerts) tags.push(A.badge("Small-team alerts", "badge--muted"));
    if (c.progress === ProgressAccess.MARK) tags.push(A.badge("Progress: Mark", "badge--sea"));
    else if (c.progress === ProgressAccess.HIDDEN) {
      tags.push(A.badge("Progress: Hidden", "badge--muted"));
    }
    var hidden = c.hiddenColumns?.length
      ? h("span", { class: "muted-note" }, "Hides: " + c.hiddenColumns.join(", "))
      : null;
    return h("div", { class: "cap-cell" }, h("div", { class: "cap-tags" }, tags), hidden);
  };
})(window.App);
