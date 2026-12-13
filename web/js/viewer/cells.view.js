/**
 * The cells of the instructor page tables: semantic column classes, Arabic
 * text isolated in `<bdi>`, tappable phones, clipped emails, and inline
 * project link icons.
 */
(function (App) {
  "use strict";

  var V = App.viewer;
  var ui = App.ui;
  var h = ui.h;

  /** The size of the link icon beside a project title. */
  var LINK_ICON = 15;

  /**
   * Formats a comma-separated teammate list with each name isolated in `<bdi>`.
   *
   * @param {*} raw Comma-separated member names.
   * @return {!Array<*>} Isolated DOM nodes, or empty array when blank.
   */
  function memberNodes(raw) {
    var names = String(raw || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    var out = [];
    names.forEach((name, i) => {
      if (i) out.push(", ");
      out.push(ui.bdi(name));
    });
    return out;
  }

  /**
   * Draws a project title cell, linked with an icon when `row.titleLink` exists.
   *
   * @param {string} text Project title text.
   * @param {!Object} row Backing row object.
   * @return {!Element} The cell.
   */
  function titleCell(text, row) {
    var href = ui.safeHref(row.titleLink);
    if (!href) return h("td", { class: "col-title" }, text);
    return h(
      "td",
      { class: "col-title" },
      h(
        "a",
        { href: href, target: "_blank", rel: "noopener noreferrer" },
        text || "Open link",
        ui.icon("link", LINK_ICON),
      ),
    );
  }

  /**
   * Draws the cell of a column of a row with its semantic `.col-*` class.
   * Empty optional values stay truly empty (`""`) so mobile cards suppress them.
   *
   * @param {string} col The column id.
   * @param {!Object} row The row.
   * @return {!Element} The cell.
   */
  V.cell = function (col, row) {
    var v = row[col];
    var text = v == null ? "" : String(v);
    if (col === "name") return h("td", { class: "col-name nm" }, ui.bdi(text));
    if (col === "time") {
      return h("td", { class: "col-time mono" }, window.Rules.formatSlotLabel(row, text));
    }
    if (col === "code") return h("td", { class: "col-code mono" }, text);
    if (col === "phone") {
      return h(
        "td",
        { class: "col-phone mono tel" },
        text ? h("a", { href: "tel:" + text }, text) : "",
      );
    }
    if (col === "email") {
      return h(
        "td",
        { class: "col-email" },
        text ? h("span", { class: "cell-clip", title: text }, text) : "",
      );
    }
    if (col === "title") return titleCell(text, row);
    if (col === "level") return h("td", { class: "col-level" }, text ? ui.bdi(text) : "");
    if (col === "section") return h("td", { class: "col-section" }, text);
    if (col === "members") return h("td", { class: "col-members" }, memberNodes(text));
    if (col === "link") {
      var href = ui.safeHref(text);
      return h(
        "td",
        { class: "col-link" },
        href ? h("a", { href: href, target: "_blank", rel: "noopener noreferrer" }, "Open") : "",
      );
    }
    return h("td", { class: "col-" + col }, text);
  };

  /**
   * Draws the head of a table: one `<th scope="col">` per column with its
   * semantic `.col-*` class.
   *
   * @param {!Array<{id: string, label: string}>} cols The columns.
   * @return {!Element} The head.
   */
  V.tableHead = function (cols) {
    return h(
      "thead",
      null,
      h(
        "tr",
        null,
        cols.map((c) => h("th", { scope: "col", class: "col-" + c.id }, c.label)),
      ),
    );
  };
})(window.App);
