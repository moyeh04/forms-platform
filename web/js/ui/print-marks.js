/**
 * Printed marks table for booking forms. Renders dynamic custom criteria,
 * real vertical `rowspan` merged team cells, cohesive alternating `group-a` /
 * `group-b` team palettes, selectable columns, and strict hidden-column privacy.
 */
(function (App) {
  "use strict";

  var h = App.ui.h;
  var PS = App.printSheet;
  var WIDE_CRITERIA = 4;
  var DEFAULT_COLS = ["time", "name", "code", "section", "title"];
  var EXTRA_COLS = [
    ["time", "Time"],
    ["name", "Member"],
    ["code", "Code"],
    ["section", "Section"],
    ["level", "Level"],
    ["phone", "Phone"],
    ["email", "Email"],
    ["title", "Project"],
    ["status", "Status"],
  ];

  /**
   * Draws one numeric score cell, optionally vertically merged across a team.
   * @param {string} text Formatted score string.
   * @param {number=} span Optional rowspan count (> 1 merges rows).
   * @param {string=} extra Optional extra class name.
   * @return {!Element} Table cell.
   */
  function numCell(text, span, extra) {
    var cls = "num-mark" + (span ? " merged-cell" : "") + (extra ? " " + extra : "");
    return h("td", { class: cls, rowspan: span && span > 1 ? String(span) : null }, text);
  }

  /**
   * Draws a vertically merged team-level cell on the first row of a team.
   * @param {!Element} td Built cell element.
   * @param {number} span Total rows in the team.
   * @return {!Element} The same cell marked as `.merged-cell` with `rowspan`.
   */
  function asMerged(td, span) {
    td.classList.add("merged-cell");
    if (span > 1) td.setAttribute("rowspan", String(span));
    return td;
  }

  /**
   * Resolves marks table columns and criteria layout from sample mark metadata
   * and selected column ids, strictly bounded to `allowedIds`.
   * @param {!Object} scale Sample booking mark view.
   * @param {!Array<string>} allowedIds Allowed (non-hidden) column ids.
   * @param {?Array<string>=} selectedIds Optional user-selected column ids.
   * @return {!Object} Marks layout descriptor.
   */
  function markSpec(scale, allowedIds, selectedIds) {
    var hasCustom = Array.isArray(selectedIds) && selectedIds.length > 0;
    var active = (hasCustom ? selectedIds : DEFAULT_COLS).filter((id) => allowedIds.includes(id));
    if (!active.length) active = DEFAULT_COLS.filter((id) => allowedIds.includes(id));
    var show = Object.create(null);
    EXTRA_COLS.forEach((c) => (show[c[0]] = active.includes(c[0])));
    var cols = [];
    ["time", "name", "code", "section", "level", "phone", "email"].forEach((id) => {
      if (show[id]) cols.push(EXTRA_COLS.find((c) => c[0] === id));
    });
    var list = scale.criteria;
    var teamC = list.filter((c) => c.scope === MarkScope.TEAM);
    var indC = list.filter((c) => c.scope !== MarkScope.TEAM);
    teamC.concat(indC).forEach((c) => cols.push(["c-" + c.id, c.name + " / " + c.max]));
    cols.push(["total", "Total / " + scale.grandMax]);
    ["title", "status"].forEach((id) => {
      if (show[id]) cols.push(EXTRA_COLS.find((c) => c[0] === id));
    });
    return { cols, show, teamC, indC, count: list.length };
  }

  /**
   * Tells whether a team has distinct non-empty levels across its members.
   * @param {!Array<!Object>} members Team member list.
   * @return {boolean} True when members have different levels.
   */
  function hasMixedLevels(members) {
    var seen = "";
    for (var i = 0; i < members.length; i++) {
      var lvl = String(members[i].level || "").trim();
      if (!lvl) continue;
      if (seen && seen !== lvl) return true;
      seen = lvl;
    }
    return false;
  }

  /**
   * Appends level, phone, and email profile cells for a member row.
   * @param {!Array<!Element>} tds Target row cells list.
   * @param {!Object} sp Marks layout descriptor.
   * @param {!Object} ctx Row context (`r`, `m`, `i`, `span`, `mixedLvl`).
   */
  function pushContactCells(tds, sp, ctx) {
    var [r, m, i, span] = [ctx.r, ctx.m, ctx.i, ctx.span];
    if (sp.show.level) {
      var lvl = m.level || r.level || "";
      if (ctx.mixedLvl) tds.push(PS.cell("level", lvl));
      else if (!i) tds.push(asMerged(PS.cell("level", r.level || lvl), span));
    }
    if (sp.show.phone) tds.push(PS.cell("phone", m.phone || (m.leader ? r.phone : "") || ""));
    if (sp.show.email && !i) tds.push(asMerged(PS.cell("email", r.email || m.email || ""), span));
  }

  /**
   * Appends profile cells (time, name, code, section, level, phone, email).
   * @param {!Array<!Element>} tds Target row cells list.
   * @param {!Object} sp Marks layout descriptor.
   * @param {!Object} ctx Row context (`r`, `m`, `i`, `span`, `mixedLvl`).
   */
  function pushProfileCells(tds, sp, ctx) {
    var [r, m, i, span] = [ctx.r, ctx.m, ctx.i, ctx.span];
    if (sp.show.time && !i) tds.push(asMerged(PS.cell("time", r.time, r), span));
    if (sp.show.name) tds.push(PS.nameCell(m, " ★"));
    if (sp.show.code) tds.push(PS.cell("code", m.code));
    if (sp.show.section) tds.push(PS.cell("section", m.section || r.section || ""));
    pushContactCells(tds, sp, ctx);
  }

  /**
   * Builds one member row of the printed marks table using real `rowspan`.
   * @param {!Object} sp Marks layout descriptor.
   * @param {!Object} ctx Row context (`r`, `m`, `i`, `span`, `mixedLvl`).
   * @return {!Element} Table row.
   */
  function marksRow(sp, ctx) {
    var word = App.marks.word;
    var [r, m, i, span] = [ctx.r, ctx.m, ctx.i, ctx.span];
    var tds = [];
    pushProfileCells(tds, sp, ctx);
    var tMap = r.mark.team || {};
    var mMap = m.values || {};
    if (!i) {
      sp.teamC.forEach((c) => {
        var val = Object.prototype.hasOwnProperty.call(tMap, c.id) ? tMap[c.id] : null;
        tds.push(numCell(word(val), span));
      });
    }
    sp.indC.forEach((c) => {
      var val = Object.prototype.hasOwnProperty.call(mMap, c.id) ? mMap[c.id] : null;
      tds.push(numCell(word(val)));
    });
    tds.push(numCell(word(m.total), 0, "col-total"));
    if (sp.show.title && !i) tds.push(asMerged(PS.cell("title", r.title, r), span));
    if (sp.show.status && !i) tds.push(asMerged(PS.cell("status", r.status || ""), span));
    return h("tr", { class: i ? null : "first" }, tds);
  }

  /**
   * Builds the marks table for one day of bookings, honoring hidden columns.
   * @param {!Array<!Object>} rows Day booking rows.
   * @param {!Array<string>} allowedIds Allowed (non-hidden) column ids.
   * @param {?Array<string>=} selectedIds Optional user-selected column ids.
   * @return {{node: ?Element, wide: boolean}} Table and orientation hint.
   */
  PS.marksTable = function (rows, allowedIds, selectedIds) {
    var graded = rows.filter(
      (r) => r.mark?.members && r.mark.enabled !== false && r.mark.criteria?.length,
    );
    if (!graded.length) return { node: null, wide: false };
    var sp = markSpec(graded[0].mark, allowedIds, selectedIds);
    var bodies = graded.map((r, idx) => {
      var members = r.mark.members;
      var mixedLvl = hasMixedLevels(members);
      var span = members.length || 1;
      var cls = "keep " + (idx % 2 ? "group-b" : "group-a");
      return h(
        "tbody",
        { class: cls },
        members.map((m, i) => marksRow(sp, { r, m, i, span, mixedLvl })),
      );
    });
    return {
      node: h("table", { class: "print-table marks-print" }, PS.head(sp.cols), bodies),
      wide: sp.count >= WIDE_CRITERIA || sp.cols.length >= PS.WIDE_COLS,
    };
  };
})(window.App);
