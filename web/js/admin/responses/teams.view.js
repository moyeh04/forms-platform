/**
 * Teams and tasks: delegates team cards and member tables to `App.teamCards`
 * while wiring Admin small-team acceptance, status, Details, Cancel, and the
 * milestone progress board.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var R = A.responses;
  var Rules = window.Rules;
  var ui = App.ui;
  var h = ui.h;

  /**
   * Draws an in-place small-team alert / acceptance slot for one team card.
   * @param {!Object} form The form.
   * @param {!Object} s The submission.
   * @param {number} count Team member count.
   * @param {!Object} ctx Precomputed `{alerts, levels, page}`.
   * @return {?Element} The slot, or null when the team is not small.
   */
  function sizeTagSlot(form, s, count, ctx) {
    var alert = Rules.sizeAlertOf(ctx.alerts, count);
    if (!alert) return null;
    var slot = h("span", { class: "size-tag-slot" });
    /**
     * Saves acceptance or undo and refreshes the card slot and banner in place.
     * @param {boolean} accepted True to accept, false to undo.
     * @param {!Element} btn The clicked button.
     */
    function toggle(accepted, btn) {
      A.busy(btn, async function () {
        var out = await A.call("admin.submission.acceptSize", {
          slug: form.slug,
          submissionId: s.id,
          accepted,
        });
        s.sizeAccepted = out.sizeAccepted;
        if (s.data) {
          if (out.sizeAccepted) s.data._sizeAccepted = out.sizeAccepted;
          else delete s.data._sizeAccepted;
        }
        ctx.page?.syncSnap?.();
        ctx.page?.refreshNeeds?.();
        paint();
        ui.toast(accepted ? "Small team accepted" : "Small team acceptance undone", "ok");
      });
    }
    /** Paints the current tag/button inside `slot`. */
    function paint() {
      ui.clear(slot);
      var node = App.sizeAlerts.tag(ctx.levels, alert, {
        accepted: s.sizeAccepted,
        canAccept: true,
        onToggle: toggle,
      });
      if (node) slot.appendChild(node);
    }
    paint();
    return slot;
  }

  /**
   * Draws the teams, sorted by team number, via `App.teamCards.render`.
   * @param {!Object} form The form.
   * @param {!Array<!Object>} rows The submissions.
   * @param {(!Object|function())} page Responses page state or reload callback.
   * @return {!Element} The team list.
   */
  R.teams = function (form, rows, page) {
    var alerts = Rules.sizeAlerts(form);
    var progressOn = Rules.progressOn(form);
    var ctx = { alerts, levels: Rules.sizeAlertLevels(alerts), page };
    var teams = rows
      .slice()
      .sort((a, b) => a.number - b.number)
      .map((s) => ({
        id: s.id,
        ref: s.ref,
        number: s.number,
        title: s.title || "",
        link: s.link || "",
        progress: s.progress,
        members: Rules.membersOf(form, s.data),
        sub: s,
      }));
    return App.teamCards.render({
      teams,
      formType: form.type,
      milestones: progressOn ? Rules.milestonesOf(form) : [],
      showRef: true,
      linkFallback: "Open link",
      renderAlertAction: (t) => sizeTagSlot(form, t.sub, t.members.length, ctx),
      renderHeadActions: (t) =>
        h(
          "div",
          { class: "actions block-actions" },
          R.statusSelect(form, t.sub, page?.onStatusChange),
          R.detailsButton(form, t.sub, page),
          R.cancelButton(form, t.sub, page),
        ),
    });
  };

  /**
   * Draws the progress board of the teams shown.
   * @param {!Object} p The Responses page state.
   * @param {!Array<!Object>} rows Teams shown.
   * @return {!Element} The board.
   */
  R.progressBoard = function (p, rows) {
    return App.progress.board({
      milestones: Rules.milestonesOf(p.form),
      teams: rows.slice().sort((a, b) => a.number - b.number),
      canMark: true,
      view: p.boardView,
      save: function (team, id, change, baseAt) {
        var req = { slug: p.form.slug, submissionId: team.id, milestone: id, baseAt };
        return A.call("admin.progress.mark", Object.assign(req, change)).then((o) => o.progress);
      },
    });
  };
})(window.App);
