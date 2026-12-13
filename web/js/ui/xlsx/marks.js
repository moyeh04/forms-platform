/**
 * Styled Excel `"Marks"` worksheet builder (`App.exportXlsxMarks`): expands
 * dynamic Team and Individual criteria, merges team-level columns vertically,
 * preserves numeric scores, applies cohesive sage/parchment fills, and strictly
 * enforces viewer hidden columns.
 */
(function (App) {
  "use strict";

  var ui = App.ui;
  var WIDE_COLS = 7;
  var WIDE_CRIT = 4;
  var HEADER_ROW = 3;
  var LEADER_MARK = "  ★";
  var DEFAULT_MARKS = ["time", "name", "code", "section", "title"];
  var PROFILE = [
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
   * Builds dynamic marks worksheet column specs strictly bounded to `doc.columns`.
   * @param {!Object} doc Print document.
   * @param {!Object} scale Sample booking mark view.
   * @return {!Array<!Object>} Marks column descriptors.
   */
  function marksCols(doc, scale) {
    var allowed = (doc.columns || []).map((c) => c.id);
    var sel =
      Array.isArray(doc.selectedColumns) && doc.selectedColumns.length
        ? doc.selectedColumns
        : DEFAULT_MARKS;
    var active = sel.filter((id) => allowed.includes(id));
    if (!active.length) active = DEFAULT_MARKS.filter((id) => allowed.includes(id));
    var cols = [];
    ["time", "name", "code", "section", "level", "phone", "email"].forEach((id) => {
      if (!active.includes(id)) return;
      var pair = PROFILE.find((x) => x[0] === id);
      cols.push({ id, label: pair[1], merged: id === "time" || id === "email" });
    });
    scale.criteria
      .filter((c) => c.scope === MarkScope.TEAM)
      .forEach((c) =>
        cols.push({ id: "tc", crit: c, label: c.name + " / " + c.max, merged: true }),
      );
    scale.criteria
      .filter((c) => c.scope !== MarkScope.TEAM)
      .forEach((c) =>
        cols.push({ id: "ic", crit: c, label: c.name + " / " + c.max, merged: false }),
      );
    cols.push({ id: "total", label: "Total / " + scale.grandMax, merged: false });
    ["title", "status"].forEach((id) => {
      if (!active.includes(id)) return;
      var pair = PROFILE.find((x) => x[0] === id);
      cols.push({ id, label: pair[1], merged: true });
    });
    return cols;
  }

  /**
   * Reads a member-level contact/identity cell (`code`, `section`, `level`, `phone`, `email`).
   * @param {string} id Column id.
   * @param {!Object} ctx Row context (`r`, `m`, `i`, `grp`, `rowPair`).
   * @return {!Object} Cell `{v, style}`.
   */
  function contactCell(id, ctx) {
    var [r, m] = [ctx.r, ctx.m];
    if (id === "code") return { v: m.code || "", style: ctx.rowPair[1] };
    if (id === "section") return { v: m.section || r.section || "", style: ctx.rowPair[1] };
    if (id === "level") return { v: m.level || r.level || "", style: ctx.rowPair[1] };
    if (id === "phone") {
      return { v: m.phone || (m.leader ? r.phone : "") || "", style: ctx.rowPair[1] };
    }
    return { v: ctx.i ? "" : r.email || m.email || "", style: ctx.grp.merged };
  }

  /**
   * Reads a score cell (`tc`, `ic`, `total`) preserving numeric types for Excel.
   * @param {!Object} col Column descriptor.
   * @param {!Object} ctx Row context (`r`, `m`, `i`, `grp`, `rowPair`).
   * @return {!Object} Cell `{v, style}`.
   */
  function scoreCell(col, ctx) {
    var [r, m, i, grp] = [ctx.r, ctx.m, ctx.i, ctx.grp];
    if (col.id === "tc") {
      var tv = r.mark.team?.[col.crit.id];
      return { v: !i && tv != null ? tv : "", style: grp.merged };
    }
    if (col.id === "ic") {
      var iv = m.values?.[col.crit.id];
      return { v: iv != null ? iv : "", style: ctx.rowPair[1] };
    }
    return { v: m.total != null ? m.total : "", style: grp.total[i % 2] };
  }

  /**
   * Builds a merged project/title cell on the first row of a team block.
   * @param {!Object} r Booking row.
   * @param {number} i Member row index within team.
   * @param {!Object} grp Group style table.
   * @return {!Object} Cell `{v, style, link?}`.
   */
  function titleCell(r, i, grp) {
    if (i) return { v: "", style: grp.merged };
    var href = r.titleLink ? ui.safeHref(r.titleLink) : "";
    var title = r.title || (href ? "Open link" : "");
    return { v: title, style: href ? grp.link : grp.merged, link: href || undefined };
  }

  /**
   * Builds one marks cell value and style for a member row.
   * @param {!Object} col Column spec `{id, crit, merged}`.
   * @param {!Object} ctx Row context (`r`, `m`, `i`, `grp`, `withDay`).
   * @return {!Object} Cell `{v, style, link?}`.
   */
  function marksCell(col, ctx) {
    var [r, m, i, grp] = [ctx.r, ctx.m, ctx.i, ctx.grp];
    var rowPair = i % 2 ? grp.even : grp.odd;
    if (col.id === "tc" || col.id === "ic" || col.id === "total") {
      return scoreCell(col, Object.assign({ rowPair }, ctx));
    }
    if (col.id === "time") {
      var t = window.Rules.formatSlotLabel(r, r.time || "");
      return {
        v: i ? "" : ctx.withDay && r.dayLabel ? r.dayLabel + " · " + t : t,
        style: grp.merged,
      };
    }
    if (col.id === "name") {
      return { v: m.name ? m.name + (m.leader ? LEADER_MARK : "") : "", style: rowPair[0] };
    }
    if (col.id === "title") return titleCell(r, i, grp);
    if (col.id === "status") return { v: i ? "" : r.status || "", style: grp.merged };
    return contactCell(col.id, Object.assign({ rowPair }, ctx));
  }

  /**
   * Builds the styled `"Marks"` worksheet for graded bookings.
   * @param {!Object} doc Print document.
   * @param {!Object} kit Shared sheet builders (`sheetBase`, `bannerTitle`, `addMerges`, `STY`).
   * @return {?Object} Worksheet descriptor, or null when no graded bookings exist.
   */
  function build(doc, kit) {
    var graded = doc.items.filter(
      (r) => r.mark?.members?.length && r.mark.enabled !== false && r.mark.criteria?.length,
    );
    if (!graded.length) return null;
    var cols = marksCols(doc, graded[0].mark);
    var mergedIdx = cols.map((c, idx) => (c.merged ? idx : -1)).filter((x) => x >= 0);
    var withDay = new Set(graded.map((r) => r.dayId)).size > 1;
    var base = kit.sheetBase(
      kit.bannerTitle(doc, "Marks"),
      cols.map((c) => c.label),
    );
    graded.forEach((r, g) => {
      var grp = kit.STY.groups[g % 2];
      var startRow = base.rows.length + 1;
      r.mark.members.forEach((m, i) => {
        base.rows.push(cols.map((col) => marksCell(col, { r, m, i, grp, withDay })));
      });
      kit.addMerges(base.merges, mergedIdx, startRow, r.mark.members.length);
    });
    return {
      name: "Marks",
      rows: base.rows,
      merges: base.merges,
      heights: base.heights,
      widthFromRow: 2,
      freezeRow: HEADER_ROW,
      landscape: graded[0].mark.criteria.length >= WIDE_CRIT || cols.length >= WIDE_COLS,
    };
  }

  App.exportXlsxMarks = { build };
})(window.App);
