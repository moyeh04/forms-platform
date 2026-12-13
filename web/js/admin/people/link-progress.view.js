/**
 * What a private link may do with the progress of teams: Hidden, View, or Mark.
 * Renders a segmented radio control synchronized with a hidden `progress` input.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var h = App.ui.h;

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
    var known = PROGRESS.find(function (x) {
      return x[0] === access;
    });
    return (known || PROGRESS[1])[1];
  };

  /**
   * Wires click and arrow-key roving focus across progress radio buttons.
   *
   * @param {!Array<!Element>} btns The radio button elements.
   * @param {function(string)} pick Applies the chosen ProgressAccess value.
   */
  function wireRadios(btns, pick) {
    btns.forEach(function (btn, idx) {
      btn.addEventListener("click", () => pick(btn.dataset.value));
      btn.addEventListener("keydown", function (e) {
        if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
        e.preventDefault();
        var step = e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 1;
        var next = btns[(idx + step + btns.length) % btns.length];
        pick(next.dataset.value);
        next.focus();
      });
    });
  }

  /**
   * Draws one segmented radio button for a progress access choice.
   *
   * @param {string} current Currently selected ProgressAccess value.
   * @param {!Array<string>} pair `[value, label]` from PROGRESS.
   * @return {!Element} The radio button.
   */
  function radioBtn(current, pair) {
    var active = current === pair[0];
    return h(
      "button",
      {
        type: "button",
        class: "seg-btn",
        role: "radio",
        name: "progress-" + pair[0],
        tabindex: active ? 0 : -1,
        "aria-checked": active ? "true" : "false",
        dataset: { value: pair[0] },
      },
      pair[1],
    );
  }

  /**
   * Draws the segmented selector of what a link may do with team progress.
   *
   * @param {!Object} st The state of the dialog; `progress` changes.
   * @return {!Element} The field.
   */
  A.progressField = function (st) {
    var hiddenIn = h("input", { type: "hidden", name: "progress", value: st.progress });
    var btns = PROGRESS.map(radioBtn.bind(null, st.progress));

    /**
     * Selects a progress access level and syncs ARIA state and hidden input.
     * @param {string} next Target ProgressAccess value.
     */
    function pick(next) {
      var valid = PROGRESS.some((p) => p[0] === next) ? next : ProgressAccess.SEE;
      st.progress = valid;
      hiddenIn.value = valid;
      btns.forEach(function (b) {
        var on = b.dataset.value === valid;
        b.setAttribute("aria-checked", on ? "true" : "false");
        b.setAttribute("tabindex", String(on ? 0 : -1));
      });
    }

    hiddenIn.addEventListener("change", () => pick(hiddenIn.value));
    wireRadios(btns, pick);
    var group = h(
      "div",
      { class: "seg-control", role: "radiogroup", "aria-label": "Progress access" },
      btns,
    );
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
