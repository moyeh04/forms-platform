/**
 * The toolbar of the instructor page: the form picker when the link shows
 * more than one form, the views of a booking form, Teams or Progress when
 * the link sees progress, the search, Refresh and Print.
 */
(function (App) {
  "use strict";

  var V = App.viewer;
  var S = V.state;
  var ui = App.ui;
  var h = ui.h;
  var icon = ui.icon;

  /** The size of a toolbar icon. */
  var TOOL_ICON = 16;

  /**
   * Draws a select.
   *
   * @param {string} value The picked value.
   * @param {!Array<!Array<string>>} options Each option as [value, text].
   * @param {function(string)} onchange What a pick does.
   * @return {!Element} The select.
   */
  V.select = function (value, options, onchange) {
    return h(
      "select",
      {
        class: "select",
        onchange: function (e) {
          onchange(e.target.value);
        },
      },
      options.map(function (o) {
        return h("option", { value: o[0], selected: String(o[0]) === String(value) }, o[1]);
      }),
    );
  };

  /**
   * Draws the picker of the forms the link shows.
   *
   * @return {!Element} The picker.
   */
  function formPicker() {
    var sel = V.select(
      S.slug,
      S.me.forms.map(function (f) {
        var caption = FormMetadata.caption(f);
        return [f.slug, f.title + (caption ? " (" + caption + ")" : "")];
      }),
      function (v) {
        S.slug = v;
        S.mode = "auto";
        S.dayId = "";
        S.q = "";
        V.reload("", false);
      },
    );
    sel.classList.add("toolbar-select");
    sel.setAttribute("aria-label", "Form");
    return sel;
  }

  /**
   * Draws one segmented button of a booking view mode.
   *
   * @param {!Object} d The data of the form.
   * @param {!Array<string>} m The view, as [mode, label].
   * @return {!Element} The button.
   */
  function modeButton(d, m) {
    return h(
      "button",
      {
        type: "button",
        class: "seg-btn",
        dataset: { mode: m[0] },
        "aria-pressed": S.mode === m[0] ? "true" : "false",
        onclick: function () {
          S.mode = m[0];
          if (m[0] === "day" && !S.dayId && d.days[0]) S.dayId = d.days[0].id;
          V.applyView();
          V.render();
          document.querySelector('.seg-btn[data-mode="' + m[0] + '"]')?.focus?.();
        },
      },
      m[1],
    );
  }

  /**
   * Draws the views of a booking form (Today when a day is dated, By day,
   * All) inside a segmented control and, by day, the picker of the day.
   *
   * @param {!Object} d The data of the form.
   * @return {!Array<!Element>} The controls.
   */
  function reservationTools(d) {
    var dated = (d.days || []).some(function (x) {
      return x.date;
    });
    var modes = [];
    if (dated) modes.push(["today", "Today"]);
    modes.push(["day", "By day"], ["all", "All"]);
    var out = [
      h(
        "div",
        { class: "seg-control", role: "group", "aria-label": "View" },
        modes.map((m) => modeButton(d, m)),
      ),
    ];
    if (S.mode === "day") {
      var sel = V.select(
        S.dayId,
        d.days.map(function (x) {
          return [x.id, x.label];
        }),
        function (v) {
          S.dayId = v;
          V.applyView();
          V.render();
        },
      );
      sel.classList.add("toolbar-select");
      sel.setAttribute("aria-label", "Day");
      out.push(sel);
    }
    return out;
  }

  /**
   * Draws the Show marks pill toggle and keeps `.marks-host` and print synced.
   *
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
          V.resetPrint?.();
        },
      },
      icon("eye", TOOL_ICON),
      "Show marks",
    );
    return btn;
  }

  /**
   * Draws a quiet button with an icon.
   *
   * @param {string} name Its name.
   * @param {string} glyph Its icon.
   * @param {string} label Its text.
   * @param {function()} onclick What it does.
   * @return {!Element} The button.
   */
  function toolButton(name, glyph, label, onclick) {
    return h(
      "button",
      {
        type: "button",
        class: "btn btn-quiet sm",
        name: name,
        onclick: onclick,
      },
      icon(glyph, TOOL_ICON),
      label,
    );
  }

  /**
   * Draws the toolbar of the open form.
   *
   * @param {!Object} d The data of the form.
   * @return {!Element} The toolbar.
   */
  V.toolbar = function (d) {
    var filterItems = [];
    if (S.me.forms.length > 1) filterItems.push(formPicker());
    if (d.kind === "reservation") filterItems.push(...reservationTools(d));
    if (d.milestones) {
      filterItems.push(
        App.progress.viewSwitch(S.slug, V.view(), function (v) {
          S.views[S.slug] = v;
          V.render();
          document.querySelector('.seg-btn[name="view-' + v + '"]')?.focus?.();
        }),
      );
    }
    filterItems.push(
      h("input", {
        class: "input toolbar-search",
        type: "search",
        name: "search",
        placeholder: "Search name, code, phone, project",
        "aria-label": "Search",
        value: S.q,
        oninput: function (e) {
          S.q = e.target.value;
          V.paintBody();
        },
      }),
    );
    var hasMarks = d.kind === "reservation" && d.columns.some((c) => c.id === "mark");
    if (hasMarks) filterItems.push(showMarksChip());
    var actionItems = [
      toolButton("refresh", "refresh", "Refresh", function () {
        V.reload("Updated", true);
      }),
      toolButton("print", "printer", "Print / PDF", V.print),
    ];
    return h(
      "div",
      { class: "toolbar" },
      h("div", { class: "toolbar-filters" }, filterItems),
      h("div", { class: "toolbar-actions" }, actionItems),
    );
  };
})(window.App);
