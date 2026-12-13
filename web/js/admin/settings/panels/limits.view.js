/**
 * The Limits and checks panel of a form: the most submissions, the Drive
 * link check, per-code and Drive-link uniqueness, one team per student with
 * requests for a student in another team, and the Drive-link sub-controls.
 * Each switch belongs to the one above it and hides with it.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var h = App.ui.h;

  /**
   * Draws a switch of a rule that is true only when set to true.
   *
   * @param {!Object} rules The rules, changed in place.
   * @param {string} name The rule.
   * @param {string} label The label.
   * @param {function(boolean)=} after Called with the new value.
   * @return {!Element} The switch.
   */
  function ruleSwitch(rules, name, label, after) {
    return A.check(
      label,
      rules[name] === true,
      function (v) {
        rules[name] = v;
        if (after) after(v);
      },
      { name: name },
    );
  }

  /**
   * Draws what a transfer request does: the emails, and the phone number
   * of the other leader with its WhatsApp switch.
   *
   * @param {!Object} rules The rules.
   * @return {!Element} The settings.
   */
  function transferOptions(rules) {
    var whatsapp = h(
      "div",
      { class: "sub-setting", hidden: rules.transferPhones !== true },
      ruleSwitch(rules, "transferWhatsapp", "Open the number in WhatsApp"),
    );
    return h(
      "div",
      { class: "sub-setting", hidden: !rules.transfers },
      ruleSwitch(
        rules,
        "transferEmails",
        "Also email both leaders about each request and its answer",
      ),
      ruleSwitch(
        rules,
        "transferPhones",
        "Show each leader the phone number of the other leader",
        function (v) {
          whatsapp.hidden = !v;
        },
      ),
      h(
        "p",
        { class: "help" },
        "So the two leaders can talk. The number shows next to a request" +
          " while it waits, with a button that copies it. A leader sees it" +
          " only after their team has asked or been asked.",
      ),
      whatsapp,
    );
  }

  /**
   * Draws whether a leader may ask for a student who is in another team.
   * It has a meaning only while a student may be in one team.
   *
   * @param {!Object} rules The rules.
   * @return {!Element} The setting.
   */
  function transferRow(rules) {
    var options = transferOptions(rules);
    return h(
      "div",
      { class: "sub-setting", hidden: !rules.uniqueAcrossForm },
      A.check(
        "A leader may ask for a student who is in another team",
        !!rules.transfers,
        function (v) {
          rules.transfers = v;
          options.hidden = !v;
        },
        { name: "transfers" },
      ),
      h(
        "p",
        { class: "help" },
        "The team registers without that student. The leader of the other" +
          " team sees the request when opening the form with the edit key," +
          " and the student moves on approval. You can approve under" +
          " Responses as well.",
      ),
      options,
    );
  }

  /**
   * Draws the team-wide uniqueness switch and its transfer options, nested
   * under per-code uniqueness so turning code uniqueness off hides both.
   *
   * @param {!Object} s The settings page.
   * @return {?Element} The sub-setting container, or null for non-team forms.
   */
  function teamRuleBox(s) {
    if (!s.isTeam) return null;
    var rules = s.f.rules;
    var transfers = transferRow(rules);
    return h(
      "div",
      { class: "sub-setting", hidden: !rules.uniqueBy },
      A.check(
        "A student may appear in only one team of this form",
        rules.uniqueAcrossForm,
        function (v) {
          rules.uniqueAcrossForm = v;
          transfers.hidden = !v;
        },
        { name: "uniqueAcrossForm" },
      ),
      transfers,
    );
  }

  /**
   * Tells whether a reservation locks per-code uniqueness because students
   * book with their team's registration key.
   *
   * @param {!Object} s The settings page.
   * @return {boolean} True for a key-booking reservation.
   */
  function keyBookingLocked(s) {
    return !!(s.isReservation && s.f.keyBooking?.enabled);
  }

  /**
   * Draws whether a student or leader code may submit only once, hiding
   * itself while key booking is enabled on a reservation.
   *
   * @param {!Object} s The settings page.
   * @param {?Element} teamBox The nested team-uniqueness container, or null.
   * @return {?{node: !Element, refresh: function()}} The control and refresh
   *     hook, or null when the form has no code question.
   */
  function uniqueCodeRow(s, teamBox) {
    var codeField = Rules.fieldByRole(s.f, "code");
    if (!codeField) return null;
    var rules = s.f.rules;
    var isLeader = codeField.id === "leader_code";
    var label = isLeader ? "One submission per leader code" : "One submission per student code";
    var help = s.isTeam
      ? "Turn this off to let the same leader submit more than once, for" +
        " example on a form that collects several tasks."
      : "Turn this off to let the same " +
        (isLeader ? "leader code" : "student code") +
        " submit more than once.";
    var check = A.check(
      label,
      !!rules.uniqueBy,
      function (v) {
        rules.uniqueBy = v ? codeField.id : "";
        if (teamBox) teamBox.hidden = !v;
      },
      { name: "uniqueBy" },
    );
    var box = h(
      "div",
      { class: "unique-code-rule", hidden: keyBookingLocked(s) },
      check,
      h("p", { class: "help" }, help),
    );
    /** Syncs control visibility without mutating model state. */
    function refresh() {
      box.hidden = keyBookingLocked(s);
      if (teamBox) teamBox.hidden = !rules.uniqueBy;
    }

    return {
      node: box,
      refresh: refresh,
    };
  }

  /**
   * Draws the most submissions beside the Google Drive link check.
   *
   * @param {!Object} s The settings page.
   * @param {?Element} driveCheck The Drive check field, or null.
   * @return {!Element} The row.
   */
  function countsRow(s, driveCheck) {
    var rules = s.f.rules;
    return h(
      "div",
      { class: "row" },
      A.field(
        "Maximum submissions",
        A.number(
          rules.maxSubmissions == null ? "" : rules.maxSubmissions,
          function (v) {
            rules.maxSubmissions = v === "" ? null : parseInt(v, 10);
          },
          { name: "maxSubmissions", min: "1" },
        ),
        "Leave empty for no limit.",
      ),
      driveCheck,
    );
  }

  /**
   * Gives the folded line of the panel.
   *
   * @param {!Object} s The settings page.
   * @return {string} The limit and active uniqueness rules.
   */
  function summary(s) {
    var rules = s.f.rules;
    var hasCode = !!Rules.fieldByRole(s.f, "code");
    return [
      rules.maxSubmissions ? "At most " + rules.maxSubmissions : "No limit",
      !keyBookingLocked(s) && hasCode && !rules.uniqueBy ? "multiple submissions allowed" : "",
      A.hasDriveLink(s.f) && rules.uniqueLink === true ? "unique Drive links" : "",
      s.isTeam && rules.uniqueBy && rules.uniqueAcrossForm
        ? "one team per student" + (rules.transfers ? ", leaders may ask for a student" : "")
        : "",
    ]
      .filter(Boolean)
      .join(" · ");
  }

  /**
   * Draws the Limits and checks panel. f.rules.folderName is filled in.
   *
   * @param {!Object} s The settings page: `f`, `isTeam`, `isReservation`,
   *     `hasDrive`.
   * @return {!Element} The panel.
   */
  A.limitsPanel = function (s) {
    var rules = s.f.rules;
    rules.folderName = rules.folderName || { enabled: false, subject: "" };
    var drive = A.driveLimitControls(s);
    var teamBox = teamRuleBox(s);
    var codeRule = uniqueCodeRow(s, teamBox);
    var panel = A.panel(
      "Limits and checks",
      null,
      countsRow(s, drive.check),
      drive.slides,
      drive.uniqueLink,
      codeRule ? codeRule.node : null,
      teamBox,
      drive.folder,
    );
    /** Updates sub-control visibility after any settings change. */
    function refresh() {
      if (codeRule) codeRule.refresh();
      drive.refresh();
    }

    panel.refresh = refresh;
    panel.summary = summary.bind(null, s);
    return panel;
  };
})(window.App);
