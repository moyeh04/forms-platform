/**
 * Shared team card list and member tables rendered identically on the Admin
 * dashboard and Instructor viewer, with injectable slots for small-team
 * acceptance controls and admin header actions.
 */
(function (App) {
  "use strict";

  var ui = App.ui;
  var h = ui.h;
  var icon = ui.icon;

  /** Size of the link icon beside a project or task title, in pixels. */
  var LINK_ICON = 15;

  /** Size of the star icon inside the Leader tag, in pixels. */
  var LEADER_ICON = 13;

  /** Default visible columns when a caller does not restrict columns. */
  var ALL_COLUMNS = { name: true, section: true, code: true, phone: true };

  /**
   * Draws a team's Project or Task title block with optional safe Drive link.
   *
   * @param {string} formType FormType value (`task_submission` vs team).
   * @param {*} title Project/task title.
   * @param {*} link Raw project/task URL.
   * @param {string=} fallbackLabel Text shown when linked with no title.
   * @return {!Element} Title block element.
   */
  function titleBlock(formType, title, link, fallbackLabel) {
    if (title === undefined && link === undefined) return h("div", { class: "block-title" });
    var kicker = formType === FormType.TASK_SUBMISSION ? "Task" : "Project";
    var anchor = ui.extLink(link, title || fallbackLabel || "Open", {
      iconName: "link",
      iconSize: LINK_ICON,
    });
    return h(
      "div",
      { class: "block-side block-title" },
      h("span", { class: "kicker" }, kicker),
      anchor || h("span", null, title || "-"),
    );
  }

  /**
   * Draws one member table row (`#`, name + Leader tag, section, code, phone).
   *
   * @param {!Object} show Column visibility flags `{name, section, code, phone}`.
   * @param {!Object} m Member object.
   * @param {number} k Zero-based row index.
   * @return {!Element} Table row element.
   */
  function memberRow(show, m, k) {
    return h(
      "tr",
      { class: m.leader ? "leader" : null },
      h("td", { class: "num" }, String(k + 1)),
      show.name
        ? h(
            "td",
            { class: "nm" },
            ui.bdi(m.name),
            m.leader ? h("span", { class: "lead-tag" }, icon("star", LEADER_ICON), "Leader") : null,
          )
        : null,
      show.section ? h("td", { dataset: { label: "Section" } }, m.section || "-") : null,
      show.code ? h("td", { class: "mono", dataset: { label: "Code" } }, m.code) : null,
      show.phone
        ? h("td", { class: "mono tel", dataset: { label: "Phone" } }, App.cells.phone(m.phone, "-"))
        : null,
    );
  }

  /**
   * Draws the `.scroll-x > table.mini` member table for one team.
   *
   * @param {!Object} show Column visibility flags.
   * @param {!Array<!Object>} members Team member list.
   * @return {!Element} Scroll wrapper element.
   */
  function memberTable(show, members) {
    return h(
      "div",
      { class: "scroll-x" },
      h(
        "table",
        { class: "mini" },
        h(
          "thead",
          null,
          h(
            "tr",
            null,
            h("th", { scope: "col" }, "#"),
            show.name ? h("th", { scope: "col" }, "Team member") : null,
            show.section ? h("th", { scope: "col" }, "Section") : null,
            show.code ? h("th", { scope: "col" }, "Code") : null,
            show.phone ? h("th", { scope: "col" }, "Phone") : null,
          ),
        ),
        h("tbody", null, members.map(memberRow.bind(null, show))),
      ),
    );
  }

  /**
   * Draws one team card `<article class="block team-card">`.
   *
   * @param {!Object} opts Render options.
   * @param {!Object} show Column visibility flags.
   * @param {!Object} team Normalized team descriptor.
   * @param {number} i Index for alternating tint bands.
   * @return {!Element} Article element.
   */
  function teamCard(opts, show, team, i) {
    var members = team.members || [];
    var sizeText = members.length === 1 ? "Solo" : members.length + " members";
    return h(
      "article",
      { class: "block team-card " + (i % 2 ? "tint-b" : "tint-a"), dataset: { ref: team.ref } },
      h(
        "header",
        { class: "block-head" },
        h("span", { class: "team-no" }, "Team " + team.number),
        titleBlock(opts.formType, team.title, team.link, opts.linkFallback),
        h(
          "span",
          { class: "block-meta" },
          opts.showRef ? h("span", { class: "mono" }, team.ref) : null,
          opts.showRef ? " · " : null,
          sizeText,
          opts.renderAlertAction ? opts.renderAlertAction(team) : null,
          opts.milestones?.length
            ? h(
                "span",
                { class: "progress-count" },
                " · " + App.progress.countText(opts.milestones, team.progress),
              )
            : null,
        ),
        opts.renderHeadActions ? opts.renderHeadActions(team) : null,
      ),
      memberTable(show, members),
    );
  }

  /**
   * Renders a list of team cards, or the supplied empty-state node when empty.
   *
   * @param {!Object} opts `{teams, formType, columns, milestones, showRef,
   *     linkFallback, renderHeadActions, renderAlertAction, empty}`.
   * @return {!Element} Team list container or empty-state block.
   */
  function render(opts) {
    if (!opts.teams.length) return opts.empty || ui.empty("No teams to show.");
    var show = opts.columns || ALL_COLUMNS;
    return h(
      "div",
      { class: "team-list" },
      opts.teams.map((team, i) => teamCard(opts, show, team, i)),
    );
  }

  App.teamCards = { titleBlock, render };
})(window.App);
