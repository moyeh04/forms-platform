/**
 * What a private link may do with the progress of teams: Hidden, View, or Mark.
 * Renders a segmented radio control synchronized with a hidden `progress` input.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var ui = App.ui;
  var h = ui.h;

  /** Each choice, with the word the dialog and the table show. */
  var PROGRESS = [
    [ProgressAccess.HIDDEN, "Hidden"],
    [ProgressAccess.SEE, "View"],
    [ProgressAccess.MARK, "Mark"],
  ];

  /**
   * Says what a link may do with the progress of teams.
   *
   * @param {string} access The link's progress access.
   * @return {string} Hidden, View, or Mark.
   */
  A.progressWord = function (access) {
    var known = PROGRESS.find((x) => x[0] === access);
    return (known || PROGRESS[1])[1];
  };

  /**
   * Draws the segmented selector of what a link may do with team progress.
   *
   * @param {!Object} st The state of the dialog; `progress` changes.
   * @return {!Element} The field.
   */
  A.progressField = function (st) {
    var hiddenIn = h("input", { type: "hidden", name: "progress", value: st.progress });
    var group = ui.segmented({
      items: PROGRESS,
      value: st.progress,
      label: "Progress access",
      role: "radiogroup",
      namePrefix: "progress-",
      onPick: function (next) {
        st.progress = next;
        hiddenIn.value = next;
      },
    });
    hiddenIn.addEventListener("change", function () {
      var valid = PROGRESS.some((p) => p[0] === hiddenIn.value)
        ? hiddenIn.value
        : ProgressAccess.SEE;
      st.progress = valid;
      hiddenIn.value = valid;
      group.sync(valid);
    });
    return h(
      "div",
      { class: "field-row" },
      h("span", { class: "label" }, "Progress access"),
      hiddenIn,
      group,
      h(
        "span",
        { class: "help" },
        "Only on team registrations that follow milestones. Mark lets them set states and notes.",
      ),
    );
  };
})(window.App);
