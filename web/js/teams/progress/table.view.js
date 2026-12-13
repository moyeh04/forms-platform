/**
 * Desktop table view and in-place cell patcher for the team progress board.
 */
(function (App) {
  "use strict";

  var ui = App.ui;
  var h = ui.h;
  var icon = ui.icon;
  var P = App.progress;

  /** Size of the note icon inside a progress cell, in pixels. */
  var NOTE_ICON = 12;

  /**
   * Describes a progress cell for screen readers and tooltips.
   * @param {!Object} team Team row.
   * @param {!Object} m Milestone object.
   * @param {!Object} mark Current mark.
   * @return {string} Accessible cell description.
   */
  function cellLabel(team, m, mark) {
    var notes = [mark.t, mark.p].filter(Boolean).join(" / ");
    return (
      "Team " +
      team.number +
      ", " +
      m.label.en +
      ": " +
      P.word(mark.s) +
      (notes ? ". Note: " + notes : "")
    );
  }

  /**
   * Draws one milestone cell: interactive button when editable or carrying notes.
   * @param {!Object} b Board state.
   * @param {!Object} team Team row.
   * @param {!Object} m Milestone object.
   * @return {!Element} Table cell.
   */
  function cell(b, team, m) {
    var mark = Rules.markOf(team.progress, m.id);
    var label = cellLabel(team, m, mark);
    var inner = [
      h("span", { class: "pdot", "aria-hidden": "true" }),
      mark.t || mark.p ? icon("note", NOTE_ICON) : null,
    ];
    var open = b.canMark || mark.t || mark.p;
    var node = open
      ? h(
          "button",
          {
            type: "button",
            class: "pcell is-" + mark.s,
            name: "cell-" + team.number + "-" + m.id,
            "aria-label": label,
            title: label,
            onclick: () => P.openMark(b, team, m),
          },
          inner,
        )
      : h("span", { class: "pcell is-" + mark.s, title: label }, inner);
    return h("td", { dataset: { milestone: m.id } }, node);
  }

  /**
   * Draws the desktop progress table inside a horizontal scroll wrapper.
   * @param {!Object} b Board state (`milestones`, `teams`).
   * @return {!Element} Scroll wrapper containing the table.
   */
  P.renderTable = function (b) {
    var ms = b.milestones;
    var head = h(
      "tr",
      null,
      h("th", { scope: "col" }, "Team"),
      ms.map((m) =>
        h(
          "th",
          { scope: "col" },
          h("span", { dir: "auto" }, m.label.en),
          h(
            "span",
            { class: "muted-note", dataset: { milestoneCount: m.id } },
            P.discussedBy(b.teams, m.id) + " of " + b.teams.length + " discussed",
          ),
        ),
      ),
      h("th", { scope: "col" }, "Discussed"),
    );
    var rows = b.teams.map((t) => {
      var c = Rules.progressCount(P.formOf(ms), t.progress);
      return h(
        "tr",
        { dataset: { team: String(t.number) } },
        h(
          "th",
          { scope: "row" },
          "Team " + t.number,
          t.title ? h("span", { class: "muted-note", dir: "auto" }, t.title) : null,
        ),
        ms.map(cell.bind(null, b, t)),
        h("td", { class: "pcount" }, c.discussed + " of " + c.total),
      );
    });
    return h(
      "div",
      { class: "progress-scroll" },
      h("table", { class: "progress-table" }, h("thead", null, head), h("tbody", null, rows)),
    );
  };

  /**
   * Patches a single team cell, row total, and milestone header count in place.
   * @param {!Object} b Board state.
   * @param {!Element} node Board container.
   * @param {!Object} team Updated team.
   * @param {string} milestoneId Updated milestone id.
   * @return {boolean} True when patched in place.
   */
  P.patchDesktop = function (b, node, team, milestoneId) {
    var m = b.milestones.find((x) => x.id === milestoneId);
    if (!m) return false;
    var row = P.byData(node, "tr[data-team]", "team", String(team.number));
    var td = row ? P.byData(row, "td[data-milestone]", "milestone", milestoneId) : null;
    if (!td) return false;
    td.replaceWith(cell(b, team, m));
    var countEl = row.querySelector(".pcount");
    if (countEl) {
      var c = Rules.progressCount(P.formOf(b.milestones), team.progress);
      countEl.textContent = c.discussed + " of " + c.total;
    }
    var head = P.byData(node, "[data-milestone-count]", "milestoneCount", milestoneId);
    if (head) {
      head.textContent =
        P.discussedBy(b.teams, milestoneId) + " of " + b.teams.length + " discussed";
    }
    return true;
  };
})(window.App);
