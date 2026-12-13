/**
 * Teams and tasks: each team is its own block with a tint and a heavy
 * border, as in the Google Sheet, with its members in a table.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var R = A.responses;
  var Rules = window.Rules;
  var ui = App.ui;
  var h = ui.h;
  var icon = ui.icon;

  /** The size of the link icon beside a title. */
  var LINK_ICON = 15;
  /** The size of the star beside the leader. */
  var LEADER_ICON = 13;

  /**
   * Draws a member as a row of the team table.
   *
   * @param {!Object} m The member.
   * @param {number} k Where the member is in the team, from 0.
   * @return {!Element} The row.
   */
  function memberRow(m, k) {
    return h(
      "tr",
      { class: m.leader ? "leader" : null },
      h("td", { class: "num" }, String(k + 1)),
      h(
        "td",
        { class: "nm" },
        ui.bdi(m.name),
        m.leader ? h("span", { class: "lead-tag" }, icon("star", LEADER_ICON), "Leader") : null,
      ),
      h("td", { dataset: { label: "Section" } }, m.section || "-"),
      h("td", { class: "mono", dataset: { label: "Code" } }, m.code),
      h(
        "td",
        { class: "mono tel", dataset: { label: "Phone" } },
        m.phone ? h("a", { href: "tel:" + m.phone }, m.phone) : "-",
      ),
    );
  }

  /**
   * Draws the table of the members of a team.
   *
   * @param {!Array<!Object>} members The members.
   * @return {!Element} The table.
   */
  function memberTable(members) {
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
            h("th", { scope: "col" }, "Team member"),
            h("th", { scope: "col" }, "Section"),
            h("th", { scope: "col" }, "Code"),
            h("th", { scope: "col" }, "Phone"),
          ),
        ),
        h("tbody", null, members.map(memberRow)),
      ),
    );
  }

  /**
   * Draws the title of a team, a link when it has one.
   *
   * @param {!Object} form The form.
   * @param {!Object} s The submission.
   * @return {!Element} The title.
   */
  function titleOf(form, s) {
    var third = form.type === FormType.TASK_SUBMISSION ? "Task" : "Project";
    var title = s.title || "-";
    var href = App.ui.safeHref(s.link);
    return h(
      "div",
      { class: "block-side block-title" },
      h("span", { class: "kicker" }, third),
      href
        ? h(
            "a",
            { href: href, target: "_blank", rel: "noopener noreferrer" },
            title,
            icon("link", LINK_ICON),
          )
        : h("span", null, title),
    );
  }

  /**
   * Draws an in-place small-team alert / acceptance slot for one team card.
   *
   * @param {!Object} form The form.
   * @param {!Object} s The submission.
   * @param {!Array<!Object>} members The members.
   * @param {!Object} ctx Precomputed `{alerts, levels, page}`.
   * @return {?Element} The slot, or null when the team is not small.
   */
  function sizeTagSlot(form, s, members, ctx) {
    var alert = Rules.sizeAlertOf(ctx.alerts, members.length);
    if (!alert) return null;
    var slot = h("span", { class: "size-tag-slot" });

    /** Saves acceptance or undo and refreshes the card slot and banner in place.
     * @param {boolean} accepted True to accept, false to undo.
     * @param {!Element} btn The clicked button.
     */
    function toggle(accepted, btn) {
      A.busy(btn, async function () {
        var out = await A.call("admin.submission.acceptSize", {
          slug: form.slug,
          submissionId: s.id,
          accepted: accepted,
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
   * Draws the head of a team: its number, its title, its size with the
   * warning about small teams, its status and its Details button.
   *
   * @param {!Object} form The form.
   * @param {!Object} s The submission.
   * @param {!Array<!Object>} members The members.
   * @param {!Object} ctx Precomputed `{alerts, levels, progressOn, milestones, page}`.
   * @return {!Element} The head.
   */
  function teamHead(form, s, members, ctx) {
    return h(
      "header",
      { class: "block-head" },
      h("span", { class: "team-no" }, "Team " + s.number),
      titleOf(form, s),
      h(
        "span",
        { class: "block-meta" },
        h("span", { class: "mono" }, s.ref),
        " · ",
        members.length === 1 ? "Solo" : members.length + " members",
        sizeTagSlot(form, s, members, ctx),
        ctx.progressOn
          ? h(
              "span",
              { class: "progress-count" },
              " · " + App.progress.countText(ctx.milestones, s.progress),
            )
          : null,
      ),
      h(
        "div",
        { class: "actions block-actions" },
        R.statusSelect(form, s, ctx.page?.onStatusChange),
        R.detailsButton(form, s, ctx.page),
        R.cancelButton(form, s, ctx.page),
      ),
    );
  }

  /**
   * Draws the teams, by their number.
   *
   * @param {!Object} form The form.
   * @param {!Array<!Object>} rows The submissions.
   * @param {(!Object|function())} page Responses page state or reload callback.
   * @return {!Element} The list.
   */
  R.teams = function (form, rows, page) {
    var alerts = Rules.sizeAlerts(form);
    var progressOn = Rules.progressOn(form);
    var ctx = {
      alerts: alerts,
      levels: Rules.sizeAlertLevels(alerts),
      progressOn: progressOn,
      milestones: progressOn ? Rules.milestonesOf(form) : [],
      page: page,
    };
    var sorted = rows.slice().sort(function (a, b) {
      return a.number - b.number;
    });
    return h(
      "div",
      { class: "team-list" },
      sorted.map(function (s, i) {
        var members = Rules.membersOf(form, s.data);
        return h(
          "article",
          {
            class: "block team-card " + (i % 2 ? "tint-b" : "tint-a"),
            dataset: { ref: s.ref },
          },
          teamHead(form, s, members, ctx),
          memberTable(members),
        );
      }),
    );
  };

  /**
   * Draws the progress board of the teams shown.
   *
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
        var req = { slug: p.form.slug, submissionId: team.id, milestone: id, baseAt: baseAt };
        return A.call("admin.progress.mark", Object.assign(req, change)).then((o) => o.progress);
      },
    });
  };
})(window.App);
