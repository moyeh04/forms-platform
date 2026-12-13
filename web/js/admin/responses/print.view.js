/**
 * Admin printing, Google Sheet print-tab exports, Day Sheet picker modal,
 * CSV export, and shared A4 browser print-sheet registration for Responses.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var R = A.responses;
  var Rules = window.Rules;
  var ui = App.ui;
  var h = ui.h;

  /** How long the saved CSV blob URL is kept before revocation. */
  var REVOKE_AFTER_MS = 2000;
  /** Leading spreadsheet formula triggers (including leading whitespace or tab/CR). */
  var CSV_FORMULA = /^\s*[=+\-@]|^[\t\r]/;
  /** Shared base person columns for admin print sheets. */
  var PERSON_COLS = [
    ["name", "Name"],
    ["code", "Code"],
    ["phone", "Phone"],
  ];

  /**
   * Builds `{id, label}` column descriptors from `[id, label]` pairs.
   * @param {!Array<!Array<string>>} pairs Column `[id, label]` pairs.
   * @return {!Array<{id: string, label: string}>} Column objects.
   */
  function colList(pairs) {
    return pairs.map((x) => ({ id: x[0], label: x[1] }));
  }

  /**
   * Draws a link styled as a button that opens in a new tab.
   * @param {string} cls Button variant class.
   * @param {string} href Destination URL.
   * @param {string} text Label text.
   * @return {!Element} Anchor element.
   */
  function openLink(cls, href, text) {
    return h(
      "a",
      { class: "btn " + cls, href, target: "_blank", rel: "noopener noreferrer" },
      text,
    );
  }

  /**
   * Opens the Ready to print modal showing the Google Sheet tab and PDF links.
   * @param {!Object} r Server response (`count`, `sheetUrl`, optional `pdfUrl`).
   */
  function showPrintReady(r) {
    var fallback =
      "The PDF could not be made automatically. Open the print tab and use File > Print.";
    var body = h(
      "div",
      null,
      h("p", null, r.count + " row(s) are ready in a print tab of the Google Sheet."),
      h(
        "div",
        { class: "actions" },
        openLink("btn-primary", r.sheetUrl, "Open print tab"),
        r.pdfUrl ? openLink("btn-quiet", r.pdfUrl, "Open PDF") : null,
      ),
      r.pdfUrl ? null : h("p", { class: "help" }, fallback),
    );
    A.modal("Ready to print", body, null, { size: "sm" });
  }

  /**
   * Requests a formatted Google Sheet print tab and displays its result modal.
   * @param {!Element} btn Trigger element marked busy while waiting.
   * @param {string} action Backend print action name.
   * @param {!Object} form Form being exported.
   * @param {!Object=} extra Additional request parameters.
   */
  R.printOut = function (btn, action, form, extra) {
    A.busy(btn, async () =>
      showPrintReady(await A.call(action, Object.assign({ slug: form.slug }, extra))),
    );
  };

  /**
   * Opens the Day Sheet export options dialog for a reservation form.
   * @param {!Object} form Reservation form.
   * @param {!Array<!Object>} days Timetable days available to export.
   */
  R.daySheetDialog = function (form, days) {
    var choice = { dayId: days[0].id, includeEmpty: false };
    var daySel = A.select(
      choice.dayId,
      days.map((d) => [d.id, d.label]),
      (v) => {
        choice.dayId = v;
      },
    );
    daySel.setAttribute("aria-label", "Day to print");
    var body = h(
      "div",
      { class: "l-stack" },
      h("label", { class: "field-row" }, h("span", { class: "label" }, "Day"), daySel),
      A.check("Include empty slots", false, (v) => {
        choice.includeEmpty = v;
      }),
      h("p", { class: "help" }, "Creates a formatted print tab and PDF in Google Drive."),
    );

    /**
     * Creates the Google Sheet day tab and replaces the picker with its result.
     * @param {function()} close Closes the picker dialog.
     * @return {!Promise<boolean>} False because the dialog closes manually.
     */
    async function createSheet(close) {
      var r = await A.call("admin.print.reservations", Object.assign({ slug: form.slug }, choice));
      close();
      showPrintReady(r);
      return false;
    }

    A.modal(
      "Create day sheet",
      body,
      [
        { text: "Cancel", kind: "quiet" },
        { text: "Create sheet & PDF", kind: "primary", name: "printDay", onclick: createSheet },
      ],
      { size: "sm" },
    );
  };

  /**
   * Formats one CSV cell, neutralizing leading formula characters for Excel.
   * @param {*} v Raw cell value.
   * @return {string} Quoted, neutralized CSV cell.
   */
  function csvCell(v) {
    var s = String(v ?? "");
    if (CSV_FORMULA.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }
  R.csvCell = csvCell;

  /**
   * Downloads the filtered submissions as a UTF-8 CSV file.
   * @param {!Object} form The form.
   * @param {!Array<!Object>} rows Filtered submissions.
   */
  R.downloadCsv = function (form, rows) {
    var csv =
      "\ufeff" +
      R.csvLines(form, rows)
        .map((r) => r.map(csvCell).join(","))
        .join("\r\n");
    try {
      var url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      var a = h("a", { href: url, download: form.slug + ".csv" });
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);
    } catch {
      ui.toast("Could not make the file here.", "err");
    }
  };

  /**
   * Maps admin reservation rows into shared print-sheet booking records.
   * @param {!Object} form Reservation form.
   * @param {!Array<!Object>} rows Filtered bookings.
   * @return {!Object} Columns and flattened booking rows.
   */
  function reservationPrintData(form, rows) {
    var mf = Rules.fieldByRole(form, "members");
    var pairs = [
      ["time", "Time"],
      ["name", "Team leader"],
      ["code", "Code"],
      ["phone", "Phone"],
      ["title", "Project"],
    ];
    if (mf && mf.enabled !== false) pairs.push(["members", "Teammates"]);
    pairs.push(["status", "Status"]);
    if (Rules.marksOn(form)) pairs.push(["mark", "Mark"]);
    var items = [];
    R.dayGroups(form, rows).forEach((g) => {
      g.rows.forEach((s) => {
        var mates = s.data.members?.length
          ? s.data.members
          : (s.teamMembers || []).filter((m) => !m.leader);
        items.push(
          Object.assign({}, s, {
            dayId: g.id,
            dayLabel: g.label,
            date: g.date,
            overnightTimes: g.overnightTimes,
            time: s.data?.slot?.time || "",
            titleLink: s.link || "",
            members: mates
              .map((m) => m.name)
              .filter(Boolean)
              .join(", "),
            status: A.SUB_LABEL[s.status] || s.status,
            mark: s.marks || null,
          }),
        );
      });
    });
    return { columns: colList(pairs), items };
  }

  /**
   * Maps admin WhatsApp registrations into shared print-sheet inputs.
   * @param {!Object} form Registration form.
   * @param {!Array<!Object>} rows Filtered submissions.
   * @return {!Object} Columns, mapped rows, and review steps.
   */
  function registrationPrintData(form, rows) {
    var steps = form.review?.steps || [];
    var pairs = PERSON_COLS.concat([
      ["group", "Group"],
      ["section", "Section"],
      ["link", "Timetable"],
    ]);
    if (steps.length) pairs.push(["review", "Review"]);
    pairs.push(["status", "Status"]);
    var items = R.byGroup(rows).map((s) =>
      Object.assign({}, s, {
        group: s.data.group || "",
        section: s.data.section || "",
        status: A.SUB_LABEL[s.status] || s.status,
      }),
    );
    return { columns: colList(pairs), items, steps };
  }

  /**
   * Builds a shared print-sheet document from the mounted Responses page `p`.
   * @param {!Object} p Responses page state.
   * @return {?Object} Print document, or null when Responses is unmounted.
   */
  function buildAdminDoc(p) {
    if (!p?.content?.isConnected) return null;
    var form = p.form;
    var rows = p.filtered();
    var viewText = p.state.status === "all" ? "" : A.SUB_LABEL[p.state.status] || p.state.status;
    var base = { form, viewText, query: p.state.q.trim() };
    if (form.type === FormType.RESERVATION) {
      return Object.assign(
        base,
        {
          kind: "reservation",
          viewText: viewText || "All days",
          showMarks: Rules.marksOn(form) && App.marks.shown(),
        },
        reservationPrintData(form, rows),
      );
    }
    if (form.type === FormType.WHATSAPP_REGISTRATION) {
      return Object.assign(base, { kind: "registration" }, registrationPrintData(form, rows));
    }
    var items = rows
      .slice()
      .sort((a, b) => a.number - b.number)
      .map((s) => Object.assign({}, s, { members: Rules.membersOf(form, s.data) }));
    var columns = colList(PERSON_COLS.concat([["section", "Section"]]));
    var milestones = Rules.progressOn(form) ? Rules.milestonesOf(form) : null;
    return Object.assign(base, { kind: "team", columns, items, milestones });
  }

  /**
   * Registers the mounted Responses page with the shared A4 print engine.
   * @param {!Object} p Responses page state.
   */
  R.bindPrint = function (p) {
    if (App.printSheet) App.printSheet.register(buildAdminDoc.bind(null, p));
  };
})(window.App);
