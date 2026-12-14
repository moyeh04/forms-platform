/**
 * The toolbar of the Responses page: view switch, search with live filtered
 * count, status filter, Show marks pill, Refresh, and one unified `.split-action`
 * Print / Export control.
 */
(function (App) {
  "use strict";

  var [A, ui] = [App.admin, App.ui];
  var [R, h, icon] = [A.responses, ui.h, ui.icon];

  /**
   * Updates the live filtered result count beside the toolbar search input.
   * @param {!Object} p Responses page state.
   * @param {number} shown Visible item count after filtering.
   * @param {number} total Full item count before filtering.
   * @param {boolean} filtered True when search or status filter is active.
   */
  R.paintCount = function (p, shown, total, filtered) {
    if (!p.countEl) return;
    p.countEl.hidden = !filtered;
    p.countEl.textContent = filtered ? shown + " of " + total : "";
  };

  /**
   * Draws the search input, live filtered count, and status filter select.
   * @param {!Object} p Responses page state.
   * @return {!Array<!Element>} Filter controls.
   */
  function filters(p) {
    p.searchEl = ui.searchInput({
      value: p.state.q,
      onInput: function (v) {
        p.state.q = v;
        p.paint();
      },
    });
    p.countEl = h("span", {
      class: "toolbar-count",
      role: "status",
      "aria-live": "polite",
      hidden: true,
    });
    p.statusEl = ui.select(
      p.state.status,
      [["all", "All statuses"]].concat(A.SUB_STATUSES.map((s) => [s, A.SUB_LABEL[s]])),
      function (v) {
        p.state.status = v;
        p.paint();
      },
      { class: "toolbar-select", "aria-label": "Filter by status" },
    );
    if (p.parentForm && p.state.bookingTab === "unbooked") p.statusEl.hidden = true;
    return [p.searchEl, p.countEl, p.statusEl];
  }

  /**
   * Draws a menuitem button inside the split Print / Export dropdown.
   * @param {!Element} details Parent `<details>` closed on pick.
   * @param {string} name Button `name` attribute.
   * @param {string} label Visible menu label.
   * @param {function()} onclick Action callback.
   * @return {!Element} Menu item button.
   */
  function menuAction(details, name, label, onclick) {
    return h(
      "button",
      {
        type: "button",
        role: "menuitem",
        name,
        onclick: () => {
          details.open = false;
          onclick();
        },
      },
      label,
    );
  }

  /** Loads the lazy marks/print chunk in the background. */
  function prefetchPrintChunk() {
    App.loadChunk?.("marks")?.catch(() => {});
  }

  /**
   * Prefetches the lazy print/marks chunk once when a print trigger is hovered.
   * @param {!Element} el Interactive trigger element.
   */
  function warmPrintChunk(el) {
    ["pointerenter", "focus"].forEach((ev) =>
      el.addEventListener(ev, prefetchPrintChunk, { once: true }),
    );
  }

  /**
   * Builds Google Sheet & Drive PDF/Excel export items available for the form.
   * @param {!Object} form Active form.
   * @param {!Element} details Parent `<details>` closed on pick.
   * @param {!Element} busyBtn Visible split button marked busy while exporting.
   * @return {!Array<!Element>} Export menu items.
   */
  function sheetExportItems(form, details, busyBtn) {
    var days = form.slots?.days || [];
    var items = [];
    if (form.type === FormType.RESERVATION && days.length) {
      items.push(
        menuAction(details, "export-all-bookings", "All bookings overview", () =>
          R.printOut(busyBtn, "admin.print.reservations", form, {
            dayId: "all",
            includeEmpty: false,
          }),
        ),
        menuAction(details, "export-day-sheet", "Day sheet", () => R.daySheetDialog(form, days)),
      );
    }
    if (Rules.marksOn(form)) {
      items.push(
        menuAction(details, "export-marks-sheet", "Marks sheet", () =>
          R.printOut(busyBtn, "admin.print.marks", form),
        ),
      );
    }
    if (form.type === FormType.TEAM_REGISTRATION || form.type === FormType.TASK_SUBMISSION) {
      items.push(
        menuAction(details, "export-team-sheet", "Team list", () =>
          R.printOut(busyBtn, "admin.print.teamList", form),
        ),
      );
    }
    return items;
  }

  /**
   * Builds instant-file export items (Print Studio, Quick print, Excel, CSV).
   * @param {!Object} p Responses page state.
   * @param {!Element} details Parent `<details>` closed on pick.
   * @return {!Array<!Element>} Menu nodes.
   */
  function instantExportItems(p, details) {
    var form = p.form;
    var items = [
      h("span", { class: "menu-group-label" }, "Instant files"),
      menuAction(details, "print-menu-studio", "Print & export studio...", () =>
        R.openPrintStudio(p),
      ),
      menuAction(details, "print-menu-browser", "Quick print (Ctrl+P)", () =>
        App.printSheet?.withPrintChunk(() => App.printSheet.print()),
      ),
      menuAction(details, "export-xlsx-menu", "Export Excel (.xlsx)", () =>
        App.printSheet?.exportExcel(() => R.buildPrintDoc(p)),
      ),
      menuAction(details, "download-csv", "Download CSV", () => R.downloadCurrentCsv(p)),
    ];
    var isTeamOrTask =
      form.type === FormType.TEAM_REGISTRATION || form.type === FormType.TASK_SUBMISSION;
    if (isTeamOrTask && p.all.length) {
      var dlText =
        form.type === FormType.TASK_SUBMISSION ? "Download all tasks" : "Download all projects";
      items.push(
        menuAction(details, "download-all", dlText, () =>
          App.printSheet?.withPrintChunk(
            () => A.downloadAll(form),
            "Could not start download. Try again.",
          ),
        ),
      );
    }
    return items;
  }

  /**
   * Draws the unified `.split-action` Print / Export control and menu.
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
        onclick: () => R.openPrintStudio(p),
      },
      icon("printer", A.ICON_SIZE.LINE),
      "Print / Export",
    );
    warmPrintChunk(mainBtn);
    var menu = h("div", { class: "more-menu", role: "menu" });
    var summary = h(
      "summary",
      {
        class: "btn btn-quiet sm split-toggle",
        "aria-label": "More print and export options",
        "aria-haspopup": "menu",
      },
      h("span", { class: "split-caret", "aria-hidden": "true" }),
    );
    warmPrintChunk(summary);
    var details = h("details", { class: "more split-more" }, summary, menu);
    menu.append(...instantExportItems(p, details));
    var sheets = sheetExportItems(p.form, details, mainBtn);
    if (sheets.length) {
      menu.append(h("span", { class: "menu-group-label" }, "Google Sheet & Drive"), ...sheets);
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
    ui.clear(p.stats);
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
      var viewSwitch = App.progress.viewSwitch(form.slug, p.state.view, (v) => {
        p.state.view = v;
        viewSwitch.sync(v);
        p.paint();
      });
      filterItems.push(viewSwitch);
    }
    filterItems.push(...filters(p));
    if (Rules.marksOn(form)) filterItems.push(App.marks.showChip());
    var actions = [
      ui.toolButton({
        icon: "refresh",
        label: "Refresh",
        onclick: (e) => A.busy(e.currentTarget, p.reload),
      }),
      splitPrintAction(p),
    ];
    p.toolbar = h(
      "div",
      { class: "toolbar" },
      h("div", { class: "toolbar-filters" }, filterItems),
      h("div", { class: "toolbar-actions" }, actions),
    );
    return p.toolbar;
  };
})(window.App);
