/**
 * Unified Print & Export Studio `<dialog>` (`App.printDialog`) shared by Admin
 * Responses and the instructor Viewer. Manages per-form column preferences,
 * marks layout toggles, Browser A4 PDF, formatted Excel (`.xlsx`), CSV, and
 * Admin Google Sheet exports.
 */
(function (App) {
  "use strict";

  var ui = App.ui;
  var h = ui.h;
  var icon = ui.icon;
  var PS = App.printSheet;
  var PB = App.printDialogBody;
  var BTN_ICON = 16;
  var DEFAULT_RESERVATION_COLS = ["time", "name", "code", "section", "title", "mark"];
  var DEFAULT_TEAM_COLS = ["team", "name", "section", "code", "phone", "title", "link"];

  /**
   * Computes default checked column ids bounded to `doc.columns`.
   * @param {!Object} doc Print document.
   * @return {!Array<string>} Default column ids.
   */
  function defaultCols(doc) {
    var all = (doc.columns || []).map((c) => c.id);
    if (doc.kind === "reservation") {
      var pick = DEFAULT_RESERVATION_COLS.filter((id) => all.includes(id));
      return pick.length ? pick : all;
    }
    if (doc.kind === "team") {
      var teamPick = DEFAULT_TEAM_COLS.filter((id) => all.includes(id));
      return teamPick.length ? teamPick : all;
    }
    return all;
  }

  /**
   * Initializes dialog state from saved per-form preferences bounded to `doc.columns`.
   * @param {!Object} doc Print document.
   * @param {string} role `'admin'` or `'viewer'`.
   * @return {!Object} Mutable dialog state `{cols, showMarks, includeOverview, hasMark}`.
   */
  function initialState(doc, role) {
    var allowed = (doc.columns || []).map((c) => c.id);
    var saved = PS.readPrefs(role, doc.form?.slug || "");
    var savedCols = Array.isArray(saved?.columns)
      ? saved.columns.filter((id) => allowed.includes(id))
      : [];
    var hasMark = allowed.includes("mark");
    var showMarks = hasMark
      ? typeof saved?.showMarks === "boolean"
        ? saved.showMarks
        : !!doc.showMarks
      : false;
    return {
      cols: new Set(savedCols.length ? savedCols : defaultCols(doc)),
      showMarks,
      includeOverview: typeof saved?.includeOverview === "boolean" ? saved.includeOverview : false,
      hasMark,
    };
  }

  /**
   * Builds a concise dialog subtitle (`Form title · view · N items`).
   * @param {!Object} doc Print document.
   * @return {string} Subtitle text.
   */
  function subtitleOf(doc) {
    var word = { team: "team", reservation: "booking" }[doc.kind] || "registration";
    var count = doc.items.length + " " + word + (doc.items.length === 1 ? "" : "s");
    return [doc.form?.title || "", doc.viewText || "", count].filter(Boolean).join(" · ");
  }

  /**
   * Creates one footer action button.
   * @param {string} cls Button CSS classes.
   * @param {string} name Button name attribute.
   * @param {function(!Event)} onclick Click handler.
   * @param {...*} kids Button contents.
   * @return {!Element} Button element.
   */
  function footBtn(cls, name, onclick, ...kids) {
    return h("button", { type: "button", class: cls, name, onclick }, ...kids);
  }

  /**
   * Builds footer action buttons (`Cancel`, `Export Excel (.xlsx)`, `Print / Save PDF`).
   * @param {!Object} ctx Dialog action hooks (`dlg`, `opts`, `ensureValid`, `persist`).
   * @return {{lead: !Array<!Element>, actions: !Array<!Element>}} Footer button groups.
   */
  function footerButtons(ctx) {
    var lead = ctx.opts.onCsv
      ? [footBtn("btn btn-quiet", "studio-csv", () => ctx.opts.onCsv(), "Download CSV")]
      : [];
    var actions = [
      footBtn("btn btn-quiet", "", () => ctx.dlg.close(""), "Cancel"),
      footBtn(
        "btn btn-quiet",
        "studio-xlsx",
        () => {
          if (!ctx.ensureValid()) return;
          ctx.persist();
          if (App.exportXlsx?.download(ctx.opts.getDoc())) ctx.dlg.close("xlsx");
        },
        icon("download", BTN_ICON),
        "Export Excel (.xlsx)",
      ),
      footBtn(
        "btn btn-primary",
        "studio-print",
        () => {
          if (!ctx.ensureValid()) return;
          ctx.persist();
          ctx.dlg.close("print");
          PS.print();
        },
        icon("printer", BTN_ICON),
        "Print / Save PDF",
      ),
    ];
    return { lead, actions };
  }

  /**
   * Runs an async Google Sheet export task inside the dialog with busy + error handling.
   * @param {!Object} ctx Dialog helpers (`dlg`, `opts`, `ensureValid`, `persist`).
   * @param {!Element} btn Trigger button marked busy.
   * @param {function(): !Promise} task Async export callback.
   */
  function runSheetTask(ctx, btn, task) {
    if (!ctx.ensureValid()) return;
    ctx.persist();
    ctx.dlg?.setError("");
    /** Executes the sheet export and closes the studio before Ready to print opens. */
    async function run() {
      try {
        await task(() => ctx.dlg?.close("sheet"));
        if (ctx.dlg?.isOpen()) ctx.dlg.close("sheet");
      } catch (err) {
        if (ctx.dlg?.isOpen()) {
          ctx.dlg.setError(err?.message || "Could not create the sheet.");
        }
      }
    }
    if (ctx.opts.busy) ctx.opts.busy(btn, run);
    else void run();
  }

  /**
   * Creates mutable dialog state callbacks for column persistence and validation.
   * @param {!Object} doc Print document.
   * @param {string} role `'admin'` or `'viewer'`.
   * @param {!Object} state Dialog state object.
   * @param {!Object} opts Caller options.
   * @return {!Object} Dialog controller context (`dlg`, `opts`, `selectedCols`, `persist`).
   */
  function makeContext(doc, role, state, opts) {
    var ctx = { dlg: null, opts, selectedCols, persist, ensureValid };

    /**
     * Returns checked column ids in document order.
     * @return {!Array<string>} Checked column ids.
     */
    function selectedCols() {
      return (doc.columns || []).map((c) => c.id).filter((id) => state.cols.has(id));
    }

    /** Saves current studio selections and clears any prepared print sheet. */
    function persist() {
      if (ctx.dlg) ctx.dlg.setError("");
      PS.savePrefs(role, doc.form?.slug || "", {
        columns: selectedCols(),
        showMarks: state.showMarks,
        includeOverview: state.includeOverview,
      });
      PS.reset();
    }

    /**
     * Checks that at least one column is selected before printing or exporting.
     * @return {boolean} True when valid.
     */
    function ensureValid() {
      if (selectedCols().length) return true;
      ctx.dlg?.setError("Pick at least one column to include.");
      return false;
    }

    return ctx;
  }

  /**
   * Opens the Unified Print & Export Studio dialog for Admin or Viewer.
   * @param {!Object} opts Options (`role`, `getDoc`, optional `onCsv`, `adminSheets`, `busy`).
   * @return {?Object} Dialog handle, or null when no document is ready.
   */
  function open(opts) {
    var doc = opts.getDoc ? opts.getDoc() : null;
    if (!doc) return null;
    var role = opts.role || "viewer";
    var state = initialState(doc, role);
    var ctx = makeContext(doc, role, state, opts);
    var body = [
      PB.columnsSection(doc, state, { onChange: ctx.persist, defaultCols }),
      doc.kind === "reservation" && state.hasMark ? PB.marksSection(state, ctx.persist) : null,
      opts.adminSheets
        ? PB.adminSheetsSection(
            opts.adminSheets,
            (btn, task) => runSheetTask(ctx, btn, task),
            ctx.selectedCols,
          )
        : null,
    ];
    var foot = footerButtons(ctx);
    ctx.dlg = ui.dialog({
      title: "Print & export",
      subtitle: subtitleOf(doc),
      size: "md",
      className: "print-dialog",
      body,
      leadActions: foot.lead,
      actions: foot.actions,
    });
    return ctx.dlg;
  }

  App.printDialog = { open, defaultCols };
})(window.App);
