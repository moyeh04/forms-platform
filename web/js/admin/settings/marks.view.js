/**
 * The Marks panel of Setup on a booking form: master enable toggle, 1-12
 * custom team and individual criteria with live total summary, keyboard-safe
 * add/reorder/remove flows, inline validation, and pre-save impact warnings.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var ui = App.ui;
  var h = ui.h;
  var icon = ui.icon;

  /** Default maximum prefilled for a newly added criterion. */
  var DEFAULT_NEW_MAX = 5;

  /**
   * Computes valid team, individual, and grand maximum sums for the criteria.
   * @param {!Array<!Object>} criteria Current criteria list.
   * @return {{team: number, individual: number, grand: number,
   *     hasTeam: boolean, hasInd: boolean}} Scope totals.
   */
  function totalsOf(criteria) {
    var team = 0;
    var individual = 0;
    var hasTeam = false;
    var hasInd = false;
    criteria.forEach((c) => {
      var n = Rules.markNumber(c.max);
      var ok = n !== null && Number.isFinite(n) && n > 0 && n <= Rules.MARK_MAX_VALUE;
      if (c.scope === MarkScope.TEAM) {
        hasTeam = true;
        if (ok) team = Rules.roundMark(team + n);
      } else {
        hasInd = true;
        if (ok) individual = Rules.roundMark(individual + n);
      }
    });
    return { team, individual, grand: Rules.roundMark(team + individual), hasTeam, hasInd };
  }

  /**
   * Formats the scope breakdown string (`Team 15 + Individual 10`, etc.).
   * @param {{team: number, individual: number, hasTeam: boolean, hasInd: boolean}} t Totals.
   * @return {string} Scope breakdown text.
   */
  function splitText(t) {
    if (t.hasTeam && t.hasInd) return "Team " + t.team + " + Individual " + t.individual;
    if (t.hasTeam) return "Team " + t.team;
    if (t.hasInd) return "Individual " + t.individual;
    return "";
  }

  /**
   * Syncs the live summary bar, add button visibility, limit note, and impact banner.
   * @param {!Object} g Panel state.
   */
  function paintMeta(g) {
    var criteria = g.f.marks.criteria;
    var t = totalsOf(criteria);
    var split = splitText(t);
    var atMax = criteria.length >= Rules.MARKS_MAX_CRITERIA;
    g.body.hidden = !g.f.marks.enabled;
    g.totalStrong.textContent = "Total: " + t.grand;
    g.totalSplit.textContent = split ? " · " + split : "";
    g.countEl.textContent = criteria.length + " of " + Rules.MARKS_MAX_CRITERIA + " criteria";
    g.countEl.classList.toggle("is-max", atMax);
    g.addRow.hidden = atMax;
    g.limitNote.hidden = !atMax;
    A.paintMarksImpact(g);
  }

  /**
   * Syncs positional labels, names, and disabled states across all row nodes.
   * @param {!Object} g Panel state.
   */
  function syncAllRows(g) {
    var len = g.rows.length;
    g.rows.forEach((row, i) => A.marksRow.syncRowMeta(row, i, len));
  }

  /**
   * Appends one criterion row to the list without re-rendering existing rows.
   * @param {!Object} g Panel state.
   */
  function addCriterion(g) {
    var list = g.f.marks.criteria;
    if (list.length >= Rules.MARKS_MAX_CRITERIA) return;
    var lastScope = list.length ? list[list.length - 1].scope : MarkScope.INDIVIDUAL;
    var item = { id: "", name: "", scope: lastScope, max: DEFAULT_NEW_MAX };
    list.push(item);
    var row = A.marksRow.buildRow(g, item, list.length - 1);
    g.rows.push(row);
    g.listEl.appendChild(row.el);
    syncAllRows(g);
    paintMeta(g);
    row.nameIn.focus();
    row.el.scrollIntoView?.({ block: "nearest" });
  }

  /**
   * Moves a criterion row up or down by one slot while preserving focus.
   * @param {!Object} g Panel state.
   * @param {!Object} row Row handle.
   * @param {number} dir `-1` for up, `1` for down.
   */
  function moveCriterion(g, row, dir) {
    var list = g.f.marks.criteria;
    var i = g.rows.indexOf(row);
    var j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    [g.rows[i], g.rows[j]] = [g.rows[j], g.rows[i]];
    if (dir < 0) g.listEl.insertBefore(row.el, g.rows[i].el);
    else g.listEl.insertBefore(g.rows[i].el, row.el);
    syncAllRows(g);
    paintMeta(g);
    var preferred = dir < 0 ? row.up : row.down;
    var fallback = dir < 0 ? row.down : row.up;
    (preferred.disabled ? fallback : preferred).focus();
  }

  /**
   * Removes a criterion row and moves focus to the neighboring row's name box.
   * @param {!Object} g Panel state.
   * @param {!Object} row Row handle.
   */
  function removeCriterion(g, row) {
    var list = g.f.marks.criteria;
    var i = g.rows.indexOf(row);
    if (i < 0 || list.length <= 1) return;
    list.splice(i, 1);
    g.rows.splice(i, 1);
    row.el.remove();
    syncAllRows(g);
    A.marksRow.refreshNameErrors(g);
    paintMeta(g);
    var next = g.rows[Math.min(i, g.rows.length - 1)];
    if (next) next.nameIn.focus();
  }

  /**
   * Populates the `<ol>` from `g.f.marks.criteria`.
   * @param {!Object} g Panel state.
   */
  function populateRows(g) {
    ui.clear(g.listEl);
    g.rows = g.f.marks.criteria.map((c, i) => {
      var row = A.marksRow.buildRow(g, c, i);
      g.listEl.appendChild(row.el);
      return row;
    });
    syncAllRows(g);
  }

  /**
   * Formats the folded summary line for the Setup Marks panel.
   * @param {!Object} g Panel state.
   * @return {string} Summary text such as `Off` or `Total 20 · Team 10 + Individual 10`.
   */
  function panelSummary(g) {
    if (!g.f.marks.enabled) return "Off";
    var list = g.f.marks.criteria;
    var t = totalsOf(list);
    var split = splitText(t);
    var count = A.plural(list.length, "criterion", "criteria");
    return "Total " + t.grand + (split ? " · " + split : "") + " (" + count + ")";
  }

  /**
   * Validates enabled criteria inline and returns the save-blocking reason.
   * @param {!Object} g Panel state.
   * @return {string} Reason sentence, or ''.
   */
  function panelProblem(g) {
    if (!g.f.marks.enabled) return "";
    if (!A.marksRow.validateAll(g) || Rules.marksConfigProblem(g.f.marks, { allowBlankId: true })) {
      return "Fix the highlighted mark criteria before saving.";
    }
    return "";
  }

  /**
   * Builds the DOM shell for the criteria builder body and returns its parts.
   * @return {!Object} Shell elements (`body`, `listEl`, `addBtn`, `addRow`, etc.).
   */
  function buildBodyShell() {
    var totalStrong = h("strong");
    var totalSplit = h("span", { class: "marks-summary-split" });
    var countEl = h("span", { class: "marks-summary-count" });
    var listEl = h("ol", { class: "marks-criteria" });
    var addBtn = h(
      "button",
      { type: "button", class: "btn btn-quiet sm", name: "marks-add" },
      icon("plus", A.ICON_SIZE.LINE),
      "Add criterion",
    );
    var addRow = h("div", { class: "marks-add-row" }, addBtn);
    var limitNote = h(
      "p",
      { class: "muted-note marks-limit-note", hidden: true },
      "Limit of " +
        Rules.MARKS_MAX_CRITERIA +
        " criteria reached. Remove a criterion to add another.",
    );
    var body = h(
      "div",
      { class: "marks-setup-body" },
      h(
        "div",
        { class: "marks-summary-bar", "aria-live": "polite" },
        h("span", { class: "marks-summary-total" }, totalStrong, totalSplit),
        countEl,
      ),
      h(
        "div",
        { class: "marks-crit-head", "aria-hidden": "true" },
        h("span"),
        h("span", null, "Criterion name"),
        h("span", null, "Scope"),
        h("span", null, "Out of"),
        h("span"),
      ),
      listEl,
      addRow,
      limitNote,
    );
    var impact = h("div", {
      class: "banner marks-impact",
      role: "alert",
      name: "marks-impact",
      hidden: true,
    });
    return { body, listEl, totalStrong, totalSplit, countEl, addBtn, addRow, limitNote, impact };
  }

  /**
   * Draws the Setup Marks panel. Normalizes `s.f.marks` into `{enabled, criteria}`.
   * @param {!Object} s The settings page state.
   * @return {!Element} The panel, with `summary()` and `problem()`.
   */
  A.marksPanel = function (s) {
    var cfg = Rules.marksConfig(s.f);
    s.f.marks = { enabled: cfg.enabled, criteria: cfg.criteria.map((c) => Object.assign({}, c)) };
    var parts = buildBodyShell();
    var g = Object.assign(parts, {
      f: s.f,
      res: s.res,
      saved: { enabled: cfg.enabled, criteria: cfg.criteria.map((c) => Object.assign({}, c)) },
      rows: [],
    });
    g.onChange = paintMeta.bind(null, g);
    g.move = moveCriterion.bind(null, g);
    g.remove = removeCriterion.bind(null, g);
    parts.addBtn.addEventListener("click", addCriterion.bind(null, g));
    var toggle = h("input", {
      type: "checkbox",
      name: "marks-enabled",
      checked: s.f.marks.enabled,
    });
    toggle.addEventListener("change", () => {
      s.f.marks.enabled = toggle.checked;
      if (s.f.marks.enabled && !s.f.marks.criteria.length) {
        s.f.marks.criteria = Rules.marksConfig({ type: FormType.RESERVATION }).criteria;
        populateRows(g);
      }
      paintMeta(g);
    });
    populateRows(g);
    paintMeta(g);

    var panel = A.panel(
      "Marks",
      "Grade each booking by team and individual criteria. A member's total adds every" +
        " team mark to their own individual marks. Instructor links that may review can" +
        " enter marks too.",
      h("label", { class: "check" }, toggle, "Enable marks for this booking form"),
      parts.body,
      parts.impact,
    );
    panel.summary = panelSummary.bind(null, g);
    panel.problem = panelProblem.bind(null, g);
    return panel;
  };
})(window.App);
