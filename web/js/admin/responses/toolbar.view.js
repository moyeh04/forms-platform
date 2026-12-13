/**
 * The toolbar of the Responses page: view switch, search, status filter,
 * Show marks pill, Refresh, and one unified `.split-action` Print / Export
 * control separating instant files from Google Sheet & Drive PDF exports.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var R = A.responses;
  var ui = App.ui;
  var h = ui.h;
  var icon = ui.icon;

  /**
   * Draws a small quiet button with an icon.
   * @param {string} iconName Icon name.
   * @param {string} text Label text.
   * @param {function(!Event)} onclick Click handler.
   * @param {string=} name Optional button name.
   * @return {!Element} Button element.
   */
  function toolButton(iconName, text, onclick, name) {
    return h(
      "button",
      { type: "button", class: "btn btn-quiet sm", name: name, onclick: onclick },
      icon(iconName, A.ICON_SIZE.LINE),
      text,
    );
  }

  /**
   * Draws the Show marks pill toggle and keeps `.marks-host` and print synced.
   * @return {!Element} Chip toggle button.
   */
  function showMarksChip() {
    var shown = App.marks.shown();
    var btn = h(
      "button",
      {
        type: "button",
        class: "chip-toggle",
        name: "show-marks",
        "aria-pressed": shown ? "true" : "false",
        onclick: function () {
          shown = !shown;
          App.marks.setShown(shown);
          btn.setAttribute("aria-pressed", shown ? "true" : "false");
          document.querySelectorAll(".marks-host").forEach((el) => {
            el.classList.toggle("marks-hidden", !shown);
          });
          if (App.printSheet) App.printSheet.reset();
        },
      },
      icon("eye", A.ICON_SIZE.LINE),
      "Show marks",
    );
    return btn;
  }

  /**
   * Draws the search input and status filter select.
   * @param {!Object} p Responses page state.
   * @return {!Array<!Element>} Filter controls.
   */
  function filters(p) {
    var search = h("input", {
      class: "input toolbar-search",
      type: "search",
      name: "search",
      value: p.state.q,
      placeholder: "Search name, code, phone, project",
      "aria-label": "Search",
      oninput: function (e) {
        p.state.q = e.target.value;
        p.paint();
      },
    });
    var statusSel = A.select(
      p.state.status,
      [["all", "All statuses"]].concat(A.SUB_STATUSES.map((s) => [s, A.SUB_LABEL[s]])),
      function (v) {
        p.state.status = v;
        p.paint();
      },
    );
    statusSel.classList.add("toolbar-select");
    statusSel.setAttribute("aria-label", "Filter by status");
    if (p.parentForm && p.state.bookingTab === "unbooked") statusSel.hidden = true;
    return [search, statusSel];
  }

  /**
   * Draws a menuitem button inside the split Print / Export dropdown.
   * @param {string} name Button `name` attribute.
   * @param {string} label Visible menu label.
   * @param {function(!Event)} onclick Click handler.
   * @return {!Element} Menu item button.
   */
  function menuAction(name, label, onclick) {
    return h("button", { type: "button", role: "menuitem", name: name, onclick: onclick }, label);
  }

  /**
   * Builds Google Sheet & Drive PDF export menu items available for the form.
   * @param {!Object} form Active form.
   * @param {!Element} details Parent `<details>` closed on pick.
   * @param {!Element} busyBtn Visible split button marked busy while exporting.
   * @return {!Array<!Element>} Export menu items.
   */
  function sheetExportItems(form, details, busyBtn) {
    var days = form.slots?.days || [];
    var suffix = " (Google Sheet & PDF)";
    var items = [];
    if (form.type === FormType.RESERVATION && days.length) {
      items.push(
        menuAction("export-day-sheet", "Day sheet" + suffix, () => {
          details.open = false;
          R.daySheetDialog(form, days);
        }),
      );
    }
    if (Rules.marksOn(form)) {
      items.push(
        menuAction("export-marks-sheet", "Marks sheet" + suffix, () => {
          details.open = false;
          R.printOut(busyBtn, "admin.print.marks", form);
        }),
      );
    }
    if (form.type === FormType.TEAM_REGISTRATION || form.type === FormType.TASK_SUBMISSION) {
      items.push(
        menuAction("export-team-sheet", "Team list" + suffix, () => {
          details.open = false;
          R.printOut(busyBtn, "admin.print.teamList", form);
        }),
      );
    }
    return items;
  }

  /**
   * Builds instant-file export items (browser print, CSV, and Download all).
   * @param {!Object} p Responses page state.
   * @param {!Element} details Parent `<details>` closed on pick.
   * @return {!Array<!Element>} Menu nodes.
   */
  function instantExportItems(p, details) {
    var form = p.form;
    var items = [
      h("span", { class: "menu-group-label" }, "Instant files"),
      menuAction("print-menu-browser", "Print or save PDF (Ctrl+P)", function () {
        details.open = false;
        if (App.printSheet) App.printSheet.print();
      }),
      menuAction("download-csv", "Download CSV", function () {
        details.open = false;
        R.downloadCsv(form, p.filtered());
      }),
    ];
    var isTeamOrTask =
      form.type === FormType.TEAM_REGISTRATION || form.type === FormType.TASK_SUBMISSION;
    if (isTeamOrTask && p.all.length) {
      var dlText =
        form.type === FormType.TASK_SUBMISSION ? "Download all tasks" : "Download all projects";
      items.push(
        menuAction("download-all", dlText, function () {
          details.open = false;
          A.downloadAll(form);
        }),
      );
    }
    return items;
  }

  /**
   * Draws the unified `.split-action` Print / PDF control and export menu.
   * @param {!Object} p Responses page state.
   * @return {!Element} Split action container.
   */
  function splitPrintAction(p) {
    var mainBtn = h(
      "button",
      {
        type: "button",
        class: "btn btn-quiet sm split-main",
        name: "print-page",
        onclick: () => App.printSheet?.print(),
      },
      icon("printer", A.ICON_SIZE.LINE),
      "Print / PDF",
    );
    var menu = h("div", { class: "more-menu", role: "menu" });
    var details = h(
      "details",
      { class: "more split-more" },
      h(
        "summary",
        {
          class: "btn btn-quiet sm split-toggle",
          "aria-label": "More print and export options",
          "aria-haspopup": "menu",
        },
        h("span", { class: "split-caret", "aria-hidden": "true" }),
      ),
      menu,
    );
    menu.append(...instantExportItems(p, details));
    var sheets = sheetExportItems(p.form, details, mainBtn);
    if (sheets.length) {
      menu.append(h("span", { class: "menu-group-label" }, "Google Sheet & Drive PDF"), ...sheets);
    }
    return h("div", { class: "split-action" }, mainBtn, details);
  }

  /**
   * Draws one number of the stats line.
   * @param {number} n The number.
   * @param {string} label What it counts.
   * @param {!Object=} attrs More attributes.
   * @return {!Element} The stat.
   */
  function stat(n, label, attrs) {
    return h("span", Object.assign({ class: "stat" }, attrs), h("b", null, String(n)), label);
  }

  /**
   * Draws the stats line: total, people, unbooked count, and active statuses.
   * @param {!Object} p The page.
   */
  R.paintStats = function (p) {
    App.ui.clear(p.stats);
    var tip = "Leaders and members. A student code is counted once.";
    p.stats.append(
      stat(p.all.length, "Total"),
      stat(Rules.countPeople(p.form, p.all), "People", { title: tip, dataset: { stat: "people" } }),
    );
    if (p.parentForm && Array.isArray(p.unbooked)) {
      p.stats.appendChild(stat(p.unbooked.length, "Not booked", { dataset: { stat: "unbooked" } }));
    }
    A.SUB_STATUSES.forEach((st) => {
      var n = p.all.filter((s) => s.status === st).length;
      if (n) p.stats.appendChild(stat(n, A.SUB_LABEL[st]));
    });
  };

  /**
   * Draws the toolbar of the Responses page.
   * @param {!Object} p The page: form, all, state, paint, reload and filtered.
   * @return {!Element} The toolbar.
   */
  R.toolbar = function (p) {
    var form = p.form;
    var filterItems = [];
    if (p.parentForm && Array.isArray(p.unbooked)) filterItems.push(R.bookingSwitch(p));
    if (Rules.progressOn(form)) {
      filterItems.push(
        App.progress.viewSwitch(form.slug, p.state.view, function (v) {
          p.state.view = v;
          p.toolbar.replaceWith(R.toolbar(p));
          p.toolbar.querySelector('.seg-btn[name="view-' + v + '"]')?.focus?.();
          p.paint();
        }),
      );
    }
    filterItems.push(...filters(p));
    if (Rules.marksOn(form)) filterItems.push(showMarksChip());

    var actionItems = [
      toolButton("refresh", "Refresh", function (e) {
        A.busy(e.currentTarget, p.reload);
      }),
      splitPrintAction(p),
    ];
    p.toolbar = h(
      "div",
      { class: "toolbar" },
      h("div", { class: "toolbar-filters" }, filterItems),
      h("div", { class: "toolbar-actions" }, actionItems),
    );
    return p.toolbar;
  };
})(window.App);
