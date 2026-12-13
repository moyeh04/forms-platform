/**
 * Section builders (Team grid, desktop table for <= 3 individual criteria, and
 * per-member cards for >= 4 individual criteria) for the Mark Entry dialog.
 */
(function (App) {
  "use strict";

  var ui = App.ui;
  var h = ui.h;

  /** Individual criteria count at or above which cards replace the desktop table. */
  var CARD_THRESHOLD = 4;

  /**
   * Builds one read-only score display (`<val> / <max>`).
   * @param {?number} val Stored score, or null.
   * @param {number} max Criterion maximum.
   * @return {!Element} Formatted read-only value node.
   */
  function roValue(val, max) {
    return h(
      "span",
      { class: "marks-ro-val mono" },
      val === null || val === undefined ? "—" : String(val),
      " ",
      h("span", { class: "marks-of" }, "/ " + max),
    );
  }

  /**
   * Builds the Team criteria section, or null when there are 0 team criteria.
   * @param {!Object} state Dialog state (`view`, `teamC`, `canEdit`, `teamFields`).
   * @param {function(!Object)} onInput Input handler.
   * @return {?Element} Team section element, or null.
   */
  function buildTeamSection(state, onInput) {
    if (!state.teamC.length) return null;
    var F = App.marksFields;
    state.teamSubEl = h("span", { class: "marks-subtotal", "aria-live": "polite" });
    var items = state.teamC.map((c) => {
      var val = state.view.team?.[c.id] ?? null;
      if (!state.canEdit) {
        return h(
          "div",
          { class: "marks-ro-field" },
          h("span", { class: "marks-ro-label" }, c.name),
          roValue(val, c.max),
        );
      }
      var f = F.makeField(
        {
          name: "team-" + c.id,
          errId: "err-team-" + c.id,
          val,
          max: c.max,
          label: c.name + " (out of " + c.max + ")",
          cid: c.id,
          mKey: "",
        },
        onInput,
      );
      state.teamFields[c.id] = f;
      state.allFields.push(f);
      return h(
        "div",
        { class: "marks-field" },
        h("label", { class: "marks-field-lbl" }, h("span", { class: "label" }, c.name), f.wrap),
        f.diffEl,
        f.errEl,
      );
    });
    return h(
      "section",
      { class: "marks-section marks-section--team" },
      h("div", { class: "marks-section-head" }, h("h3", null, "Team marks"), state.teamSubEl),
      h("div", { class: "marks-team-grid" }, items),
    );
  }

  /**
   * Renders a member identity label with `<bdi>` isolated from the leader badge.
   * @param {!Object} m Member object.
   * @param {number} i Member index.
   * @return {!Array<*>} Identity nodes.
   */
  function memberIdentity(m, i) {
    var fallback = m.leader ? "Leader" : "Member " + (i + 1);
    return [
      ui.bdi(m.name || fallback),
      m.leader ? h("span", { class: "badge badge--gold" }, "★ Leader") : null,
    ];
  }

  /**
   * Builds one individual criterion cell or card control for member `mem`.
   * @param {!Object} state Dialog state.
   * @param {{m: !Object, i: number}} mem Member and its 0-based index.
   * @param {!Object} c Individual criterion.
   * @param {function(!Object)} onInput Input handler.
   * @return {!Array<*>} Control nodes.
   */
  function indControl(state, mem, c, onInput) {
    var F = App.marksFields;
    var m = mem.m;
    var val = m.values?.[c.id] ?? null;
    if (!state.canEdit) return [roValue(val, c.max)];
    var mKey = F.memberKey(m, mem.i);
    var who = m.name || (m.leader ? "leader" : "member " + (mem.i + 1));
    var f = F.makeField(
      {
        name: "member-" + mem.i + "-" + c.id,
        errId: "err-m-" + mem.i + "-" + c.id,
        val,
        max: c.max,
        label: c.name + " for " + who + " (out of " + c.max + ")",
        cid: c.id,
        mKey,
      },
      onInput,
    );
    state.memberFields[mKey] = state.memberFields[mKey] || Object.create(null);
    state.memberFields[mKey][c.id] = f;
    state.allFields.push(f);
    return [f.wrap, f.diffEl, f.errEl];
  }

  /**
   * Builds the per-member cards view (used when individual criteria >= 4).
   * @param {!Object} state Dialog state.
   * @param {function(!Object)} onInput Input handler.
   * @return {!Element} Cards container.
   */
  function buildCards(state, onInput) {
    var F = App.marksFields;
    var cards = state.view.members.map((m, i) => {
      var mKey = F.memberKey(m, i);
      var totalEl = h("span", { class: "marks-card-total mono" });
      state.memberTotals[mKey] = totalEl;
      var fields = state.indC.map((c) => {
        var kids = indControl(state, { m, i }, c, onInput);
        if (!state.canEdit) {
          return h(
            "div",
            { class: "marks-ro-field" },
            h("span", { class: "marks-ro-label" }, c.name),
            kids,
          );
        }
        var lbl = h(
          "label",
          { class: "marks-field-lbl" },
          h("span", { class: "label" }, c.name),
          kids[0],
        );
        return h("div", { class: "marks-field" }, lbl, kids.slice(1));
      });
      var idBox = h(
        "div",
        { class: "marks-member-id" },
        h("span", { class: "nm" }, memberIdentity(m, i)),
        m.code ? h("span", { class: "mono muted-note" }, m.code) : null,
      );
      return h(
        "div",
        { class: "marks-member-card" + (m.leader ? " is-leader" : "") },
        h("div", { class: "marks-member-head" }, idBox, totalEl),
        h("div", { class: "marks-member-grid" }, fields),
      );
    });
    return h(
      "div",
      { class: "marks-members is-cards" },
      h("div", { class: "marks-cards-list" }, cards),
    );
  }

  /**
   * Builds the desktop table view (transforms into cards via CSS at <= 580px).
   * @param {!Object} state Dialog state.
   * @param {function(!Object)} onInput Input handler.
   * @return {!Element} Table container.
   */
  function buildTable(state, onInput) {
    var F = App.marksFields;
    var showCode = state.view.members.some((m) => !!m.code);
    var headCells = [h("th", { scope: "col" }, "Member")];
    if (showCode) headCells.push(h("th", { scope: "col" }, "Code"));
    state.indC.forEach((c) => headCells.push(h("th", { scope: "col" }, c.name + " / " + c.max)));
    headCells.push(h("th", { scope: "col", class: "col-total" }, "Total / " + state.view.grandMax));
    var rows = state.view.members.map((m, i) => {
      var mKey = F.memberKey(m, i);
      var totalEl = h("td", { class: "col-total" });
      state.memberTotals[mKey] = totalEl;
      var tds = [h("td", { class: "nm marks-cell-name" }, memberIdentity(m, i))];
      if (showCode) tds.push(h("td", { class: "mono marks-cell-code" }, m.code || ""));
      state.indC.forEach((c) => {
        tds.push(
          h(
            "td",
            { class: "marks-cell-crit" },
            h("span", { class: "marks-crit-label" }, c.name),
            indControl(state, { m, i }, c, onInput),
          ),
        );
      });
      tds.push(totalEl);
      return h("tr", { class: m.leader ? "is-leader" : null }, tds);
    });
    return h(
      "div",
      { class: "marks-members" },
      h(
        "table",
        { class: "mini mark-table" },
        h("thead", null, h("tr", null, headCells)),
        h("tbody", null, rows),
      ),
    );
  }

  /**
   * Builds Section B (Individual criteria & member totals).
   * @param {!Object} state Dialog state.
   * @param {function(!Object)} onInput Input handler.
   * @return {!Element} Section node.
   */
  function buildMembersSection(state, onInput) {
    var title = state.indC.length ? "Individual marks" : "Team members";
    var body =
      state.indC.length >= CARD_THRESHOLD ? buildCards(state, onInput) : buildTable(state, onInput);
    return h(
      "section",
      { class: "marks-section marks-section--members" },
      h(
        "div",
        { class: "marks-section-head" },
        h("h3", null, title),
        h("span", { class: "marks-subtotal" }, "Total out of " + state.view.grandMax),
      ),
      body,
    );
  }

  /**
   * Builds the `marks_changed` conflict recovery banner (hidden until triggered).
   * @param {function()} onLoadLatest Loads latest server marks into the dialog.
   * @param {function()} onOverwrite Retries save with latest `updatedAt`.
   * @return {!Element} Conflict banner node.
   */
  function buildConflict(onLoadLatest, onOverwrite) {
    return h(
      "div",
      { class: "marks-conflict", role: "alert", tabindex: "-1", hidden: true },
      h("p", { class: "marks-conflict-title" }, "Marks were updated in another session"),
      h(
        "p",
        { class: "marks-conflict-body" },
        "Someone else saved marks for this booking while you were editing. Load their latest" +
          " marks, or overwrite them with the numbers below.",
      ),
      h(
        "div",
        { class: "marks-conflict-actions" },
        h(
          "button",
          {
            type: "button",
            class: "btn btn-quiet sm",
            name: "marks-load-latest",
            onclick: onLoadLatest,
          },
          "Load latest marks",
        ),
        h(
          "button",
          {
            type: "button",
            class: "btn btn-danger sm",
            name: "marks-overwrite",
            onclick: onOverwrite,
          },
          "Overwrite with mine",
        ),
      ),
    );
  }

  App.marksBody = { buildConflict, buildTeamSection, buildMembersSection };
})(window.App);
