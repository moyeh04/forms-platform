/**
 * Column specs, allowlist filtering, layout compilation, auto-measured pixel
 * widths, and shared member-profile readers for Google Sheets print tabs.
 */

var PrintColumns = (function () {
  /** Named column width tiers `{min, max}` in pixels (`n`arrow, `c`ode, `m`edium, `w`ide). */
  var TIERS_ = {
    n: { min: 64, max: 96 },
    c: { min: 95, max: 165 },
    m: { min: 135, max: 230 },
    w: { min: 170, max: 320 },
  };

  /** Shared column definitions `[label, tier, flags]` (`c`=center, `m`=merged). */
  var COL_SPECS_ = {
    number: ["No.", "n", "c"],
    day: ["Day", "m", "c"],
    team: ["Team", "n", "mc"],
    time: ["Time", "m", "c"],
    name: ["Team member name", "w", ""],
    code: ["Code", "c", "c"],
    section: ["Section", "c", "c"],
    level: ["Level", "c", "c"],
    phone: ["Phone", "m", "c"],
    email: ["Email", "w", ""],
    title: ["Project", "w", ""],
    link: ["Link", "n", "mc"],
    project: ["Project", "w", "mc"],
    members: ["Teammates", "w", ""],
    marks: ["Marks", "m", "c"],
    status: ["Status", "c", "c"],
    signature: ["Signature", "m", ""],
  };

  var BODY_CHAR_PX_ = 8.4;
  var HEAD_CHAR_PX_ = 9.2;
  var WIDE_CHAR_FACTOR_ = 1.15;
  var CELL_PAD_PX_ = 26;
  var ASCII_END_ = 127;
  var LEADER_MARK_ = "  ★";
  var HYPERLINK_LABEL_RE_ = /^=HYPERLINK\("[^"]*(?:""[^"]*)*","((?:[^"]|"")*)"\)$/i;

  /**
   * Builds a column descriptor from `COL_SPECS_` with optional overrides.
   *
   * @param {string} id Column id.
   * @param {!Object=} extra Optional overrides (`label`, `merged`, `center`).
   * @return {!Object} Column descriptor.
   */
  function spec(id, extra) {
    var raw = COL_SPECS_[id];
    var tier = TIERS_[raw[1]];
    var flags = raw[2];
    return Object.assign(
      {
        id,
        label: raw[0],
        min: tier.min,
        max: tier.max,
        center: flags.indexOf("c") !== -1,
        merged: flags.indexOf("m") !== -1,
      },
      extra || {},
    );
  }

  /**
   * Sanitizes a requested column list against an allowlist in canonical order.
   *
   * @param {*} requested Raw requested column ids.
   * @param {!Array<string>} allowed Allowed ids in canonical order.
   * @param {!Array<string>} fallback Default ids when omitted or empty.
   * @param {!Object<string, string>=} aliases Optional id alias map.
   * @return {!Array<string>} Sanitized column ids.
   */
  function pickColumns(requested, allowed, fallback, aliases) {
    if (!Array.isArray(requested) || !requested.length) return fallback.slice();
    var want = Object.create(null);
    requested.forEach(function (raw) {
      var k = String(raw || "").trim();
      if (aliases && Object.prototype.hasOwnProperty.call(aliases, k)) k = aliases[k];
      if (k) want[k] = true;
    });
    var picked = allowed.filter((id) => !!want[id]);
    return picked.length ? picked : fallback.slice();
  }

  /**
   * Compiles column descriptors into headers, width specs, merge indices,
   * contiguous center-alignment runs, link/name positions, and orientation.
   *
   * @param {!Array<!Object>} cols Column descriptors.
   * @param {{linkId: (string|undefined), landscape: (boolean|undefined)}=} opts Options.
   * @return {!Object} Compiled layout descriptor.
   */
  function compileCols(cols, opts) {
    var o = opts || {};
    var [mergedCols, centerRuns, linkCol, nameCol] = [[], [], 0, 0];
    cols.forEach(function (col, idx) {
      var pos = idx + 1;
      if (col.merged) mergedCols.push(pos);
      else if (col.center) {
        var last = centerRuns[centerRuns.length - 1];
        if (last && last.from + last.count === pos) last.count += 1;
        else centerRuns.push({ from: pos, count: 1 });
      }
      if (o.linkId && col.id === o.linkId) linkCol = pos;
      if (col.id === "name") nameCol = pos;
    });
    return {
      cols,
      headers: cols.map((c) => c.label),
      specs: cols.map((c) => ({ min: c.min, max: c.max })),
      count: cols.length,
      mergedCols,
      centerRuns,
      linkCol,
      nameCol,
      landscape: !!o.landscape,
    };
  }

  /**
   * Measures the widest line of `val`, weighting non-ASCII glyphs wider.
   *
   * @param {*} val Raw cell or display value.
   * @return {number} Weighted character count of the widest line.
   */
  function lineWeight_(val) {
    var s = val == null ? "" : String(val);
    var m = HYPERLINK_LABEL_RE_.exec(s);
    var text = m ? m[1].replace(/""/g, '"') : s;
    var best = 0;
    text.split("\n").forEach(function (line) {
      var w = 0;
      for (var i = 0; i < line.length; i++) {
        w += line.charCodeAt(i) > ASCII_END_ ? WIDE_CHAR_FACTOR_ : 1;
      }
      if (w > best) best = w;
    });
    return best;
  }

  /**
   * Computes pixel widths for each column from headers and data, clamped to `[min, max]`.
   *
   * @param {!Array<string>} headers Column header texts.
   * @param {!Array<!Array<*>>} rows Display cell grid.
   * @param {!Array<{min: number, max: number}>=} specs Width bounds.
   * @return {!Array<number>} Pixel widths in column order.
   */
  function autoWidths(headers, rows, specs) {
    return headers.map(function (head, c) {
      var sp = (specs && specs[c]) || TIERS_.n;
      var best = lineWeight_(head) * HEAD_CHAR_PX_ + CELL_PAD_PX_;
      (rows || []).forEach(function (row) {
        var px = lineWeight_(row[c]) * BODY_CHAR_PX_ + CELL_PAD_PX_;
        if (px > best) best = px;
      });
      return Math.ceil(Math.max(sp.min, Math.min(sp.max, best)));
    });
  }

  /**
   * Reads a shared member profile cell with optional fallback record.
   *
   * @param {string} id Column id.
   * @param {!Object} ctx Context (`i`, `m`, `fallback`).
   * @return {*} Cell display value.
   */
  function memberCell(id, ctx) {
    var m = ctx.m;
    var fb = ctx.fallback || {};
    if (id === "name") return ctx.i + 1 + ".  " + m.name + (m.leader ? LEADER_MARK_ : "");
    if (id === "code") return m.code || "";
    var useFb =
      id === "section" || id === "level" || (m.leader && (id === "phone" || id === "email"));
    return m[id] || (useFb ? fb[id] : "") || "";
  }

  return { spec, pickColumns, compileCols, autoWidths, memberCell };
})();
