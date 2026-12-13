/**
 * Shared A4 print table builders (`App.printTables`): renders cohesive
 * alternating team tables with vertical `rowspan` merges and flat booking or
 * registration row tables, honoring selected columns and `<bdi>` isolation.
 */
(function (App) {
  "use strict";

  var ui = App.ui;
  var h = ui.h;
  var WIDE_COLS = 7;
  var DEFAULT_MEMBER_COLS = ["name", "section", "code", "phone"];
  var TEAM_MEMBER_COLS = [
    ["name", "Name"],
    ["section", "Section"],
    ["code", "Code"],
    ["phone", "Phone"],
    ["email", "Email"],
    ["level", "Level"],
  ];
  var MONO = ["code", "phone"];
  var REVIEW_WORD = { pending: "Pending", approved: "Approved", rejected: "Rejected" };

  /**
   * Builds a safe external HTTP(S) anchor, or null when URL is missing/unsafe.
   * @param {*} raw Raw destination URL.
   * @param {string} label Visible link text.
   * @return {?Element} Anchor element or null.
   */
  function extLink(raw, label) {
    var s = ui.safeHref(raw);
    return s ? h("a", { href: s, target: "_blank", rel: "noopener noreferrer" }, label) : null;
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
      return h("td", { class: "col-time" }, window.Rules.formatSlotLabel(row || null, text));
    }
    if (col === "link") return h("td", null, text ? extLink(text, "Link") || text : null);
    if (col === "title") {
      var node = row?.titleLink ? extLink(row.titleLink, text || "Open link") || text : text;
      return h("td", { class: "col-project" }, node);
    }
    return h("td", { class: MONO.includes(col) ? "mono" : null }, text);
  }

  /**
   * Draws a table header row.
   * @param {!Array<!Array<string>>} cols Pairs of `[id, label]`.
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
    var tag = m.leader ? h("span", { class: "lead" }, badge) : null;
    return h("td", { class: "nm" }, ui.bdi(m.name), tag);
  }

  /**
   * Filters `[id, label]` pairs to user-selected ids within allowed columns.
   * @param {!Array<!Array<string>>} cols Allowed `[id, label]` pairs.
   * @param {?Array<string>} selected Optional user-selected column ids.
   * @return {!Array<!Array<string>>} Filtered pairs, falling back to `cols`.
   */
  function pickPairs(cols, selected) {
    if (!Array.isArray(selected) || !selected.length) return cols;
    var kept = cols.filter((c) => selected.includes(c[0]));
    return kept.length ? kept : cols;
  }

  /**
   * Draws a team-registration print table with cohesive alternating palettes.
   * @param {!Object} doc Print document.
   * @return {{node: !Element, wide: boolean}} Table and orientation hint.
   */
  function teamTable(doc) {
    var allowed = (doc.columns || []).map((c) => c.id);
    var sel =
      Array.isArray(doc.selectedColumns) && doc.selectedColumns.length ? doc.selectedColumns : null;
    var want = sel || DEFAULT_MEMBER_COLS;
    var cols = TEAM_MEMBER_COLS.filter((c) => allowed.includes(c[0]) && want.includes(c[0]));
    var showTeam = !sel || !allowed.includes("team") || sel.includes("team");
    var showTitle = (!sel || sel.includes("title")) && allowed.includes("title");
    var showLink = (!sel || sel.includes("link") || showTitle) && allowed.includes("link");
    var bodies = doc.items.map((g, idx) =>
      h(
        "tbody",
        { class: "keep " + (idx % 2 ? "group-b" : "group-a") },
        g.members.map((m, i) => {
          var prog = !i && doc.milestones ? App.progress.countText(doc.milestones, g.progress) : "";
          var link = !i && showLink && g.link ? extLink(g.link, "Link") : null;
          var span = String(g.members.length || 1);
          var lead =
            i || !showTeam
              ? null
              : h(
                  "th",
                  { scope: "rowgroup", class: "merged-cell", rowspan: span },
                  h("strong", null, "Team " + g.number),
                  showTitle && g.title
                    ? h("div", { dir: "auto", class: "col-project" }, g.title)
                    : null,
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
    var all = (showTeam ? [["team", "Team"]] : []).concat([["num", "#"]], cols);
    return {
      node: h("table", { class: "print-table" }, head(all), bodies),
      wide: all.length >= WIDE_COLS,
    };
  }

  /**
   * Builds a flat row table for bookings or registrations.
   * @param {!Array<!Array<string>>} cols Pairs of `[id, label]`.
   * @param {!Array<!Object>} rows Rows to render.
   * @param {?Array<!Object>} steps Optional review steps.
   * @return {!Element} Table element.
   */
  function rowTable(cols, rows, steps) {
    var trs = rows.map((r) =>
      h(
        "tr",
        null,
        cols.map((c) => {
          if (c[0] !== "review" || !steps) return cell(c[0], r[c[0]], r);
          return h(
            "td",
            { class: "review" },
            steps.map((st) => {
              var s = r.review?.[st.id] || "pending";
              var badge = h("span", { class: "is-" + s }, REVIEW_WORD[s] || s);
              return h("div", null, st.label.en + ": ", badge);
            }),
          );
        }),
      ),
    );
    return h("table", { class: "print-table" }, head(cols), h("tbody", null, trs));
  }

  /**
   * Groups bookings by day and renders marks-only by default when marks are
   * shown, adding the schedule overview only when explicitly requested.
   * @param {!Object} doc Print document.
   * @return {{node: !Array<!Element>, wide: boolean}} Sections and orientation hint.
   */
  function bookingTables(doc) {
    var allCols = (doc.columns || []).map((c) => [c.id, c.label]);
    var allowedIds = allCols.map((c) => c[0]);
    var sel =
      Array.isArray(doc.selectedColumns) && doc.selectedColumns.length ? doc.selectedColumns : null;
    var withMarks =
      !!doc.showMarks &&
      allowedIds.includes("mark") &&
      (!sel || sel.includes("mark") || sel.includes("marks"));
    var overviewCols = pickPairs(
      allCols.filter((c) => c[0] !== "mark"),
      sel,
    );
    var [wide, days] = [false, []];
    doc.items.forEach((r) => {
      var day = days.find((x) => x.id === r.dayId);
      if (!day) days.push((day = { id: r.dayId, label: r.dayLabel, date: r.date, rows: [] }));
      day.rows.push(r);
    });
    var sections = days.map((day) => {
      var mt =
        withMarks && App.printSheet?.marksTable
          ? App.printSheet.marksTable(day.rows, allowedIds, sel)
          : { node: null, wide: false };
      var showOverview = !mt.node || doc.includeOverview === true;
      wide = wide || mt.wide || (showOverview && overviewCols.length >= WIDE_COLS);
      var title = day.label + (day.date ? " (" + day.date + ")" : "");
      var note = h("span", { class: "note" }, day.rows.length + " booked");
      return h(
        "section",
        { class: "keep" },
        h("h2", null, h("span", null, title), note),
        showOverview ? rowTable(overviewCols, day.rows, null) : null,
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

  /**
   * Builds the full `.print-sheet` DOM container for a print document.
   * @param {!Object} doc Print document.
   * @return {!Element} Print sheet element ready to append to `document.body`.
   */
  function buildSheet(doc) {
    var cols = pickPairs(
      (doc.columns || []).map((c) => [c.id, c.label]),
      doc.selectedColumns || null,
    );
    var built = !doc.items.length
      ? { node: h("p", null, "Nothing to print."), wide: false }
      : doc.kind === "team"
        ? teamTable(doc)
        : doc.kind === "reservation"
          ? bookingTables(doc)
          : {
              node: rowTable(cols, doc.items, doc.steps || null),
              wide: cols.length >= WIDE_COLS,
            };
    var cls = "print-sheet" + (built.wide ? " is-landscape" : "");
    return h("div", { class: cls }, heading(doc), built.node);
  }

  App.printTables = { WIDE_COLS, cell, head, nameCell, pickPairs, teamTable, rowTable, buildSheet };
  if (App.printSheet) Object.assign(App.printSheet, { cell, head, nameCell, WIDE_COLS });
})(window.App);
