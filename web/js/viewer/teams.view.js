/**
 * The teams of a team or task form on the instructor page: small-team alerts,
 * shared team cards with optional small-team approval, or the progress board.
 */
(function (App) {
  "use strict";

  var V = App.viewer;
  var ui = App.ui;
  var h = ui.h;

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
   * @param {!Object} d The data of the form.
   * @param {!Element} sumSlot Summary container node.
   * @param {!Object} g The team.
   * @return {?Element} The slot, or null when the team is not small.
   */
  function sizeTagSlot(d, sumSlot, g) {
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
          slug: d.form.slug,
          submissionId: g.id,
          accepted,
        });
        g.sizeAccepted = out.sizeAccepted;
        V.reindex(g);
        paint();
        paintSummary(sumSlot, d);
        ui.toast(accepted ? "Small team accepted" : "Small team acceptance undone", "ok");
      } catch (e) {
        btn.disabled = false;
        ui.toast(e?.message || "Could not update team.", "err");
      }
    }
    /** Paints the current tag/button inside `slot`. */
    function paint() {
      ui.clear(slot);
      var node = App.sizeAlerts.tag(d.sizeAlerts, g.alert, {
        accepted: g.sizeAccepted,
        canAccept: !!d.canAcceptSmallTeams,
        onToggle: toggle,
      });
      if (node) slot.appendChild(node);
    }
    paint();
    return slot;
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
        ).then((out) => {
          team.progress = out.progress;
          V.reindex(team);
          return out.progress;
        });
      },
    });
  }

  /**
   * Draws the teams matching the search, after the small-team warnings.
   * @param {!Object} d The data of the form.
   * @return {!Element} The teams or progress board.
   */
  V.teams = function (d) {
    var filtered = !!String(V.state.q || "").trim();
    var groups = d.groups.filter(V.matches);
    V.setCount(groups.length, d.groups.length, filtered);
    var emptyNode = filtered
      ? ui.empty("Nothing matches your filters.", {
          actionLabel: "Clear filters",
          onAction: V.clearFilters,
        })
      : ui.empty("No teams to show.");
    if (d.milestones && V.view() === "progress") {
      return groups.length ? board(d, groups) : emptyNode;
    }
    var sumSlot = h("div", { class: "size-alerts-slot" });
    paintSummary(sumSlot, d);
    var cards = App.teamCards.render({
      teams: groups,
      formType: d.form.type,
      columns: shownColumns(d),
      milestones: d.milestones,
      linkFallback: "Open",
      renderAlertAction: (g) => sizeTagSlot(d, sumSlot, g),
      empty: emptyNode,
    });
    return h("div", null, sumSlot, cards);
  };
})(window.App);
