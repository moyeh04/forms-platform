/**
 * OOXML XML/style primitives and editorial print palette (`App.xlsxStyles`)
 * for client-side `.xlsx` exports: XML tag builder, escaping, formula
 * neutralization, column letters, `xl/styles.xml`, and color-matched style ids.
 */
(function (App) {
  "use strict";

  var XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  var NS_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  var FONT_PT = 11;
  var TITLE_PT = 14;
  var AUTO_COLOR = 64;
  var RTL_ORDER = 2;
  var ALPHABET = 26;
  var CHAR_A = 65;
  var SIDES = ["left", "right", "top", "bottom"];
  // oxlint-disable-next-line no-control-regex -- XML 1.0 forbids these control/nonchar code points
  var BAD_XML_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFFFE\uFFFF]/g;
  var SURROGATE_RE = /([\uD800-\uDBFF][\uDC00-\uDFFF])|[\uD800-\uDFFF]/g;
  var XML_ESC_RE = /[&<>"']/g;
  var XML_MAP = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };
  var FORMULA_RE = /^\s*[=+\-@]|^[\t\r]/;

  var PALETTE = {
    headBg: "2E5E58",
    headInk: "FFFFFF",
    ink: "000000",
    linkInk: "2E5E58",
    grid: "C4CCC9",
    aMerged: "DCEAE4",
    aOdd: "EEF5F1",
    aEven: "FFFFFF",
    bMerged: "EFE3C8",
    bOdd: "F9F3E5",
    bEven: "FFFFFF",
    stripeOdd: "FFFFFF",
    stripeEven: "F4F8F6",
  };
  var STYLES = [];

  /**
   * Registers one style descriptor and returns its 1-based Excel style index.
   * @param {!Object} spec Style descriptor.
   * @return {number} 1-based style index.
   */
  function addStyle(spec) {
    STYLES.push(spec);
    return STYLES.length;
  }

  /**
   * Registers cohesive alternating team-group styles (merged, link, rows, total).
   * @param {string} merged Merged cell hex fill.
   * @param {string} odd Odd member row hex fill.
   * @param {string} even Even member row hex fill.
   * @return {!Object} Style index table for one team group.
   */
  function groupStyle(merged, odd, even) {
    var ink = PALETTE.ink;
    return {
      merged: addStyle({ bold: true, color: ink, fill: merged, align: "center" }),
      link: addStyle({
        bold: true,
        underline: true,
        color: PALETTE.linkInk,
        fill: merged,
        align: "center",
      }),
      odd: [
        addStyle({ color: ink, fill: odd, align: "left" }),
        addStyle({ color: ink, fill: odd, align: "center" }),
      ],
      even: [
        addStyle({ color: ink, fill: even, align: "left" }),
        addStyle({ color: ink, fill: even, align: "center" }),
      ],
      total: [
        addStyle({ bold: true, color: ink, fill: odd, align: "center" }),
        addStyle({ bold: true, color: ink, fill: even, align: "center" }),
      ],
      rowLink: [
        addStyle({ underline: true, color: PALETTE.linkInk, fill: odd, align: "left" }),
        addStyle({ underline: true, color: PALETTE.linkInk, fill: even, align: "left" }),
      ],
    };
  }

  /**
   * Registers flat row stripe text and hyperlink styles.
   * @param {string} fill Row hex fill.
   * @return {{cell: !Array<number>, link: number}} Style indices.
   */
  function stripeStyle(fill) {
    return {
      cell: [
        addStyle({ color: PALETTE.ink, fill, align: "left" }),
        addStyle({ color: PALETTE.ink, fill, align: "center" }),
      ],
      link: addStyle({ underline: true, color: PALETTE.linkInk, fill, align: "left" }),
    };
  }

  var STY = {
    title: addStyle({
      bold: true,
      size: TITLE_PT,
      color: PALETTE.ink,
      align: "center",
      border: false,
    }),
    head: addStyle({ bold: true, color: PALETTE.headInk, fill: PALETTE.headBg, align: "center" }),
    groups: [
      groupStyle(PALETTE.aMerged, PALETTE.aOdd, PALETTE.aEven),
      groupStyle(PALETTE.bMerged, PALETTE.bOdd, PALETTE.bEven),
    ],
    stripe: [stripeStyle(PALETTE.stripeOdd), stripeStyle(PALETTE.stripeEven)],
  };

  /**
   * Strips forbidden XML 1.0 control characters, noncharacters, and unpaired
   * UTF-16 surrogates while preserving valid surrogate pairs.
   * @param {*} v Raw text.
   * @return {string} XML 1.0 safe text.
   */
  function stripBadXml(v) {
    return String(v == null ? "" : v)
      .replace(BAD_XML_RE, "")
      .replace(SURROGATE_RE, (_, pair) => pair || "");
  }

  /**
   * Escapes XML text and strips forbidden XML 1.0 characters.
   * @param {*} v Raw text.
   * @return {string} Safe XML text.
   */
  function xmlEsc(v) {
    return stripBadXml(v).replace(XML_ESC_RE, (ch) => XML_MAP[ch]);
  }

  /**
   * Neutralizes leading spreadsheet formula characters after stripping control
   * characters that could otherwise hide a formula prefix.
   * @param {*} v Raw text.
   * @return {string} Formula-safe string.
   */
  function safeText(v) {
    var s = stripBadXml(v);
    return FORMULA_RE.test(s) ? "'" + s : s;
  }

  /**
   * Converts a 0-based column index into an Excel column reference (`A`, `AA`).
   * @param {number} idx 0-based column index.
   * @return {string} Column letters.
   */
  function colLetter(idx) {
    var [n, out] = [idx + 1, ""];
    while (n > 0) {
      out = String.fromCharCode(CHAR_A + ((n - 1) % ALPHABET)) + out;
      n = Math.floor((n - 1) / ALPHABET);
    }
    return out;
  }

  /**
   * Serializes one XML tag with optional attributes and child body.
   * @param {string} tag Element name.
   * @param {?Object=} attrs Attributes map.
   * @param {*=} body Inner XML.
   * @return {string} Serialized tag.
   */
  function el(tag, attrs, body) {
    var open = "<" + tag;
    Object.keys(attrs || {}).forEach((k) => {
      if (attrs[k] !== undefined) open += " " + k + '="' + attrs[k] + '"';
    });
    return body === undefined ? open + "/>" : open + ">" + body + "</" + tag + ">";
  }

  /**
   * Appends one style's font, optional solid fill, and `<xf>` into `acc`.
   * @param {!Object} s Style descriptor.
   * @param {{fonts: !Array<string>, fills: !Array<string>, xfs: !Array<string>}} acc Target lists.
   */
  function appendStyle(s, acc) {
    var col = s.color ? el("color", { rgb: "FF" + s.color.toUpperCase() }) : "";
    acc.fonts.push(
      el(
        "font",
        null,
        (s.bold ? el("b") : "") +
          (s.underline ? el("u") : "") +
          el("sz", { val: s.size || FONT_PT }) +
          col +
          el("name", { val: "Calibri" }),
      ),
    );
    var fillId = 0;
    if (s.fill) {
      var pat =
        el("fgColor", { rgb: "FF" + s.fill.toUpperCase() }) +
        el("bgColor", { indexed: AUTO_COLOR });
      acc.fills.push(el("fill", null, el("patternFill", { patternType: "solid" }, pat)));
      fillId = acc.fills.length - 1;
    }
    var align = el("alignment", {
      horizontal: s.align || "left",
      vertical: "center",
      wrapText: s.wrap === false ? undefined : 1,
      readingOrder: s.rtl ? RTL_ORDER : undefined,
    });
    acc.xfs.push(
      el(
        "xf",
        {
          numFmtId: 0,
          fontId: acc.fonts.length - 1,
          fillId,
          borderId: s.border === false ? 0 : 1,
          xfId: 0,
          applyFont: 1,
          applyFill: 1,
          applyBorder: 1,
          applyAlignment: 1,
        },
        align,
      ),
    );
  }

  /**
   * Builds `xl/styles.xml` from style descriptors and a thin grid border hex.
   * @param {!Array<!Object>} styles Style descriptors.
   * @param {string} gridHex 6-digit hex border colour.
   * @return {string} Complete `styles.xml` string.
   */
  function write(styles, gridHex) {
    var rgb = "FF" + gridHex.toUpperCase();
    var plainB = el(
      "border",
      null,
      SIDES.concat("diagonal")
        .map((s) => el(s))
        .join(""),
    );
    var gridB = el(
      "border",
      null,
      SIDES.map((s) => el(s, { style: "thin" }, el("color", { rgb }))).join("") + el("diagonal"),
    );
    var acc = {
      fonts: [el("font", null, el("sz", { val: FONT_PT }) + el("name", { val: "Calibri" }))],
      fills: [
        el("fill", null, el("patternFill", { patternType: "none" })),
        el("fill", null, el("patternFill", { patternType: "gray125" })),
      ],
      xfs: [el("xf", { numFmtId: 0, fontId: 0, fillId: 0, borderId: 0, xfId: 0 })],
    };
    (styles || []).forEach((s) => appendStyle(s, acc));
    var parts = [
      el("fonts", { count: acc.fonts.length }, acc.fonts.join("")),
      el("fills", { count: acc.fills.length }, acc.fills.join("")),
      el("borders", { count: 2 }, plainB + gridB),
      el("cellStyleXfs", { count: 1 }, el("xf", { numFmtId: 0, fontId: 0, fillId: 0 })),
      el("cellXfs", { count: acc.xfs.length }, acc.xfs.join("")),
      el("cellStyles", { count: 1 }, el("cellStyle", { name: "Normal", xfId: 0, builtinId: 0 })),
    ];
    return XML_DECL + el("styleSheet", { xmlns: NS_MAIN }, parts.join(""));
  }

  App.xlsxStyles = {
    XML_DECL,
    PALETTE,
    STYLES,
    STY,
    stripBadXml,
    xmlEsc,
    safeText,
    colLetter,
    el,
    write,
  };
})(window.App);
