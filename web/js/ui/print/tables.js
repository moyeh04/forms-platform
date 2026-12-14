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
  var TEAM_MEMBER_COLS = Object.entries({
    name: "Name",
    section: "Section",
    code: "Code",
    phone: "Phone",
    email: "Email",
    level: "Level",
  });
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
    var ths = cols.map((c) => h("th", { scope: "col" }, c[1]));
    return h("thead", null, h("tr", null, ths));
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
   * Draws the merged Team header cell with optional Project title, link, and progress.
   * @param {!Object} g Team group.
   * @param {string} span Rowspan count.
   * @param {{showTeam: boolean, showTitle: boolean, showLink: boolean}} flags Visibility flags.
   * @param {string} prog Optional progress text.
   * @return {?Element} Merged header cell or null.
   */
  function teamLeadCell(g, span, flags, prog) {
    if (!flags.showTeam) return null;
    var link = flags.showTitle && flags.showLink && g.link ? extLink(g.link, "Open") : null;
    return h(
      "th",
      { scope: "rowgroup", class: "merged-cell", rowspan: span },
      h("strong", null, g.number ? "Team " + g.number : g.ref || "Team"),
      flags.showTitle && g.title ? h("div", { dir: "auto", class: "col-project" }, g.title) : null,
      link ? h("div", null, link) : null,
      prog ? h("div", { class: "note" }, prog) : null,
    );
  }

  /**
   * Draws an independent merged Project or Link cell when outside the Team cell.
   * @param {!Object} g Team group.
   * @param {string} span Rowspan count.
   * @param {{showTeam: boolean, showTitle: boolean, showLink: boolean}} flags Visibility flags.
   * @return {?Element} Merged table cell or null.
   */
  function teamTrailingCell(g, span, flags) {
    if (!flags.showTeam && flags.showTitle) {
      var node =
        flags.showLink && g.link ? extLink(g.link, g.title || "Open") || g.title : g.title || "—";
      return h("td", { class: "merged-cell col-project", rowspan: span }, node);
    }
    if (!flags.showLink || flags.showTitle) return null;
    return h("td", { class: "merged-cell", rowspan: span }, g.link ? extLink(g.link, "Open") : "—");
  }

  /**
   * Draws a team-registration print table with cohesive alternating palettes.
   * @param {!Object} doc Print document.
   * @return {{node: !Element, wide: boolean}} Table and orientation hint.
   */
  function teamTable(doc) {
    var allowed = (doc.columns || []).map((c) => c.id);
    var sel = doc.selectedColumns?.length ? doc.selectedColumns : null;
    var want = sel || DEFAULT_MEMBER_COLS;
    var cols = TEAM_MEMBER_COLS.filter((c) => allowed.includes(c[0]) && want.includes(c[0]));
    var flags = {
      showTeam: !sel || !allowed.includes("team") || sel.includes("team"),
      showTitle: (!sel || sel.includes("title")) && allowed.includes("title"),
      showLink: (!sel || sel.includes("link")) && allowed.includes("link"),
    };
    var extraCol =
      !flags.showTeam && flags.showTitle
        ? [["title", "Project"]]
        : flags.showLink && !flags.showTitle
          ? [["link", "Link"]]
          : [];
    var bodies = doc.items.map((g, idx) => {
      var span = String(g.members.length || 1);
      var prog = doc.milestones ? App.progress.countText(doc.milestones, g.progress) : "";
      var rows = g.members.map((m, i) =>
        h(
          "tr",
          { class: i ? null : "first" },
          i ? null : teamLeadCell(g, span, flags, prog),
          h("td", { class: "num" }, String(i + 1)),
          cols.map((c) => (c[0] === "name" ? nameCell(m, "★ Leader") : cell(c[0], m[c[0]]))),
          i ? null : teamTrailingCell(g, span, flags),
        ),
      );
      return h("tbody", { class: "keep " + (idx % 2 ? "group-b" : "group-a") }, rows);
    });
    var all = (flags.showTeam ? [["team", "Team"]] : []).concat([["num", "#"]], cols, extraCol);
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
    var trs = rows.map((r) => {
      var tds = cols.map((c) => {
        if (c[0] !== "review" || !steps) return cell(c[0], r[c[0]], r);
        var items = steps.map((st) => {
          var s = r.review?.[st.id] || "pending";
          return h(
            "div",
            null,
            st.label.en + ": ",
            h("span", { class: "is-" + s }, REVIEW_WORD[s] || s),
          );
        });
        return h("td", { class: "review" }, items);
      });
      return h("tr", null, tds);
    });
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
      var h2 = h(
        "h2",
        null,
        h("span", null, title),
        h("span", { class: "note" }, day.rows.length + " booked"),
      );
      return h(
        "section",
        { class: "keep" },
        h2,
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
    var d = new Date();
    var printed = d.toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
    var time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    var word = { team: "team", reservation: "booking" }[doc.kind] || "registration";
    var count = doc.items.length + " " + word + (doc.items.length === 1 ? "" : "s");
    var facts = FormMetadata.display(doc.form)
      .map((x) => x.value)
      .concat([doc.viewText || "", count])
      .filter(Boolean);
    var q = (doc.query || "").trim();
    var note = "Printed " + printed + ", " + time + (q ? ' · only rows with "' + q + '"' : "");
    var kids = [
      h("h1", null, doc.form.title),
      h("p", { class: "facts" }, facts.join(" · ")),
      h("p", { class: "note" }, note),
    ];
    return h("header", null, kids);
  }

  /**
   * Builds the full `.print-sheet` DOM container for a print document.
   * @param {!Object} doc Print document.
   * @return {!Element} Print sheet element ready to append to `document.body`.
   */
  function buildSheet(doc) {
    var pairs = (doc.columns || []).map((c) => [c.id, c.label]);
    var cols = pickPairs(pairs, doc.selectedColumns || null);
    var built = !doc.items.length
      ? { node: h("p", null, "Nothing to print."), wide: false }
      : doc.kind === "team"
        ? teamTable(doc)
        : doc.kind === "reservation"
          ? bookingTables(doc)
          : { node: rowTable(cols, doc.items, doc.steps || null), wide: cols.length >= WIDE_COLS };
    var cls = "print-sheet" + (built.wide ? " is-landscape" : "");
    return h("div", { class: cls }, heading(doc), built.node);
  }

  App.printTables = { WIDE_COLS, cell, head, nameCell, pickPairs, teamTable, rowTable, buildSheet };
  if (App.printSheet) Object.assign(App.printSheet, { cell, head, nameCell, WIDE_COLS });
})(window.App);
