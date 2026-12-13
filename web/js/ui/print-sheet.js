/**
 * Shared A4 browser print sheet for admin Responses and the instructor viewer.
 * Handles auto-landscape orientation, clickable project links, BiDi-safe Arabic
 * names and leader stars, and team/booking/registration tables.
 */
(function (App) {
  "use strict";

  var ui = App.ui;
  var h = ui.h;

  var WIDE_COLS = 8;
  var CONTROL_CHAR_END = 32;
  var DEL_CHAR_CODE = 127;
  var HTTP_SCHEME = /^https?:\/\//i;
  var WHITESPACE = /\s/;
  var MEMBER_COLS = [
    ["name", "Name"],
    ["section", "Section"],
    ["code", "Code"],
    ["phone", "Phone"],
  ];
  var MONO = ["code", "phone", "time"];
  var REVIEW_WORD = { pending: "Pending", approved: "Approved", rejected: "Rejected" };

  var activeProvider = null;
  var prepared = false;

  /**
   * Builds a safe external HTTP(S) anchor with no whitespace or control chars.
   * @param {*} raw Raw destination URL.
   * @param {string} label Visible link text.
   * @return {?Element} Anchor element, or null when URL is missing or unsafe.
   */
  function extLink(raw, label) {
    var s = String(raw || "").trim();
    if (!HTTP_SCHEME.test(s) || WHITESPACE.test(s)) return null;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < CONTROL_CHAR_END || c === DEL_CHAR_CODE) return null;
    }
    return h("a", { href: s, target: "_blank", rel: "noopener noreferrer" }, label);
  }

  /**
   * Draws one printed data cell.
   * @param {string} col Column id.
   * @param {*} v Cell value.
   * @param {?Object=} row Backing row for overnight or link metadata.
   * @return {!Element} Table cell.
   */
  function cell(col, v, row) {
    var text = v == null ? "" : String(v);
    if (col === "name") return h("td", { class: "nm" }, ui.bdi(text));
    if (col === "time") {
      return h("td", { class: "mono" }, window.Rules.formatSlotLabel(row || null, text));
    }
    if (col === "link") return h("td", null, text ? extLink(text, "Link") || text : null);
    if (col === "title" && row?.titleLink) {
      return h("td", null, extLink(row.titleLink, text || "Open link") || text);
    }
    return h("td", { class: MONO.includes(col) ? "mono" : null }, text);
  }

  /**
   * Draws a table header row.
   * @param {!Array<!Array<string>>} cols Pairs of [id, label].
   * @return {!Element} Header section.
   */
  function head(cols) {
    return h(
      "thead",
      null,
      h(
        "tr",
        null,
        cols.map((c) => h("th", { scope: "col" }, c[1])),
      ),
    );
  }

  /**
   * Draws a member name cell with leader star outside `<bdi>`.
   * @param {!Object} m Member object.
   * @param {string} badge Star suffix rendered outside `<bdi>`.
   * @return {!Element} Name cell.
   */
  function nameCell(m, badge) {
    return h(
      "td",
      { class: "nm" },
      ui.bdi(m.name),
      m.leader ? h("span", { class: "lead" }, badge) : null,
    );
  }

  /**
   * Draws a team-registration print table.
   * @param {!Object} doc Print document.
   * @return {{node: !Element, wide: boolean}} Table and orientation hint.
   */
  function teamTable(doc) {
    var ids = (doc.columns || []).map((c) => c.id);
    var cols = MEMBER_COLS.filter((c) => ids.includes(c[0]));
    var bodies = doc.items.map((g) =>
      h(
        "tbody",
        { class: "keep" },
        g.members.map((m, i) => {
          var prog = !i && doc.milestones ? App.progress.countText(doc.milestones, g.progress) : "";
          var link = !i && g.link ? extLink(g.link, "Link") : null;
          var lead = i
            ? null
            : h(
                "th",
                { scope: "rowgroup", rowspan: String(g.members.length || 1) },
                h("strong", null, "Team " + g.number),
                g.title ? h("div", { dir: "auto" }, g.title) : null,
                link ? h("div", null, link) : null,
                prog ? h("div", { class: "note" }, prog) : null,
              );
          return h(
            "tr",
            { class: i ? null : "first" },
            lead,
            h("td", { class: "num" }, String(i + 1)),
            cols.map((c) => (c[0] === "name" ? nameCell(m, "★ Leader") : cell(c[0], m[c[0]]))),
          );
        }),
      ),
    );
    var all = [
      ["team", "Team"],
      ["num", "#"],
    ].concat(cols);
    return {
      node: h("table", { class: "print-table" }, head(all), bodies),
      wide: all.length >= WIDE_COLS,
    };
  }

  /**
   * Builds a flat row table for bookings or registrations.
   * @param {!Array<!Array<string>>} cols Pairs of [id, label].
   * @param {!Array<!Object>} rows Rows to render.
   * @param {?Array<!Object>} steps Optional review steps.
   * @return {!Element} Table element.
   */
  function rowTable(cols, rows, steps) {
    /**
     * Renders review step statuses for one registration row.
     * @param {!Object} r Registration row.
     * @return {!Array<!Element>} Review lines.
     */
    function review(r) {
      return steps.map((st) => {
        var s = r.review?.[st.id] || "pending";
        return h(
          "div",
          null,
          st.label.en + ": ",
          h("span", { class: "is-" + s }, REVIEW_WORD[s] || s),
        );
      });
    }
    var trs = rows.map((r) =>
      h(
        "tr",
        null,
        cols.map((c) =>
          c[0] === "review" && steps
            ? h("td", { class: "review" }, review(r))
            : cell(c[0], r[c[0]], r),
        ),
      ),
    );
    return h("table", { class: "print-table" }, head(cols), h("tbody", null, trs));
  }

  /**
   * Groups bookings by day and renders each day's table and optional marks.
   * @param {!Object} doc Print document.
   * @return {{node: !Array<!Element>, wide: boolean}} Sections and orientation hint.
   */
  function bookingTables(doc) {
    var allCols = (doc.columns || []).map((c) => [c.id, c.label]);
    var ids = allCols.map((c) => c[0]);
    var withMarks = !!doc.showMarks && ids.includes("mark");
    var cols = allCols.filter((c) => c[0] !== "mark");
    var wide = cols.length >= WIDE_COLS;
    var days = [];
    doc.items.forEach((r) => {
      var day = days.find((x) => x.id === r.dayId);
      if (!day) days.push((day = { id: r.dayId, label: r.dayLabel, date: r.date, rows: [] }));
      day.rows.push(r);
    });
    var sections = days.map((day) => {
      var mt =
        withMarks && App.printSheet.marksTable
          ? App.printSheet.marksTable(day.rows, ids)
          : { node: null, wide: false };
      wide = wide || mt.wide;
      var title = day.label + (day.date ? " (" + day.date + ")" : "");
      return h(
        "section",
        { class: "keep" },
        h(
          "h2",
          null,
          h("span", null, title),
          h("span", { class: "note" }, day.rows.length + " booked"),
        ),
        rowTable(cols, day.rows, null),
        mt.node,
      );
    });
    return { node: sections, wide };
  }

  /**
   * Draws the header block of the printed sheet.
   * @param {!Object} doc Print document.
   * @return {!Element} Header element.
   */
  function heading(doc) {
    var printed = new Date().toLocaleString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
    var word = { team: "team", reservation: "booking" }[doc.kind] || "registration";
    var count = doc.items.length + " " + word + (doc.items.length === 1 ? "" : "s");
    var facts = FormMetadata.display(doc.form)
      .map((x) => x.value)
      .concat([doc.viewText || "", count])
      .filter(Boolean);
    var q = (doc.query || "").trim();
    return h(
      "header",
      null,
      h("h1", null, doc.form.title),
      h("p", { class: "facts" }, facts.join(" · ")),
      h("p", { class: "note" }, "Printed " + printed + (q ? ' · only rows with "' + q + '"' : "")),
    );
  }

  /** Removes the temporary print sheet and clears prepared state. */
  function reset() {
    prepared = false;
    document.querySelector(".print-sheet")?.remove();
  }

  /** Builds the print sheet once per print cycle. */
  function prepare() {
    if (prepared && document.querySelector(".print-sheet")) return;
    reset();
    var doc = activeProvider ? activeProvider() : null;
    if (!doc) return;
    var cols = (doc.columns || []).map((c) => [c.id, c.label]);
    var built = !doc.items.length
      ? { node: h("p", null, "Nothing to print."), wide: false }
      : doc.kind === "team"
        ? teamTable(doc)
        : doc.kind === "reservation"
          ? bookingTables(doc)
          : { node: rowTable(cols, doc.items, doc.steps || null), wide: cols.length >= WIDE_COLS };
    var cls = "print-sheet" + (built.wide ? " is-landscape" : "");
    document.body.appendChild(h("div", { class: cls }, heading(doc), built.node));
    prepared = true;
  }

  /** Builds a fresh print sheet and triggers browser printing. */
  function print() {
    prepared = false;
    prepare();
    window.print();
  }

  /**
   * Registers the print document provider for the active page.
   * @param {?function(): ?Object} provider Returns a print document or null.
   */
  function register(provider) {
    activeProvider = provider;
    reset();
  }

  window.addEventListener("beforeprint", prepare);
  window.addEventListener("afterprint", reset);
  App.printSheet = { register, prepare, print, reset, cell, head, nameCell, WIDE_COLS };
})(window.App);
