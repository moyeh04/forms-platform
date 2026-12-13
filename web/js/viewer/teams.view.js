/**
 * The teams of a team or task form on the instructor page: small-team alerts,
 * per-team member tables (with optional small-team approval), or the progress
 * board when the link sees progress.
 */
(function (App) {
  "use strict";

  var V = App.viewer;
  var ui = App.ui;
  var h = ui.h;
  var icon = ui.icon;

  /** The size of the link icon beside a title. */
  var LINK_ICON = 15;
  /** The size of the star beside the leader. */
  var LEADER_ICON = 13;

  /**
   * Reads which member columns the link shows.
   * @param {!Object} d The data of the form.
   * @return {{name: boolean, section: boolean, code: boolean, phone: boolean}} Shown flags.
   */
  function shownColumns(d) {
    var ids = d.columns.map((c) => c.id);
    return {
      name: ids.indexOf("name") !== -1,
      section: ids.indexOf("section") !== -1,
      code: ids.indexOf("code") !== -1,
      phone: ids.indexOf("phone") !== -1,
    };
  }

  /**
   * Draws the head row of a team table.
   * @param {!Object} show The columns shown.
   * @return {!Element} The row.
   */
  function headRow(show) {
    return h(
      "tr",
      null,
      h("th", { scope: "col" }, "#"),
      show.name ? h("th", { scope: "col" }, "Team member") : null,
      show.section ? h("th", { scope: "col" }, "Section") : null,
      show.code ? h("th", { scope: "col" }, "Code") : null,
      show.phone ? h("th", { scope: "col" }, "Phone") : null,
    );
  }

  /**
   * Draws the name of a member, with a tag when the member leads.
   * @param {!Object} m The member.
   * @return {!Element} The cell.
   */
  function nameCell(m) {
    return h(
      "td",
      { class: "nm" },
      ui.bdi(m.name),
      m.leader ? h("span", { class: "lead-tag" }, icon("star", LEADER_ICON), "Leader") : null,
    );
  }

  /**
   * Draws a member as a row of the team table.
   * @param {!Object} show The columns shown.
   * @param {!Object} m The member.
   * @param {number} k Where the member is in the team, from 0.
   * @return {!Element} The row.
   */
  function memberRow(show, m, k) {
    return h(
      "tr",
      { class: m.leader ? "leader" : null },
      h("td", { class: "num" }, String(k + 1)),
      show.name ? nameCell(m) : null,
      show.section ? h("td", { dataset: { label: "Section" } }, m.section || "-") : null,
      show.code ? h("td", { class: "mono", dataset: { label: "Code" } }, m.code) : null,
      show.phone
        ? h(
            "td",
            { class: "mono tel", dataset: { label: "Phone" } },
            m.phone ? h("a", { href: "tel:" + m.phone }, m.phone) : "-",
          )
        : null,
    );
  }

  /**
   * Draws the project or task of a team, when the link shows it.
   * @param {!Object} d The data of the form.
   * @param {!Object} g The team.
   * @return {!Element} The title.
   */
  function teamTitle(d, g) {
    if (g.title === undefined && g.link === undefined) return h("div", { class: "block-title" });
    var third = d.form.type === FormType.TASK_SUBMISSION ? "Task" : "Project";
    var href = App.ui.safeHref(g.link);
    return h(
      "div",
      { class: "block-side block-title" },
      h("span", { class: "kicker" }, third),
      href
        ? h(
            "a",
            { href: href, target: "_blank", rel: "noopener noreferrer" },
            g.title || "Open",
            icon("link", LINK_ICON),
          )
        : h("span", null, g.title || "-"),
    );
  }

  /**
   * Repaints the small-team summary banner over the full form inside `slot`.
   * @param {!Element} slot Summary host node.
   * @param {!Object} d The data of the form.
   */
  function paintSummary(slot, d) {
    ui.clear(slot);
    var warned = App.sizeAlerts.summary(
      d.sizeAlerts,
      d.groups.map((g) => ({
        label: "Team " + g.number,
        alert: g.alert,
        sizeAccepted: g.sizeAccepted,
      })),
    );
    if (warned) slot.appendChild(warned);
  }

  /**
   * Draws an in-place small-team alert / acceptance slot for one team card.
   * @param {!Object} ctx Card context (`d`, `sumSlot`).
   * @param {!Object} g The team.
   * @return {?Element} The slot, or null when the team is not small.
   */
  function sizeTagSlot(ctx, g) {
    if (!g.alert) return null;
    var slot = h("span", { class: "size-tag-slot" });

    /**
     * Saves acceptance or undo through `viewer.team.acceptSize` in place.
     * @param {boolean} accepted True to accept, false to undo.
     * @param {!Element} btn The clicked button.
     */
    async function toggle(accepted, btn) {
      btn.disabled = true;
      try {
        var out = await V.call("viewer.team.acceptSize", {
          slug: ctx.d.form.slug,
          submissionId: g.id,
          accepted: accepted,
        });
        g.sizeAccepted = out.sizeAccepted;
        V.reindex(g);
        paint();
        paintSummary(ctx.sumSlot, ctx.d);
        ui.toast(accepted ? "Small team accepted" : "Small team acceptance undone", "ok");
      } catch (e) {
        btn.disabled = false;
        ui.toast(e?.message || "Could not update team.", "err");
      }
    }

    /** Paints the current tag/button inside `slot`. */
    function paint() {
      ui.clear(slot);
      var node = App.sizeAlerts.tag(ctx.d.sizeAlerts, g.alert, {
        accepted: g.sizeAccepted,
        canAccept: !!ctx.d.canAcceptSmallTeams,
        onToggle: toggle,
      });
      if (node) slot.appendChild(node);
    }

    paint();
    return slot;
  }

  /**
   * Draws the block of a team.
   * @param {{d: !Object, show: !Object, sumSlot: !Element}} ctx Card context.
   * @param {!Object} g The team.
   * @param {number} i Where it is on the page.
   * @return {!Element} The block.
   */
  function teamCard(ctx, g, i) {
    var d = ctx.d;
    return h(
      "article",
      { class: "block team-card " + (i % 2 ? "tint-b" : "tint-a"), dataset: { ref: g.ref } },
      h(
        "header",
        { class: "block-head" },
        h("span", { class: "team-no" }, "Team " + g.number),
        teamTitle(d, g),
        h(
          "span",
          { class: "block-meta" },
          g.members.length === 1 ? "Solo" : g.members.length + " members",
          sizeTagSlot(ctx, g),
          d.milestones
            ? h(
                "span",
                { class: "progress-count" },
                " · " + App.progress.countText(d.milestones, g.progress),
              )
            : null,
        ),
      ),
      h(
        "div",
        { class: "scroll-x" },
        h(
          "table",
          { class: "mini" },
          h("thead", null, headRow(ctx.show)),
          h("tbody", null, g.members.map(memberRow.bind(null, ctx.show))),
        ),
      ),
    );
  }

  /**
   * Draws the progress board of the teams shown.
   * @param {!Object} d The data of the form.
   * @param {!Array<!Object>} groups The teams shown.
   * @return {!Element} The board.
   */
  function board(d, groups) {
    return App.progress.board({
      milestones: d.milestones,
      teams: groups,
      canMark: d.progressAccess === ProgressAccess.MARK,
      view: V.state.board,
      save: function (team, id, change, baseAt) {
        return V.call(
          "viewer.progress.mark",
          Object.assign(
            { slug: d.form.slug, submissionId: team.id, milestone: id, baseAt },
            change,
          ),
        ).then(function (out) {
          team.progress = out.progress;
          V.reindex(team);
          return out.progress;
        });
      },
    });
  }

  /**
   * Draws the teams that hold the search, after the small-team warnings.
   * @param {!Object} d The data of the form.
   * @return {!Element} The teams.
   */
  V.teams = function (d) {
    var groups = d.groups.filter(V.matches);
    if (d.milestones && V.view() === "progress") {
      return groups.length ? board(d, groups) : h("div", { class: "empty" }, "No teams to show.");
    }
    var sumSlot = h("div", { class: "size-alerts-slot" });
    paintSummary(sumSlot, d);
    var ctx = { d: d, show: shownColumns(d), sumSlot: sumSlot };
    return h(
      "div",
      null,
      sumSlot,
      groups.length
        ? h("div", { class: "team-list" }, groups.map(teamCard.bind(null, ctx)))
        : h("div", { class: "empty" }, "No teams to show."),
    );
  };
})(window.App);
