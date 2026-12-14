/**
 * Admin Google Sheet print-tab exports, Ready to print modal (Sheet, PDF,
 * Excel), Day Sheet picker dialog, and UTF-8 formula-safe CSV export.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var R = A.responses;
  var ui = App.ui;
  var h = ui.h;

  /** How long the saved CSV blob URL is kept before revocation. */
  var REVOKE_AFTER_MS = 2000;
  /** Leading spreadsheet formula triggers (including leading whitespace or tab/CR). */
  var CSV_FORMULA = /^\s*[=+\-@]|^[\t\r]/;
  /** Control characters stripped before CSV formula checks (keeps TAB, LF, CR). */
  // oxlint-disable-next-line no-control-regex -- strips control chars before formula check
  var CSV_CTRL = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g;

  /**
   * Draws a safe external link styled as a button, or null if URL is unsafe.
   * @param {string} cls Button variant class.
   * @param {*} raw Destination URL.
   * @param {string} text Label text.
   * @return {?Element} Anchor element or null.
   */
  function openLink(cls, raw, text) {
    var href = ui.safeHref(raw);
    return href
      ? h("a", { class: "btn " + cls, href, target: "_blank", rel: "noopener noreferrer" }, text)
      : null;
  }

  /**
   * Opens the Ready to print modal with Google Sheet tab, PDF, and Excel links.
   * @param {!Object} r Server response (`count`, `sheetUrl`, `pdfUrl`, `xlsxUrl`).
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
        r.xlsxUrl ? openLink("btn-quiet", r.xlsxUrl, "Download Excel (.xlsx)") : null,
      ),
      r.pdfUrl ? null : h("p", { class: "help" }, fallback),
    );
    A.modal("Ready to print", body, null, { size: "sm" });
  }

  /**
   * Reads saved admin column ids for `slug`, or null when unset.
   * @param {string} slug Form slug.
   * @return {?Array<string>} Saved column ids or null.
   */
  R.savedPrintCols = function (slug) {
    var prefs = App.printSheet?.readPrefs("admin", slug);
    return Array.isArray(prefs?.columns) && prefs.columns.length ? prefs.columns : null;
  };

  /**
   * Calls a backend Google Sheet print action and opens the Ready to print modal.
   * @param {string} action Backend print action name.
   * @param {!Object} form Form being exported.
   * @param {!Object=} extra Additional request parameters.
   * @param {?function()=} onBeforeShow Optional callback closing a parent modal first.
   * @return {!Promise<void>} Resolves once the modal opens.
   */
  R.runPrintAction = async function (action, form, extra, onBeforeShow) {
    var payload = Object.assign({ slug: form.slug }, extra);
    if (!payload.columns) {
      var saved = R.savedPrintCols(form.slug);
      if (saved) payload.columns = saved;
    }
    var res = await A.call(action, payload);
    onBeforeShow?.();
    showPrintReady(res);
  };

  /**
   * Requests a formatted Google Sheet print tab and displays its result modal.
   * @param {!Element} btn Trigger element marked busy while waiting.
   * @param {string} action Backend print action name.
   * @param {!Object} form Form being exported.
   * @param {!Object=} extra Additional request parameters.
   */
  R.printOut = function (btn, action, form, extra) {
    A.busy(btn, () => R.runPrintAction(action, form, extra));
  };

  /**
   * Opens the Day Sheet export options dialog for a reservation form.
   * @param {!Object} form Reservation form.
   * @param {!Array<!Object>} days Timetable days available to export.
   */
  R.daySheetDialog = function (form, days) {
    var choice = { dayId: days[0].id, includeEmpty: false };
    var opts = days.map((d) => [d.id, d.label]).concat([["all", "All bookings overview"]]);
    var daySel = A.select(choice.dayId, opts, (v) => {
      choice.dayId = v;
    });
    daySel.setAttribute("aria-label", "Day to print");
    var body = h(
      "div",
      { class: "l-stack" },
      h("label", { class: "field-row" }, h("span", { class: "label" }, "Day"), daySel),
      A.check("Include empty slots", false, (v) => {
        choice.includeEmpty = v;
      }),
      h("p", { class: "help" }, "Creates a formatted print tab, PDF, and Excel link."),
    );

    /**
     * Creates the Google Sheet day tab and replaces the picker with its result.
     * @param {function()} close Closes the picker dialog.
     * @return {!Promise<boolean>} False because the dialog closes manually.
     */
    async function createSheet(close) {
      await R.runPrintAction("admin.print.reservations", form, choice, close);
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
    var s = String(v ?? "").replace(CSV_CTRL, "");
    if (CSV_FORMULA.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }
  R.csvCell = csvCell;

  /**
   * Writes a 2D array of CSV lines to a downloadable UTF-8 file.
   * @param {string} filename Output `.csv` filename.
   * @param {!Array<!Array<*>>} lines Header + data rows.
   */
  function saveCsvLines(filename, lines) {
    var csv = "\ufeff" + lines.map((r) => r.map(csvCell).join(",")).join("\r\n");
    try {
      var url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      var a = h("a", { href: url, download: filename });
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);
    } catch {
      ui.toast("Could not make the file here.", "err");
    }
  }

  /**
   * Downloads the filtered submissions as a UTF-8 CSV file.
   * @param {!Object} form The form.
   * @param {!Array<!Object>} rows Filtered submissions.
   */
  R.downloadCsv = function (form, rows) {
    saveCsvLines(form.slug + ".csv", R.csvLines(form, rows));
  };

  /**
   * Downloads filtered unbooked parent teams as a UTF-8 CSV file.
   * @param {!Object} form Linked reservation form.
   * @param {!Array<!Object>} teams Filtered unbooked teams.
   */
  R.downloadUnbookedCsv = function (form, teams) {
    var head = [
      "Team",
      "Ref",
      "Name",
      "Code",
      "Section",
      "Phone",
      "Email",
      "Project",
      "Link",
      "Teammates",
    ];
    var lines = [head].concat(
      (teams || []).map((t) => [
        t.number || "",
        t.ref || "",
        t.name || "",
        t.code || "",
        t.section || "",
        t.phone || "",
        t.email || "",
        t.title || "",
        t.link || "",
        (t.members || [])
          .filter((m) => !m.leader)
          .map((m) => m.name + (m.code ? " (" + m.code + ")" : ""))
          .join("; "),
      ]),
    );
    saveCsvLines(form.slug + "-not-booked.csv", lines);
  };
})(window.App);
