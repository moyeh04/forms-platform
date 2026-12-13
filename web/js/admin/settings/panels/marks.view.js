/**
 * The Marks panel of Setup on a booking form: master enable switch wrapping
 * the shared `App.marksCriteria` builder.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var h = App.ui.h;

  /**
   * Draws the Setup Marks panel. Normalizes `s.f.marks` into `{enabled, criteria}`.
   * @param {!Object} s The settings page state.
   * @return {!Element} The panel, with `summary()` and `problem()`.
   */
  A.marksPanel = function (s) {
    var cfg = Rules.marksConfig(s.f);
    s.f.marks = { enabled: cfg.enabled, criteria: cfg.criteria.map((c) => Object.assign({}, c)) };
    var saved = { enabled: cfg.enabled, criteria: cfg.criteria.map((c) => Object.assign({}, c)) };
    var builder = App.marksCriteria.create({
      marks: s.f.marks,
      saved: saved,
      usage: s.res.marksUsage,
    });
    var toggle = h("input", {
      type: "checkbox",
      role: "switch",
      class: "switch-input",
      name: "marks-enabled",
      checked: s.f.marks.enabled,
    });
    toggle.addEventListener("change", function () {
      s.f.marks.enabled = toggle.checked;
      if (s.f.marks.enabled && !s.f.marks.criteria.length) {
        s.f.marks.criteria = Rules.marksConfig({ type: FormType.RESERVATION }).criteria;
        builder.populateRows();
      }
      builder.paintMeta();
    });

    var panel = A.panel(
      "Marks",
      "Grade each booking by team and individual criteria. A member's total adds every" +
        " team mark to their own individual marks. Instructor links that may review can" +
        " enter marks too.",
      h(
        "label",
        { class: "switch-row" },
        h("span", { class: "switch-label" }, "Enable marks for this booking form"),
        toggle,
      ),
      builder.body,
      builder.impact,
    );
    panel.summary = builder.summary;
    panel.problem = builder.problem;
    return panel;
  };
})(window.App);
