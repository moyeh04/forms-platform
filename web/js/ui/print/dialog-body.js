/**
 * Body section builders (`App.printDialogBody`) for the Unified Print & Export
 * Studio `<dialog>`: Column Picker checkboxes, Marks layout toggles, and
 * Admin Google Sheet & Drive PDF / Excel panel.
 */
(function (App) {
  "use strict";

  var h = App.ui.h;

  /**
   * Draws one labelled checkbox item.
   * @param {{name: string, value: string, label: string, checked: boolean}} cfg Field props.
   * @param {function(boolean)} onchange Change handler.
   * @return {!Element} Label element containing checkbox.
   */
  function checkBox(cfg, onchange) {
    return h(
      "label",
      { class: "print-check" },
      h("input", {
        type: "checkbox",
        name: cfg.name,
        value: cfg.value,
        checked: cfg.checked,
        onchange: (e) => onchange(e.target.checked),
      }),
      h("span", null, cfg.label),
    );
  }

  /**
   * Draws a small quiet button for the dialog.
   * @param {string} cls CSS classes.
   * @param {string} name Button name.
   * @param {string} text Label text.
   * @param {function(!Event)} onclick Click handler.
   * @return {!Element} Button element.
   */
  function button(cls, name, text, onclick) {
    return h("button", { type: "button", class: cls, name, onclick }, text);
  }

  /**
   * Builds the Column Picker section with Select all and Reset defaults tools.
   * @param {!Object} doc Print document.
   * @param {!Object} state Dialog state (`cols`).
   * @param {{onChange: function(), defaultCols: function(!Object): !Array<string>}} hooks Hooks.
   * @return {!Element} Column picker section.
   */
  function columnsSection(doc, state, hooks) {
    var inputs = [];
    var cols = doc.columns || [];
    var grid = h(
      "div",
      { class: "print-col-grid" },
      cols.map((c) => {
        var lbl = checkBox(
          { name: "print-col", value: c.id, label: c.label, checked: state.cols.has(c.id) },
          (on) => {
            if (on) state.cols.add(c.id);
            else state.cols.delete(c.id);
            hooks.onChange();
          },
        );
        inputs.push(lbl.querySelector("input"));
        return lbl;
      }),
    );
    /**
     * Applies a chosen set of column ids to the checkboxes and persists them.
     * @param {!Array<string>} list Selected column ids.
     */
    function sync(list) {
      state.cols = new Set(list);
      inputs.forEach((inp) => {
        inp.checked = state.cols.has(inp.value);
      });
      hooks.onChange();
    }
    var tools = h(
      "div",
      { class: "print-col-tools" },
      button("print-link-btn", "print-cols-all", "Select all", () => sync(cols.map((c) => c.id))),
      button("print-link-btn", "print-cols-reset", "Reset defaults", () =>
        sync(hooks.defaultCols(doc)),
      ),
    );
    return h(
      "section",
      null,
      h("div", { class: "print-sec-head" }, h("h3", null, "Columns to include"), tools),
      grid,
    );
  }

  /**
   * Builds the reservation marks layout toggles (`Marks sheet` + overview opt-in).
   * @param {!Object} state Dialog state (`showMarks`, `includeOverview`).
   * @param {function()} onChange Persists preferences on toggle.
   * @return {!Element} Marks layout section.
   */
  function marksSection(state, onChange) {
    var overview = checkBox(
      {
        name: "print-include-overview",
        value: "overview",
        label: "Include booking schedule overview",
        checked: state.includeOverview,
      },
      (on) => {
        state.includeOverview = on;
        onChange();
      },
    );
    var overInp = overview.querySelector("input");
    overInp.disabled = !state.showMarks;
    var marks = checkBox(
      {
        name: "print-show-marks",
        value: "marks",
        label: "Print marks sheet",
        checked: state.showMarks,
      },
      (on) => {
        state.showMarks = on;
        overInp.disabled = !on;
        onChange();
      },
    );
    var note =
      "Marks sheet prints one color-coded table per day with merged team rows. " +
      "Leave overview off unless you also want the flat booking schedule.";
    return h(
      "section",
      null,
      h("div", { class: "print-sec-head" }, h("h3", null, "Marks layout")),
      h("div", { class: "print-marks-box" }, marks, overview, h("p", { class: "help" }, note)),
    );
  }

  /**
   * Builds the single-day Google Sheet picker row for reservation forms.
   * @param {!Object} sheets Admin sheets descriptor (`days`, `daySheet`).
   * @param {function(!Element, function(): !Promise)} runBusy Async busy runner.
   * @param {function(): !Array<string>} selectedCols Returns checked column ids.
   * @return {?Element} Day sheet row, or null when no days exist.
   */
  function daySheetRow(sheets, runBusy, selectedCols) {
    if (!sheets.daySheet || !sheets.days?.length) return null;
    var dayId = sheets.days[0].id;
    var includeEmpty = false;
    var daySel = h(
      "select",
      {
        class: "select",
        name: "studio-day",
        "aria-label": "Day to print",
        onchange: (e) => {
          dayId = e.target.value;
        },
      },
      sheets.days.map((d) => h("option", { value: d.id }, d.label)),
    );
    var emptyChk = checkBox(
      { name: "studio-empty", value: "empty", label: "Include empty slots", checked: false },
      (on) => {
        includeEmpty = on;
      },
    );
    var go = button("btn btn-quiet sm", "studio-day-sheet", "Day sheet", (e) =>
      runBusy(e.currentTarget, () =>
        sheets.daySheet({ dayId, includeEmpty, columns: selectedCols() }),
      ),
    );
    return h("div", { class: "print-day-row" }, daySel, emptyChk, go);
  }

  /**
   * Builds the Admin-only Google Sheet & Drive PDF / Excel panel.
   * @param {!Object} sheets Admin sheet callbacks and timetable days.
   * @param {function(!Element, function(): !Promise)} runBusy Async busy runner.
   * @param {function(): !Array<string>} selectedCols Returns checked column ids.
   * @return {!Element} Admin Google Sheets section.
   */
  function adminSheetsSection(sheets, runBusy, selectedCols) {
    var specs = [
      ["allBookings", "studio-all-bookings", "All bookings overview"],
      ["marks", "studio-marks-sheet", "Marks sheet"],
      ["teamList", "studio-team-list", "Team list"],
    ];
    var buttons = specs
      .filter((s) => !!sheets[s[0]])
      .map((s) =>
        button("btn btn-quiet sm", s[1], s[2], (e) =>
          runBusy(e.currentTarget, () => sheets[s[0]](selectedCols())),
        ),
      );
    var help = "Builds a styled tab in the form's Google Sheet with PDF and Excel download links.";
    return h(
      "section",
      null,
      h("div", { class: "print-sec-head" }, h("h3", null, "Google Sheet & Drive PDF / Excel")),
      h(
        "div",
        { class: "print-sheets-box" },
        h("p", { class: "help" }, help),
        buttons.length ? h("div", { class: "print-sheets-row" }, buttons) : null,
        daySheetRow(sheets, runBusy, selectedCols),
      ),
    );
  }

  App.printDialogBody = { columnsSection, marksSection, adminSheetsSection };
})(window.App);
