/**
 * Pre-save grading impact warning banner shared by Admin Setup and Viewer
 * Configure Marks. Compares draft criteria against the saved rubric and usage.
 */
(function (App) {
  "use strict";

  var ui = App.ui;
  var h = ui.h;

  /**
   * Formats a singular or plural noun with its count.
   * @param {number} n The count.
   * @param {string} one Singular form.
   * @param {string} many Plural form.
   * @return {string} Counted phrase.
   */
  function plural(n, one, many) {
    return n + " " + (n === 1 ? one : many);
  }

  /**
   * Formats a scope enum value for human-readable impact warnings.
   * @param {string} scope MarkScope value.
   * @return {string} Capitalized scope name.
   */
  function scopeLabel(scope) {
    return scope === MarkScope.TEAM ? "Team" : "Individual";
  }

  /**
   * Returns the warning sentence for one saved graded criterion, or '' if safe.
   * @param {!Object} old Saved criterion.
   * @param {?Object} cur Matching draft criterion, or null if removed.
   * @param {!Object} u Usage stats `{bookings, maxRecorded}`.
   * @return {string} Warning sentence, or ''.
   */
  function criterionWarning(old, cur, u) {
    var teams = plural(u.bookings, "booked team", "booked teams");
    if (!cur) {
      return (
        'Removing "' +
        old.name +
        '" hides marks on ' +
        teams +
        '; saved numbers stay in the sheet. Keep "' +
        old.name +
        '" or save to hide it.'
      );
    }
    if (cur.scope !== old.scope) {
      return (
        'Changing "' +
        old.name +
        '" from ' +
        scopeLabel(old.scope) +
        " to " +
        scopeLabel(cur.scope) +
        " hides its current marks on " +
        teams +
        ". Keep the current scope, or add a new criterion instead."
      );
    }
    var newMax = Rules.markNumber(cur.max);
    if (newMax !== null && Number.isFinite(newMax) && newMax > 0 && newMax < u.maxRecorded) {
      var label = String(cur.name || "").trim() || old.name;
      return (
        '"' +
        label +
        '" has marks up to ' +
        u.maxRecorded +
        " on " +
        teams +
        ". Lowering the maximum to " +
        newMax +
        " leaves those marks above the cap. Raise the maximum to at least " +
        u.maxRecorded +
        ", or edit those bookings after saving."
      );
    }
    return "";
  }

  /**
   * Collects all active pre-save impact warning strings for the criteria builder.
   * @param {!Object} g Builder state (`marks`, `saved`, `usage`).
   * @return {!Array<string>} Warning sentences.
   */
  function collectWarnings(g) {
    var usage = g.usage || { gradedBookings: 0, byCriterion: {} };
    if (!g.marks.enabled) {
      if (!usage.gradedBookings) return [];
      return [
        plural(usage.gradedBookings, "booked team already has", "booked teams already have") +
          " marks. Switching marks off hides them from the table and print sheets; saved marks" +
          " stay in the sheet. Leave marks on to keep them visible.",
      ];
    }
    var byId = Object.create(null);
    g.marks.criteria.forEach((c) => {
      if (c.id) byId[c.id] = c;
    });
    var out = [];
    var byCrit = usage.byCriterion;
    g.saved.criteria.forEach((old) => {
      var u =
        byCrit && Object.prototype.hasOwnProperty.call(byCrit, old.id) ? byCrit[old.id] : null;
      if (!u || !u.bookings) return;
      var msg = criterionWarning(old, byId[old.id] || null, u);
      if (msg) out.push(msg);
    });
    return out;
  }

  /**
   * Renders pre-save grading impact warnings inside `g.impact`.
   * @param {!Object} g Builder state (`marks`, `saved`, `usage`, `impact`).
   */
  function paint(g) {
    var warnings = collectWarnings(g);
    ui.clear(g.impact);
    g.impact.hidden = !warnings.length;
    if (warnings.length === 1) g.impact.textContent = warnings[0];
    else if (warnings.length > 1) {
      g.impact.appendChild(
        h(
          "ul",
          { class: "plain-list" },
          warnings.map((w) => h("li", null, w)),
        ),
      );
    }
  }

  App.marksImpact = { paint };
})(window.App);
