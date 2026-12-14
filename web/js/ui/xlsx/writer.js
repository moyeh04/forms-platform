/**
 * Client-side OOXML `.xlsx` serializer (`App.xlsxWriter`): writes styled
 * workbooks with merged cells, auto-fitted column widths, frozen headers,
 * A4 page setup, and external HTTP(S) hyperlinks.
 */
(function (App) {
  "use strict";

  var XS = App.xlsxStyles;
  var NS = {
    main: "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
    rel: "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    rels: "http://schemas.openxmlformats.org/package/2006/relationships",
    types: "http://schemas.openxmlformats.org/package/2006/content-types",
  };
  var PART_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.";
  var RELS_MIME = "application/vnd.openxmlformats-package.relationships+xml";
  var SHEET = {
    maxName: 31,
    firstSuffix: 2,
    rowHt: 22,
    a4: 9,
    minW: 8,
    maxW: 56,
    wideFactor: 1.25,
    pad: 4,
    asciiEnd: 127,
    marginSide: 0.4,
    marginVert: 0.5,
    marginHead: 0.3,
  };
  var BAD_SHEET_RE = /[:\\/?*[\]]/g;

  /**
   * Writes a `<Relationship>` entry.
   * @param {number} id 1-based relationship index.
   * @param {string} kind Relationship type suffix.
   * @param {string} target Target path or URL.
   * @param {boolean=} ext True for external hyperlink targets.
   * @return {string} Serialized Relationship tag.
   */
  function relTag(id, kind, target, ext) {
    return XS.el("Relationship", {
      Id: "rId" + id,
      Type: NS.rel + "/" + kind,
      Target: target,
      TargetMode: ext ? "External" : undefined,
    });
  }

  /**
   * Computes fitted character widths per column across non-banner rows.
   * @param {!Object} sheet Worksheet descriptor.
   * @return {!Array<number>} Column widths in Excel character units.
   */
  function fitWidths(sheet) {
    var widths = [];
    var skip = sheet.widthFromRow || 0;
    (sheet.rows || []).forEach((row, r) => {
      if (r < skip) return;
      row.forEach((cell, c) => {
        var raw = cell != null && typeof cell === "object" ? cell.v : cell;
        var best = 0;
        String(raw == null ? "" : raw)
          .split("\n")
          .forEach((line) => {
            var w = 0;
            for (var i = 0; i < line.length; i++) {
              w += line.charCodeAt(i) > SHEET.asciiEnd ? SHEET.wideFactor : 1;
            }
            if (w > best) best = w;
          });
        var fit = Math.ceil(best) + SHEET.pad;
        widths[c] = Math.max(widths[c] || SHEET.minW, Math.min(SHEET.maxW, fit));
      });
    });
    return widths;
  }

  /**
   * Serializes one cell and collects any safe external HTTP(S) hyperlink.
   * @param {*} cell Scalar value or `{v, style, link}`.
   * @param {string} ref A1 cell reference.
   * @param {!Array<!Object>} links Hyperlink collector.
   * @return {string} `<c>` XML or empty string.
   */
  function cellXml(cell, ref, links) {
    if (cell == null || cell === "") return "";
    var o = typeof cell === "object" ? cell : { v: cell };
    var safeLink = o.link ? App.ui.safeHref(o.link) : "";
    if (safeLink) links.push({ ref, target: safeLink });
    var attrs = { r: ref, s: o.style || undefined };
    if (o.v == null || o.v === "") return XS.el("c", attrs);
    if (typeof o.v === "number" && Number.isFinite(o.v)) {
      return XS.el("c", attrs, XS.el("v", null, String(o.v)));
    }
    attrs.t = "inlineStr";
    var t = XS.el("t", { "xml:space": "preserve" }, XS.xmlEsc(XS.safeText(o.v)));
    return XS.el("c", attrs, XS.el("is", null, t));
  }

  /**
   * Builds worksheet header/footer setup XML around grid data.
   * @param {!Object} sheet Worksheet descriptor.
   * @return {{head: string, tail: string}} Leading and trailing setup XML.
   */
  function sheetSetup(sheet) {
    var y = sheet.freezeRow || 1;
    var pane = XS.el("pane", {
      ySplit: y,
      topLeftCell: "A" + (y + 1),
      activePane: "bottomLeft",
      state: "frozen",
    });
    var margins = {
      left: SHEET.marginSide,
      right: SHEET.marginSide,
      top: SHEET.marginVert,
      bottom: SHEET.marginVert,
      header: SHEET.marginHead,
      footer: SHEET.marginHead,
    };
    return {
      head:
        XS.el("sheetPr", null, XS.el("pageSetUpPr", { fitToPage: 1 })) +
        XS.el("sheetViews", null, XS.el("sheetView", { workbookViewId: 0 }, pane)) +
        XS.el("sheetFormatPr", { defaultRowHeight: SHEET.rowHt }),
      tail:
        XS.el("pageMargins", margins) +
        XS.el("pageSetup", {
          paperSize: SHEET.a4,
          orientation: sheet.landscape ? "landscape" : "portrait",
          fitToWidth: 1,
          fitToHeight: 0,
        }),
    };
  }

  /**
   * Builds one worksheet XML and optional hyperlink `.rels` XML.
   * @param {!Object} sheet Sheet `{name, rows, merges, heights, freezeRow, landscape}`.
   * @return {{xml: string, rels: string}} Serialized sheet XML and rels.
   */
  function sheetXml(sheet) {
    var links = [];
    var rowXml = (sheet.rows || [])
      .map((row, r) => {
        var cells = row.map((c, ci) => cellXml(c, XS.colLetter(ci) + (r + 1), links)).join("");
        var ht = sheet.heights?.[r] || SHEET.rowHt;
        return XS.el("row", { r: r + 1, ht, customHeight: 1 }, cells);
      })
      .join("");
    var cols = (sheet.widths || fitWidths(sheet))
      .map((w, i) => XS.el("col", { min: i + 1, max: i + 1, width: w, customWidth: 1 }))
      .join("");
    var merges = (sheet.merges || []).map((m) => XS.el("mergeCell", { ref: m }));
    var setup = sheetSetup(sheet);
    var hLinks = links.map((l, i) => XS.el("hyperlink", { ref: l.ref, "r:id": "rId" + (i + 1) }));
    var body =
      setup.head +
      (cols ? XS.el("cols", null, cols) : "") +
      XS.el("sheetData", null, rowXml) +
      (merges.length ? XS.el("mergeCells", { count: merges.length }, merges.join("")) : "") +
      (hLinks.length ? XS.el("hyperlinks", null, hLinks.join("")) : "") +
      setup.tail;
    var rTags = links.map((l, i) => relTag(i + 1, "hyperlink", XS.xmlEsc(l.target), true)).join("");
    return {
      xml: XS.XML_DECL + XS.el("worksheet", { xmlns: NS.main, "xmlns:r": NS.rel }, body),
      rels: rTags ? XS.XML_DECL + XS.el("Relationships", { xmlns: NS.rels }, rTags) : "",
    };
  }

  /**
   * Builds unique Excel-safe worksheet tab names (<= 31 chars, no illegal chars,
   * no leading/trailing apostrophes, case-insensitive deduplication).
   * @param {!Array<!Object>} sheets Worksheet descriptors.
   * @return {!Array<string>} Sanitized unique tab names.
   */
  function sheetNames(sheets) {
    var used = Object.create(null);
    return sheets.map((s, idx) => {
      var raw = XS.stripBadXml(s.name || "Sheet" + (idx + 1))
        .replace(BAD_SHEET_RE, "-")
        .trim()
        .replace(/^'+|'+$/g, "")
        .trim();
      var base = (raw || "Sheet" + (idx + 1)).slice(0, SHEET.maxName).replace(/'+$/g, "");
      if (!base) base = "Sheet" + (idx + 1);
      var cand = base;
      var n = SHEET.firstSuffix;
      while (used[cand.toLowerCase()]) {
        var suffix = "_" + n++;
        cand = base.slice(0, SHEET.maxName - suffix.length).replace(/'+$/g, "") + suffix;
      }
      used[cand.toLowerCase()] = true;
      return cand;
    });
  }

  /**
   * Builds `[Content_Types].xml` for `count` worksheets.
   * @param {number} count Number of worksheets.
   * @return {string} Content types XML.
   */
  function contentTypesXml(count) {
    var parts = [
      XS.el("Default", { Extension: "rels", ContentType: RELS_MIME }),
      XS.el("Default", { Extension: "xml", ContentType: "application/xml" }),
      XS.el("Override", {
        PartName: "/xl/workbook.xml",
        ContentType: PART_MIME + "sheet.main+xml",
      }),
      XS.el("Override", { PartName: "/xl/styles.xml", ContentType: PART_MIME + "styles+xml" }),
    ];
    for (var i = 1; i <= count; i++) {
      parts.push(
        XS.el("Override", {
          PartName: "/xl/worksheets/sheet" + i + ".xml",
          ContentType: PART_MIME + "worksheet+xml",
        }),
      );
    }
    return XS.XML_DECL + XS.el("Types", { xmlns: NS.types }, parts.join(""));
  }

  /**
   * Builds a complete `.xlsx` workbook as a `Uint8Array`.
   * @param {!Array<!Object>} sheets Worksheet descriptors.
   * @param {!Array<!Object>} styles Style descriptors.
   * @param {string=} gridHex 6-digit hex border colour (default `'C4CCC9'`).
   * @return {!Uint8Array} Valid `.xlsx` file bytes.
   */
  function buildBytes(sheets, styles, gridHex) {
    var names = sheetNames(sheets);
    var shTags = names
      .map((n, i) =>
        XS.el("sheet", { name: XS.xmlEsc(n), sheetId: i + 1, "r:id": "rId" + (i + 1) }),
      )
      .join("");
    var wbRels = names
      .map((_, i) => relTag(i + 1, "worksheet", "worksheets/sheet" + (i + 1) + ".xml"))
      .concat([relTag(names.length + 1, "styles", "styles.xml")])
      .join("");
    var rootRel = relTag(1, "officeDocument", "xl/workbook.xml");
    var files = [
      { path: "[Content_Types].xml", text: contentTypesXml(names.length) },
      {
        path: "_rels/.rels",
        text: XS.XML_DECL + XS.el("Relationships", { xmlns: NS.rels }, rootRel),
      },
      {
        path: "xl/workbook.xml",
        text:
          XS.XML_DECL +
          XS.el("workbook", { xmlns: NS.main, "xmlns:r": NS.rel }, XS.el("sheets", null, shTags)),
      },
      {
        path: "xl/_rels/workbook.xml.rels",
        text: XS.XML_DECL + XS.el("Relationships", { xmlns: NS.rels }, wbRels),
      },
      { path: "xl/styles.xml", text: XS.write(styles || [], gridHex || "C4CCC9") },
    ];
    sheets.forEach((s, i) => {
      var built = sheetXml(s);
      var file = "sheet" + (i + 1) + ".xml";
      files.push({ path: "xl/worksheets/" + file, text: built.xml });
      if (built.rels)
        files.push({ path: "xl/worksheets/_rels/" + file + ".rels", text: built.rels });
    });
    return App.xlsxZip.pack(files);
  }

  /**
   * Builds a `.xlsx` Blob ready for browser download.
   * @param {!Array<!Object>} sheets Worksheet descriptors.
   * @param {!Array<!Object>} styles Style descriptors.
   * @param {string=} gridHex Optional 6-digit hex grid colour.
   * @return {!Blob} Excel workbook Blob.
   */
  function buildBlob(sheets, styles, gridHex) {
    return new Blob([buildBytes(sheets, styles, gridHex)], { type: PART_MIME + "sheet" });
  }

  App.xlsxWriter = {
    buildBytes,
    buildBlob,
    sheetNames,
    colLetter: XS.colLetter,
    safeText: XS.safeText,
    xmlEsc: XS.xmlEsc,
  };
})(window.App);
