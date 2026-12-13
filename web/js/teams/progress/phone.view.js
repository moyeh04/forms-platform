/**
 * Narrow-viewport (<= 900px) progress board view: one milestone at a time with
 * inline radio states, note triggers, and in-place row patching.
 */
(function (App) {
  "use strict";

  var ui = App.ui;
  var h = ui.h;
  var icon = ui.icon;
  var P = App.progress;

  /** Size of the note icon button glyph, in pixels. */
  var NOTE_ICON = 12;

  /**
   * Picks the first milestone not yet discussed by every team.
   * @param {!Object} b Board state.
   * @return {string} Milestone id.
   */
  function firstOpen(b) {
    var open = b.milestones.find((m) => P.discussedBy(b.teams, m.id) < b.teams.length);
    return (open || b.milestones[0]).id;
  }

  /**
   * Draws inline radio states for one team on a narrow viewport.
   * @param {!Object} b Board state.
   * @param {!Object} team Team row.
   * @param {!Object} m Active milestone.
   * @param {!Object} mark Current mark.
   * @return {!Element} Radio group element.
   */
  function phoneStates(b, team, m, mark) {
    return ui.segmented({
      items: P.STATES.map((x) => ({ value: x[0], label: x[1], cls: "state-" + x[0] })),
      value: mark.s,
      label: "State",
      role: "radiogroup",
      cls: "progress-states",
      btnCls: "toggle-chip sm",
      namePrefix: "line-" + team.number + "-",
      onPick: (val) => P.saveChange(b, team, m.id, { state: val }),
    });
  }

  /**
   * Draws one team card inside the narrow-viewport milestone list.
   * @param {!Object} b Board state.
   * @param {!Object} team Team row.
   * @param {!Object} m Active milestone.
   * @return {!Element} List item element.
   */
  function phoneLine(b, team, m) {
    var mark = Rules.markOf(team.progress, m.id);
    var states = b.canMark
      ? phoneStates(b, team, m, mark)
      : h("span", { class: "pstate is-" + mark.s }, P.word(mark.s));
    var notesBtn =
      b.canMark || mark.t || mark.p
        ? h(
            "button",
            {
              type: "button",
              class: "icon-btn sm",
              name: "notes-" + team.number,
              "aria-label": "Notes of team " + team.number,
              onclick: () => P.openMark(b, team, m),
            },
            icon("note", NOTE_ICON),
          )
        : null;
    return h(
      "li",
      { class: "progress-line", dataset: { team: String(team.number) } },
      h(
        "div",
        { class: "progress-line-head" },
        h("strong", null, "Team " + team.number),
        team.title ? h("span", { class: "muted-note", dir: "auto" }, team.title) : null,
      ),
      states,
      notesBtn,
      mark.t ? h("p", { class: "progress-note", dir: "auto" }, mark.t) : null,
    );
  }

  /**
   * Draws the narrow-viewport milestone picker and team list.
   * @param {!Object} b Board state.
   * @return {!Element} Phone progress container.
   */
  P.renderPhone = function (b) {
    var m = b.milestones.find((x) => x.id === b.view.picked);
    if (!m) {
      b.view.picked = firstOpen(b);
      return P.renderPhone(b);
    }
    var sel = ui.select(
      m.id,
      b.milestones.map((x) => [x.id, x.label.en]),
      function (v) {
        b.view.picked = v;
        b.paint();
      },
      { name: "progress-milestone", "aria-label": "Milestone" },
    );
    return h(
      "div",
      { class: "progress-phone" },
      sel,
      h(
        "ol",
        { class: "progress-lines" },
        b.teams.map((t) => phoneLine(b, t, m)),
      ),
    );
  };

  /**
   * Patches a single team line in the phone view when its milestone is shown.
   * @param {!Object} b Board state.
   * @param {!Element} node Board container.
   * @param {!Object} team Updated team.
   * @param {string} milestoneId Updated milestone id.
   * @return {boolean} True when patched or not currently visible.
   */
  P.patchPhone = function (b, node, team, milestoneId) {
    if (milestoneId !== b.view.picked) return true;
    var m = b.milestones.find((x) => x.id === milestoneId);
    if (!m) return false;
    var li = P.byData(node, "li[data-team]", "team", String(team.number));
    if (!li) return false;
    var activeName = li.contains(document.activeElement) ? document.activeElement.name : "";
    var next = phoneLine(b, team, m);
    li.replaceWith(next);
    if (activeName) next.querySelector('[name="' + activeName + '"]')?.focus?.();
    return true;
  };
})(window.App);
