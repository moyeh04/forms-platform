/**
 * Shared table cells, semantic column headers, tappable phones, project links,
 * isolated `<bdi>` teammate lists, and optimistic review-step controls shared
 * across the Admin dashboard and Instructor viewer.
 */
(function (App) {
  "use strict";

  var ui = App.ui;
  var h = ui.h;

  /** Size of the link icon beside a project title, in pixels. */
  var LINK_ICON = 15;

  /** Review status choices in display order. */
  var REVIEW_OPTIONS = [
    [ReviewStatus.PENDING, "Pending"],
    [ReviewStatus.APPROVED, "Approved"],
    [ReviewStatus.REJECTED, "Rejected"],
  ];

  /**
   * Stamps a cell with its narrow-viewport stacked-card `data-label`.
   *
   * @param {string} label Column label.
   * @param {!Element} td Table cell element.
   * @return {!Element} The same cell element.
   */
  function labelled(label, td) {
    if (label) td.dataset.label = label;
    return td;
  }

  /**
   * Draws a tappable `tel:` anchor for a phone number, or a fallback string.
   *
   * @param {*} raw Phone value.
   * @param {string=} fallback Text shown when empty; `""` by default.
   * @return {(!Element|string)} Anchor element or fallback text.
   */
  function phone(raw, fallback) {
    var text = raw == null ? "" : String(raw).trim();
    if (!text) return fallback || "";
    var dial = text.replace(/[^\d+]/g, "");
    return dial ? h("a", { href: "tel:" + dial }, text) : text;
  }

  /**
   * Formats teammates (either `Array<{name}>` or a comma-separated string) as
   * `<bdi>` nodes separated by commas.
   *
   * @param {*} rawOrArray Member array or comma-separated string.
   * @return {!Array<*>} Isolated DOM nodes.
   */
  function teammates(rawOrArray) {
    var names = Array.isArray(rawOrArray)
      ? rawOrArray.map((m) => (m && typeof m === "object" ? m.name : m)).filter(Boolean)
      : String(rawOrArray || "")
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
   * Draws a project title cell, linked with an icon when `link` is a safe URL.
   *
   * @param {*} title Project title text.
   * @param {*} link Raw Drive/project URL.
   * @param {string=} fallbackLabel Text shown when linked with no title.
   * @return {!Element} Table cell element.
   */
  function project(title, link, fallbackLabel) {
    var text = title == null ? "" : String(title);
    var anchor = ui.extLink(link, text || fallbackLabel || "Open link", {
      iconName: "link",
      iconSize: LINK_ICON,
    });
    return h("td", { class: "col-title" }, anchor || text);
  }

  /**
   * Draws one semantic `.col-*` table cell for a row object. Empty optional
   * values stay truly empty (`""`) so stacked mobile cards omit blank rows.
   *
   * @param {string} col Column id (`name`, `time`, `code`, `phone`, `email`,
   *     `title`, `level`, `section`, `members`, `link`, etc.).
   * @param {!Object} row Row data object.
   * @param {string=} label Optional `data-label` for stacked mobile layout.
   * @return {!Element} Table cell element.
   */
  function cell(col, row, label) {
    var v = row[col];
    var text = v == null ? "" : String(v);
    var td;
    if (col === "name") td = h("td", { class: "col-name nm" }, ui.bdi(text));
    else if (col === "time") {
      td = h("td", { class: "col-time mono" }, window.Rules.formatSlotLabel(row, text));
    } else if (col === "code") td = h("td", { class: "col-code mono" }, text);
    else if (col === "phone") td = h("td", { class: "col-phone mono tel" }, phone(text));
    else if (col === "email") {
      td = h(
        "td",
        { class: "col-email" },
        text ? h("span", { class: "cell-clip", title: text }, text) : "",
      );
    } else if (col === "title") td = project(text, row.titleLink ?? row.link);
    else if (col === "level") td = h("td", { class: "col-level" }, text ? ui.bdi(text) : "");
    else if (col === "section") td = h("td", { class: "col-section" }, text);
    else if (col === "members") td = h("td", { class: "col-members" }, teammates(v));
    else if (col === "link") td = h("td", { class: "col-link" }, ui.extLink(text, "Open") || "");
    else td = h("td", { class: "col-" + col }, text);
    return labelled(label || "", td);
  }

  /**
   * Draws a `<thead>` with one `<th scope="col" class="col-*">` per column.
   *
   * @param {!Array<(!Object|string)>} cols Column specs `{id, label}` or strings.
   * @return {!Element} Table head element.
   */
  function tableHead(cols) {
    return h(
      "thead",
      null,
      h(
        "tr",
        null,
        cols.map((c) =>
          typeof c === "string"
            ? h("th", { scope: "col" }, c)
            : h("th", { scope: "col", class: c.id ? "col-" + c.id : null }, c.label || ""),
        ),
      ),
    );
  }

  /**
   * Draws a review-step control: badge when read-only, or an optimistic select
   * that saves through `o.save(next)` and reverts on error when editable.
   *
   * @param {!Object} o `{value, step, canEdit, ariaLabel, inlineLabel, save,
   *     onSaved, onError}`.
   * @return {!Element} Badge span, select, or labelled select.
   */
  function reviewControl(o) {
    var cur = o.value || ReviewStatus.PENDING;
    if (!o.canEdit) {
      return h("span", null, o.step.label.en + ": ", ui.badge(cur, cur));
    }
    var current = cur;
    var sel = ui.select(
      current,
      REVIEW_OPTIONS,
      function (v) {
        var prev = current;
        Promise.resolve(o.save(v))
          .then(function () {
            current = v;
            if (o.onSaved) o.onSaved(v);
            ui.toast(o.step.label.en + ": " + v, "ok");
          })
          .catch(function (e) {
            sel.value = prev;
            if (o.onError) o.onError(e);
            else ui.toast(e?.message || "Could not save review.", "err");
          });
      },
      { "aria-label": o.ariaLabel || o.step.label.en },
    );
    if (!o.inlineLabel) return sel;
    return h("label", null, h("span", { class: "muted-note" }, o.step.label.en + " "), sel);
  }

  App.cells = { labelled, phone, teammates, project, cell, tableHead, reviewControl };
})(window.App);
