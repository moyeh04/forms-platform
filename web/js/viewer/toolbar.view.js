/**
 * The toolbar of the instructor page: form picker (grouped by category when
 * multiple categories exist), booking views, Teams/Progress switch, live search
 * with filtered count, Show marks, Configure marks, Refresh, and Print Studio.
 */
(function (App) {
  "use strict";

  var V = App.viewer;
  var S = V.state;
  var ui = App.ui;
  var h = ui.h;
  var countEl = null;
  var searchEl = null;

  /** Prefetches the lazy print/marks chunk quietly in the background. */
  function prefetchPrintChunk() {
    App.loadChunk?.("marks")?.catch(() => {});
  }

  /**
   * Formats one form entry as a `[slug, label]` select option.
   * @param {!Object} f Form metadata record.
   * @return {!Array<string>} `[slug, displayLabel]`.
   */
  function formOption(f) {
    var caption = FormMetadata.caption(f);
    return [f.slug, f.title + (caption ? " (" + caption + ")" : "")];
  }

  /**
   * Draws the picker of forms shared with this link, grouped by category when
   * two or more categories are present.
   * @return {!Element} Form `<select>`.
   */
  function formPicker() {
    var buckets = ui.categoryBuckets(S.me.forms);
    var options =
      buckets.length >= 2
        ? buckets.map((b) => ({ label: b.label, options: b.cards.map(formOption) }))
        : S.me.forms.map(formOption);
    return ui.select(
      S.slug,
      options,
      function (v) {
        S.slug = v;
        S.mode = "auto";
        S.dayId = "";
        S.q = "";
        V.reload("", false);
      },
      { class: "toolbar-select", "aria-label": "Form" },
    );
  }

  /**
   * Draws the Day select for reservation `day` mode.
   * @param {!Object} d The data of the form.
   * @return {!Element} The day selector.
   */
  function daySelect(d) {
    return ui.select(
      S.dayId,
      d.days.map((x) => [x.id, x.label]),
      function (v) {
        S.dayId = v;
        V.applyView();
        V.paintBody();
      },
      { class: "toolbar-select", "aria-label": "Day" },
    );
  }

  /**
   * Draws the views of a booking form (Today when dated, By day, All) and the
   * Day picker when in `day` mode.
   * @param {!Object} d The data of the form.
   * @return {!Array<!Element>} The controls.
   */
  function reservationTools(d) {
    var dated = (d.days || []).some((x) => x.date);
    var modes = dated
      ? [
          { value: "today", label: "Today", dataset: { mode: "today" } },
          { value: "day", label: "By day", dataset: { mode: "day" } },
          { value: "all", label: "All", dataset: { mode: "all" } },
        ]
      : [
          { value: "day", label: "By day", dataset: { mode: "day" } },
          { value: "all", label: "All", dataset: { mode: "all" } },
        ];
    var daySel = S.mode === "day" ? daySelect(d) : null;
    var seg = ui.segmented({
      items: modes,
      value: S.mode,
      label: "View",
      onPick: function (mode) {
        S.mode = mode;
        if (mode === "day" && !S.dayId && d.days[0]) S.dayId = d.days[0].id;
        V.applyView();
        if (S.mode !== "day") {
          if (daySel) daySel.remove();
          daySel = null;
        } else if (!daySel) {
          daySel = daySelect(d);
          seg.after(daySel);
        } else {
          daySel.value = S.dayId;
        }
        V.paintBody();
      },
    });
    return daySel ? [seg, daySel] : [seg];
  }

  /**
   * Draws the Configure marks button for links allowed to edit mark criteria.
   * @param {!Object} d The data of the form.
   * @return {!Element} The button.
   */
  function configureMarksButton(d) {
    var btn = ui.toolButton({
      name: "configure-marks",
      icon: "edit",
      label: "Configure marks",
      onclick: function () {
        App.marks.openConfig({
          title: "Configure marks",
          subtitle: d.form.title,
          marks: d.marksConfig || d.marks,
          usage: d.marksUsage,
          base: d.marksBase || "",
          save: (next, base) =>
            V.call("viewer.marks.config", { slug: d.form.slug, marks: next, base }),
          onSaved: () => V.reload("Mark criteria saved", true),
          onReload: () => V.reload("Loaded latest marks", true),
        });
      },
    });
    btn.addEventListener("pointerenter", prefetchPrintChunk, { once: true });
    return btn;
  }

  /**
   * Updates the live filtered result count beside the search field.
   * @param {number} shown Visible item count after filtering.
   * @param {number} total Full item count before search.
   * @param {boolean} filtered True when search is active.
   */
  V.setCount = function (shown, total, filtered) {
    if (!countEl) return;
    countEl.hidden = !filtered;
    countEl.textContent = filtered ? shown + " of " + total : "";
  };

  /** Clears active search filters, repaints the body, and refocuses search. */
  V.clearFilters = function () {
    S.q = "";
    if (searchEl) searchEl.value = "";
    V.paintBody();
    if (searchEl) searchEl.focus();
  };

  /**
   * Builds the right-hand action buttons (Configure marks, Refresh, Print).
   * @param {!Object} d The data of the form.
   * @return {!Array<!Element>} Action buttons.
   */
  function actionButtons(d) {
    var printBtn = ui.toolButton({
      name: "print",
      icon: "printer",
      label: "Print / Export",
      onclick: V.openPrintStudio,
    });
    printBtn.addEventListener("pointerenter", prefetchPrintChunk, { once: true });
    printBtn.addEventListener("focus", prefetchPrintChunk, { once: true });
    var items = [];
    if (d.kind === "reservation" && d.canConfigureMarks) items.push(configureMarksButton(d));
    items.push(
      ui.toolButton({
        name: "refresh",
        icon: "refresh",
        label: "Refresh",
        onclick: () => V.reload("Updated", true),
      }),
      printBtn,
    );
    return items;
  }

  /**
   * Draws the toolbar of the open form.
   * @param {!Object} d The data of the form.
   * @return {!Element} The toolbar.
   */
  V.toolbar = function (d) {
    var filterItems = [];
    if (S.me.forms.length > 1) filterItems.push(formPicker());
    if (d.kind === "reservation") filterItems.push(...reservationTools(d));
    if (d.milestones) {
      var switcher = App.progress.viewSwitch(S.slug, V.view(), function (v) {
        S.views[S.slug] = v;
        switcher.sync(v);
        V.paintBody();
      });
      filterItems.push(switcher);
    }
    searchEl = ui.searchInput({
      value: S.q,
      onInput: (v) => ((S.q = v), V.paintBody()),
    });
    countEl = h("span", {
      class: "toolbar-count",
      role: "status",
      "aria-live": "polite",
      hidden: true,
    });
    filterItems.push(searchEl, countEl);
    if (d.kind === "reservation" && d.columns.some((c) => c.id === "mark")) {
      filterItems.push(App.marks.showChip(() => V.resetPrint?.()));
      prefetchPrintChunk();
    }
    return h(
      "div",
      { class: "toolbar" },
      h("div", { class: "toolbar-filters" }, filterItems),
      h("div", { class: "toolbar-actions" }, actionButtons(d)),
    );
  };
})(window.App);
