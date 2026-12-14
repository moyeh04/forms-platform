/**
 * Formatted client-side Excel (`.xlsx`) exporter (`App.exportXlsx`) for both
 * Admin and Viewer. Converts `App.printSheet` documents into styled workbooks
 * with alternating sage/parchment team colors, deep-teal header, merged cells,
 * formula neutralization, and strict viewer hidden-column privacy.
 */
(function (App) {
  "use strict";

  var ui = App.ui;
  var XS = App.xlsxStyles;
  var STY = XS.STY;
  var REVOKE_MS = 2000;
  var WIDE_COLS = 7;
  var ROW_HT = { title: 28, spacer: 8, head: 28 };
  var HEADER_ROW = 3;
  var LEADER_MARK = "  ★";
  var CENTER_COLS = ["team", "num", "day", "time", "code", "section", "level", "phone", "status"];
  var TEAM_MEMBER_COLS = [
    ["name", "Name"],
    ["section", "Section"],
    ["code", "Code"],
    ["phone", "Phone"],
    ["email", "Email"],
    ["level", "Level"],
  ];
  var REVIEW_WORD = { pending: "Pending", approved: "Approved", rejected: "Rejected" };

  /**
   * Creates the banner, spacer, and header rows for a worksheet.
   * @param {string} title Banner title.
   * @param {!Array<string>} headers Column headers.
   * @return {!Object} Initialized `{rows, merges, heights}`.
   */
  function sheetBase(title, headers) {
    var last = XS.colLetter(Math.max(0, headers.length - 1));
    var titleRow = headers.map((_, i) => (i === 0 ? { v: title, style: STY.title } : ""));
    var headRow = headers.map((label) => ({ v: label, style: STY.head }));
    return {
      rows: [titleRow, [], headRow],
      merges: headers.length > 1 ? ["A1:" + last + "1"] : [],
      heights: { 0: ROW_HT.title, 1: ROW_HT.spacer, 2: ROW_HT.head },
    };
  }

  /**
   * Formats a sheet banner title using form title, metadata, and suffix.
   * @param {!Object} doc Print document.
   * @param {string} suffix Trailing section label.
   * @return {string} Formatted title.
   */
  function bannerTitle(doc, suffix) {
    var meta = window.FormMetadata ? window.FormMetadata.display(doc.form).map((x) => x.value) : [];
    return [doc.form.title].concat(meta, [suffix]).filter(Boolean).join(" - ");
  }

  /**
   * Adds vertical merge references for a multi-row block.
   * @param {!Array<string>} merges Merge list mutated in place.
   * @param {!Array<number>} colIndexes 0-based column indexes to merge.
   * @param {number} startRow 1-based start row.
   * @param {number} count Number of rows in the block.
   */
  function addMerges(merges, colIndexes, startRow, count) {
    if (count <= 1) return;
    var endRow = startRow + count - 1;
    colIndexes.forEach((ci) => {
      var col = XS.colLetter(ci);
      merges.push(col + startRow + ":" + col + endRow);
    });
  }

  /**
   * Formats a merged team title or link cell on the first row of a team block.
   * @param {string} id `'title'` or `'link'`.
   * @param {!Object} ctx Row context (`g`, `i`, `grp`, `href`).
   * @return {!Object} Cell `{v, style, link?}`.
   */
  function teamMetaCell(id, ctx) {
    if (ctx.i) return { v: "", style: ctx.grp.merged };
    var lbl =
      id === "title" ? ctx.g.title || (ctx.href ? "Open link" : "—") : ctx.href ? "Open" : "—";
    return { v: lbl, style: ctx.href ? ctx.grp.link : ctx.grp.merged, link: ctx.href || undefined };
  }

  /**
   * Formats one member cell for the team list worksheet.
   * @param {string} id Column id.
   * @param {!Object} ctx Row context (`g`, `m`, `i`, `grp`, `href`).
   * @return {!Object} Cell `{v, style, link?}`.
   */
  function teamCell(id, ctx) {
    var [g, m, i, grp] = [ctx.g, ctx.m, ctx.i, ctx.grp];
    var pair = i % 2 ? grp.even : grp.odd;
    if (id === "team") return { v: i ? "" : g.number || g.ref || "", style: grp.merged };
    if (id === "title" || id === "link") return teamMetaCell(id, ctx);
    if (id === "name") {
      return { v: m.name ? m.name + (m.leader ? LEADER_MARK : "") : "", style: pair[0] };
    }
    return { v: m[id] || "", style: pair[CENTER_COLS.includes(id) ? 1 : 0] };
  }

  /**
   * Builds the styled `"Team list"` worksheet for team/task forms.
   * @param {!Object} doc Print document.
   * @return {!Object} Worksheet descriptor.
   */
  function buildTeamSheet(doc) {
    var allowed = (doc.columns || []).map((c) => c.id);
    var sel =
      Array.isArray(doc.selectedColumns) && doc.selectedColumns.length ? doc.selectedColumns : null;
    var showTeam = !sel || !allowed.includes("team") || sel.includes("team");
    var showTitle = (!sel || sel.includes("title")) && allowed.includes("title");
    var showLink = (!sel || sel.includes("link")) && allowed.includes("link");
    var memberCols = TEAM_MEMBER_COLS.filter(
      (c) => allowed.includes(c[0]) && (!sel || sel.includes(c[0])),
    );
    var tailCols = showTitle ? [["title", "Project"]] : showLink ? [["link", "Link"]] : [];
    var cols = (showTeam ? [["team", "Team"]] : []).concat(memberCols, tailCols);
    var mergedIds = ["team", "title", "link"];
    var mergedIdx = cols
      .map((c, idx) => (mergedIds.includes(c[0]) ? idx : -1))
      .filter((x) => x >= 0);
    var base = sheetBase(
      bannerTitle(doc, doc.viewText || "Team list"),
      cols.map((c) => c[1]),
    );
    doc.items.forEach((g, idx) => {
      var grp = STY.groups[idx % 2];
      var startRow = base.rows.length + 1;
      var members = g.members?.length ? g.members : [{}];
      var href = showLink && g.link ? ui.safeHref(g.link) : "";
      members.forEach((m, i) =>
        base.rows.push(cols.map((c) => teamCell(c[0], { g, m, i, grp, href }))),
      );
      addMerges(base.merges, mergedIdx, startRow, members.length);
    });
    var name = doc.viewText === "Not booked" ? "Not booked" : "Team list";
    var meta = {
      name,
      widthFromRow: 2,
      freezeRow: HEADER_ROW,
      landscape: cols.length >= WIDE_COLS,
    };
    return Object.assign(meta, base);
  }

  /**
   * Formats a clickable link cell or plain fallback for flat sheets.
   * @param {*} rawUrl Candidate URL.
   * @param {string} label Display text when linked or plain.
   * @param {{cell: !Array<number>, link: number}} tone Stripe style indices.
   * @return {!Object} Cell `{v, style, link?}`.
   */
  function linkCell(rawUrl, label, tone) {
    var href = rawUrl ? ui.safeHref(rawUrl) : "";
    return {
      v: label || (href ? "Open link" : ""),
      style: href ? tone.link : tone.cell[0],
      link: href || undefined,
    };
  }

  /**
   * Formats one flat-row cell for booking overviews or WhatsApp registrations.
   * @param {string} id Column id.
   * @param {!Object} r Row record.
   * @param {?Array<!Object>} steps Optional review steps.
   * @param {{cell: !Array<number>, link: number}} tone Stripe style indices.
   * @return {!Object} Cell `{v, style, link?}`.
   */
  function flatCell(id, r, steps, tone) {
    if (id === "day") {
      return { v: r.dayLabel + (r.date ? " (" + r.date + ")" : ""), style: tone.cell[1] };
    }
    if (id === "time") {
      return { v: window.Rules.formatSlotLabel(r, r.time || ""), style: tone.cell[1] };
    }
    if (id === "title") return linkCell(r.titleLink, r.title || "", tone);
    if (id === "link") {
      return linkCell(r.link, ui.safeHref(r.link) ? "Open link" : r.link || "", tone);
    }
    if (id === "review" && steps) {
      var txt = steps
        .map((st) => st.label.en + ": " + (REVIEW_WORD[r.review?.[st.id] || "pending"] || ""))
        .join(" · ");
      return { v: txt, style: tone.cell[0] };
    }
    var val = r[id] == null ? "" : String(r[id]);
    return { v: val, style: tone.cell[CENTER_COLS.includes(id) ? 1 : 0] };
  }

  /**
   * Builds a flat bookings overview or registrations worksheet.
   * @param {!Object} doc Print document.
   * @param {string} name Sheet tab name.
   * @return {!Object} Worksheet descriptor.
   */
  function buildFlatSheet(doc, name) {
    var all = (doc.columns || []).filter((c) => c.id !== "mark").map((c) => [c.id, c.label]);
    var sel =
      Array.isArray(doc.selectedColumns) && doc.selectedColumns.length ? doc.selectedColumns : null;
    var pairs = sel ? all.filter((c) => sel.includes(c[0])) : all;
    if (!pairs.length) pairs = all;
    var multiDay = doc.kind === "reservation" && new Set(doc.items.map((r) => r.dayId)).size > 1;
    var cols = (multiDay ? [["day", "Day"]] : []).concat(pairs);
    var base = sheetBase(
      bannerTitle(doc, doc.viewText || name),
      cols.map((c) => c[1]),
    );
    var [dayIdx, prevDay, dayRow] = [-1, null, 0];
    doc.items.forEach((r, idx) => {
      var tone = STY.stripe[idx % 2];
      if (multiDay) {
        if (r.dayId !== prevDay) {
          dayIdx += 1;
          prevDay = r.dayId;
          dayRow = 0;
        }
        var grp = STY.groups[dayIdx % 2];
        tone = { cell: dayRow % 2 ? grp.even : grp.odd, link: grp.rowLink[dayRow % 2] };
        dayRow += 1;
      }
      base.rows.push(cols.map((c) => flatCell(c[0], r, doc.steps || null, tone)));
    });
    return Object.assign(
      { name, widthFromRow: 2, freezeRow: HEADER_ROW, landscape: cols.length >= WIDE_COLS },
      base,
    );
  }

  /**
   * Builds the worksheets, filename, and `.xlsx` bytes for a print document.
   * @param {!Object} doc Print document.
   * @return {{filename: string, sheets: !Array<!Object>, bytes: !Uint8Array}} Workbook result.
   */
  function buildWorkbook(doc) {
    var sheets = [];
    var slug = (doc.form && doc.form.slug) || "export";
    var suffix = "export";
    var kit = { sheetBase, bannerTitle, addMerges, STY };
    if (doc.kind === "team") {
      sheets.push(buildTeamSheet(doc));
      suffix = "teams";
    } else if (doc.kind === "reservation") {
      var allowed = (doc.columns || []).map((c) => c.id);
      var sel =
        Array.isArray(doc.selectedColumns) && doc.selectedColumns.length
          ? doc.selectedColumns
          : null;
      var wantMarks =
        !!doc.showMarks &&
        allowed.includes("mark") &&
        (!sel || sel.includes("mark") || sel.includes("marks"));
      var marksSheet = wantMarks ? App.exportXlsxMarks.build(doc, kit) : null;
      if (marksSheet) {
        sheets.push(marksSheet);
        suffix = "marks";
      }
      if (!marksSheet || doc.includeOverview === true) {
        sheets.push(buildFlatSheet(doc, "Bookings"));
        suffix = marksSheet ? "marks-and-bookings" : "bookings";
      }
    } else {
      sheets.push(buildFlatSheet(doc, "Registrations"));
      suffix = "registrations";
    }
    return {
      filename: slug + "-" + suffix + ".xlsx",
      sheets,
      bytes: App.xlsxWriter.buildBytes(sheets, XS.STYLES, XS.PALETTE.grid),
    };
  }

  /**
   * Builds and downloads the formatted `.xlsx` workbook for `doc`.
   * @param {?Object} doc Print document.
   * @return {boolean} True when download started.
   */
  function download(doc) {
    if (!doc || !doc.items?.length) return (ui.toast("Nothing to export.", "err"), false);
    try {
      var wb = buildWorkbook(doc);
      var mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
      var url = URL.createObjectURL(new Blob([wb.bytes], { type: mime }));
      var a = ui.h("a", { href: url, download: wb.filename });
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), REVOKE_MS);
      return true;
    } catch {
      return (ui.toast("Could not make the Excel file here.", "err"), false);
    }
  }

  App.exportXlsx = { buildWorkbook, download, STYLES: XS.STYLES, PALETTE: XS.PALETTE };
})(window.App);
