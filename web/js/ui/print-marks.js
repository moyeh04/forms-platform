/**
 * Printed marks table for booking forms. Supports both the legacy Team +
 * Individual rubric and dynamic custom criteria, keeps crisp `tr.first`
 * dividers, places leader stars outside `<bdi>`, and omits hidden columns.
 */
(function (App) {
  "use strict";

  var h = App.ui.h;
  var PS = App.printSheet;
  var WIDE_CRITERIA = 4;
  var LEGACY_CRITERIA = 2;

  /**
   * Draws one right-aligned numeric score cell.
   * @param {string} text Formatted score string.
   * @return {!Element} Table cell.
   */
  function numCell(text) {
    return h("td", { class: "num-mark" }, text);
  }

  /**
   * Resolves marks table columns and criteria layout from sample mark metadata.
   * @param {!Object} scale Sample booking mark view.
   * @param {!Array<string>} ids Visible column ids.
   * @return {!Object} Marks layout descriptor.
   */
  function markSpec(scale, ids) {
    var show = {
      name: ids.includes("name"),
      code: ids.includes("code"),
      title: ids.includes("title"),
    };
    var cols = [["time", "Time"]];
    if (show.name) cols.push(["name", "Member"]);
    if (show.code) cols.push(["code", "Code"]);
    var list = Array.isArray(scale.criteria) && scale.criteria.length ? scale.criteria : null;
    var teamC = list ? list.filter((c) => c.scope === MarkScope.TEAM) : [];
    var indC = list ? list.filter((c) => c.scope !== MarkScope.TEAM) : [];
    if (list) {
      teamC.concat(indC).forEach((c) => cols.push(["c-" + c.id, c.name + " / " + c.max]));
      var sum = list.reduce((a, c) => a + (Number(c.max) || 0), 0);
      cols.push(["total", "Total / " + (scale.grandMax ?? scale.totalMax ?? sum)]);
    } else {
      cols.push(
        ["team", "Team / " + scale.teamMax],
        ["own", "Individual / " + scale.individualMax],
        ["total", "Total / " + (scale.teamMax + scale.individualMax)],
      );
    }
    if (show.title) cols.push(["title", "Project"]);
    return { cols, show, teamC, indC, legacy: !list, count: list ? list.length : LEGACY_CRITERIA };
  }

  /**
   * Builds one member row of the printed marks table.
   * @param {!Object} sp Marks layout descriptor.
   * @param {!Object} r Booking row.
   * @param {!Object} m Member mark row.
   * @param {number} i Member index inside the team.
   * @return {!Element} Table row.
   */
  function marksRow(sp, r, m, i) {
    var word = App.marks.word;
    var tds = [i ? h("td") : PS.cell("time", r.time, r)];
    if (sp.show.name) tds.push(PS.nameCell(m, " ★"));
    if (sp.show.code) tds.push(PS.cell("code", m.code));
    if (sp.legacy) {
      tds.push(numCell(i ? "" : word(r.mark.team)), numCell(word(m.mark)));
    } else {
      var tMap =
        (r.mark.team && typeof r.mark.team === "object" ? r.mark.team : null) ||
        r.mark.teamValues ||
        r.mark.values ||
        r.mark.scores ||
        {};
      var mMap = m.values || m.marks || m.scores || {};
      sp.teamC.forEach((c) => tds.push(numCell(i ? "" : word(tMap[c.id]))));
      sp.indC.forEach((c) => tds.push(numCell(word(mMap[c.id]))));
    }
    tds.push(numCell(word(m.total)));
    if (sp.show.title) tds.push(i ? h("td") : PS.cell("title", r.title, r));
    return h("tr", { class: i ? null : "first" }, tds);
  }

  /**
   * Builds the marks table for one day of bookings, honoring hidden columns.
   * @param {!Array<!Object>} rows Day booking rows.
   * @param {!Array<string>} ids Visible column ids.
   * @return {{node: ?Element, wide: boolean}} Table and orientation hint.
   */
  PS.marksTable = function (rows, ids) {
    var graded = rows.filter((r) => r.mark?.members && r.mark.enabled !== false);
    if (!graded.length) return { node: null, wide: false };
    var first = graded[0].mark;
    if (Array.isArray(first.criteria) && !first.criteria.length) return { node: null, wide: false };
    var sp = markSpec(first, ids);
    var bodies = graded.map((r) =>
      h(
        "tbody",
        { class: "keep" },
        r.mark.members.map((m, i) => marksRow(sp, r, m, i)),
      ),
    );
    return {
      node: h("table", { class: "print-table marks-print" }, PS.head(sp.cols), bodies),
      wide: sp.count >= WIDE_CRITERIA || sp.cols.length >= PS.WIDE_COLS,
    };
  };
})(window.App);
