/**
 * The Marks panel of Setup on a booking form: the maximum of the team mark
 * and of each member's individual mark. A member's total is out of both.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var h = App.ui.h;

  /**
   * Draws one maximum.
   *
   * @param {!Object} marks The maximums, changed in place.
   * @param {string} key `team` or `individual`.
   * @param {string} label What it is.
   * @param {function()} changed Called after each change.
   * @return {!Element} The field.
   */
  function maxField(marks, key, label, changed) {
    return h(
      "label",
      { class: "field-row" },
      h("span", { class: "label" }, label),
      A.number(
        marks[key],
        function (v) {
          marks[key] = v;
          changed();
        },
        { name: "marks-" + key, min: "0", step: "any", inputmode: "decimal" },
      ),
    );
  }

  /**
   * Draws the Marks panel. `s.f.marks` is filled in.
   *
   * @param {!Object} s The settings page.
   * @return {!Element} The panel, with `summary()` and `problem()`.
   */
  A.marksPanel = function (s) {
    var f = s.f;
    f.marks = Object.assign({}, Rules.marksScale(f), f.marks || {});
    var why = h("p", { class: "error", role: "alert", hidden: true });

    /**
     * Gives the reason the maximums cannot be saved.
     *
     * @return {string} The reason, or ''.
     */
    function problem() {
      return Rules.marksScaleProblem(f.marks) ? "Each maximum mark must be a number above 0." : "";
    }

    /** Shows or clears the reason after a change. */
    function changed() {
      why.textContent = problem();
      why.hidden = !why.textContent;
    }

    var panel = A.panel(
      "Marks",
      "Each booking gets one team mark and one individual mark for each" +
        " member. A member's total is the team mark plus their own mark." +
        " Instructor links that may review can enter marks too.",
      maxField(f.marks, "team", "Team mark, out of", changed),
      maxField(f.marks, "individual", "Individual mark, out of", changed),
      why,
    );
    /**
     * Gives the folded line of the panel.
     *
     * @return {string} The maximums.
     */
    panel.summary = function () {
      return "Team " + f.marks.team + " + individual " + f.marks.individual;
    };
    panel.problem = problem;
    return panel;
  };
})(window.App);
