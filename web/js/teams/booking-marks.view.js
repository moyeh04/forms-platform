/**
 * The marks of a booking, drawn the same way on the dashboard and on the
 * instructor page: the Mark cell of a booking row, the dialog with the team
 * mark and one individual mark per member, and the switch that shows or
 * hides the Mark column. Each page passes its own `save`.
 */
(function (App) {
  "use strict";

  var ui = App.ui;
  var h = ui.h;
  App.marks = App.marks || {};
  var M = App.marks;

  /** Where the page keeps whether the Mark column is shown. */
  var SHOW_KEY = "forms.marks.show";

  /** The class of a list whose Mark column is hidden. */
  var HIDDEN_CLASS = "marks-hidden";

  /** In-memory fallback for Mark column visibility when storage is blocked. */
  var shownCache = null;

  /**
   * Writes a mark for reading.
   *
   * @param {?number} v The mark.
   * @param {number=} max Its maximum.
   * @return {string} The mark, `—` when there is none.
   */
  M.word = function (v, max) {
    if (v === null || v === undefined) return "—";
    return max ? v + " / " + max : String(v);
  };

  /**
   * Gives the short line of a booking's marks for its cell.
   *
   * @param {!Object} view The marks, as `Rules.bookingMarksView` gives them.
   * @return {string} The team mark, or `Add mark` when there is none.
   */
  function cellText(view) {
    var any = view.team !== null || view.members.some((m) => m.mark !== null);
    if (!any) return "Add mark";
    return "Team " + M.word(view.team, view.teamMax);
  }

  /**
   * Draws a number box for one mark.
   *
   * @param {{name: string, value: ?number, max: number, label: string}} b
   *     Its name, mark, maximum, and what it is for, read by screen readers.
   * @param {boolean} canEdit False to draw it read-only.
   * @return {!HTMLInputElement} The box.
   */
  function markBox(b, canEdit) {
    return h("input", {
      class: "input mark-input",
      type: "number",
      inputmode: "decimal",
      min: "0",
      max: String(b.max),
      step: "any",
      name: b.name,
      value: b.value === null ? "" : String(b.value),
      "aria-label": b.label,
      readonly: !canEdit,
    });
  }

  /**
   * Draws the table of the members with their individual marks and totals.
   *
   * @param {!Object} view The marks.
   * @param {boolean} canEdit Whether the marks can be changed.
   * @return {{node: !Element, boxes: !Array<!HTMLInputElement>}} The table
   *     and its boxes, in member order.
   */
  function memberTable(view, canEdit) {
    var boxes = [];
    var total = view.teamMax + view.individualMax;
    var rows = view.members.map(function (m, i) {
      var box = markBox(
        {
          name: "member-" + i,
          value: m.mark,
          max: view.individualMax,
          label: "Individual mark of " + (m.name || "member " + (i + 1)),
        },
        canEdit,
      );
      boxes.push(box);
      return h(
        "tr",
        null,
        h("td", { class: "nm" }, h("bdi", { lang: "ar" }, m.name || "—"), m.leader ? " ★" : ""),
        h("td", { class: "mono" }, m.code),
        h("td", null, box),
        h("td", { class: "mono" }, M.word(m.total, total)),
      );
    });
    var node = h(
      "table",
      { class: "mini mark-table" },
      h(
        "thead",
        null,
        h(
          "tr",
          null,
          h("th", { scope: "col" }, "Member"),
          h("th", { scope: "col" }, "Code"),
          h("th", { scope: "col" }, "Individual / " + view.individualMax),
          h("th", { scope: "col" }, "Total"),
        ),
      ),
      h("tbody", null, rows),
    );
    return { node: node, boxes: boxes };
  }

  /**
   * Opens the marks of a booking. Save sends the team mark and every
   * individual mark, then draws the saved marks again.
   *
   * @param {!Object} o `title`, `view`, `canEdit`, `save(change)` giving
   *     a promise of the saved marks, and `saved(view)`.
   */
  M.open = function (o) {
    var team = markBox(
      { name: "team", value: o.view.team, max: o.view.teamMax, label: "Team mark" },
      o.canEdit,
    );
    var d = {
      why: h("p", { class: "error", role: "alert", hidden: true }),
      team: team,
      members: memberTable(o.view, o.canEdit),
      save: o.canEdit
        ? h(
            "button",
            { type: "button", class: "btn btn-primary", name: "marks-save" },
            "Save marks",
          )
        : null,
      close: h(
        "button",
        { type: "button", class: "btn btn-quiet", name: "marks-close" },
        o.canEdit ? "Cancel" : "Close",
      ),
    };
    var dialog = h(
      "dialog",
      { class: "dialog marks-dialog", closedby: "any", "aria-label": o.title },
      h("h2", { class: "dialog-title" }, o.title),
      h(
        "label",
        { class: "field-row" },
        h("span", { class: "label" }, "Team mark, out of " + o.view.teamMax),
        team,
      ),
      h("div", { class: "scroll-x" }, d.members.node),
      d.why,
      h("div", { class: "dialog-actions" }, d.close, d.save),
    );
    d.close.addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => dialog.remove());
    if (d.save) d.save.addEventListener("click", sendMarks.bind(null, o, d, dialog));
    document.body.appendChild(dialog);
    dialog.showModal();
  };

  /**
   * Saves the marks in the dialog, then closes it, or shows why not.
   *
   * @param {!Object} o As `M.open` takes it.
   * @param {!Object} d The parts of the dialog: `why`, `team`, `members`
   *     and `save`.
   * @param {!HTMLDialogElement} dialog The dialog.
   */
  function sendMarks(o, d, dialog) {
    d.save.disabled = true;
    d.why.hidden = true;
    o.save({ team: d.team.value, members: d.members.boxes.map((b) => b.value) })
      .then(function (view) {
        o.saved(view);
        dialog.close();
      })
      .catch(function (e) {
        d.why.textContent = e?.message || "Not saved.";
        d.why.hidden = false;
        d.save.disabled = false;
      });
  }

  /**
   * Draws the Mark cell of a booking: a button that opens its marks.
   *
   * @param {!Object} o As `M.open` takes it, without `saved`.
   * @return {!Element} The cell.
   */
  M.cell = function (o) {
    var btn = h("button", { type: "button", class: "btn btn-quiet sm", name: "marks-open" });
    /**
     * Shows the marks on the button.
     *
     * @param {!Object} view The marks.
     */
    function show(view) {
      o.view = view;
      btn.textContent = cellText(view);
    }
    show(o.view);
    btn.addEventListener("click", function () {
      M.open(Object.assign({}, o, { saved: show }));
    });
    return h("td", { class: "col-mark" }, btn);
  };

  /**
   * Whether this browser shows the Mark column.
   *
   * @return {boolean} True unless the viewer hid it.
   */
  M.shown = function () {
    try {
      var saved = localStorage.getItem(SHOW_KEY);
      if (saved === "hide") return false;
      if (saved === "show") return true;
    } catch {
      // Fall through to in-memory preference.
    }
    return shownCache === null ? true : shownCache;
  };

  /**
   * Remembers whether the Mark column is shown in storage and in memory.
   *
   * @param {boolean} on True to show it.
   */
  M.setShown = function (on) {
    shownCache = !!on;
    try {
      localStorage.setItem(SHOW_KEY, shownCache ? "show" : "hide");
    } catch {
      // Keep in-memory preference when storage is blocked.
    }
  };

  /**
   * Shows or hides the Mark column of a list.
   *
   * @param {!Element} list The list.
   * @param {boolean} on True to show it.
   */
  function apply(list, on) {
    list.classList.toggle(HIDDEN_CLASS, !on);
  }

  /**
   * Draws the switch that shows or hides the Mark column of a list; this
   * browser remembers the choice.
   *
   * @param {!Element} list The list whose column it switches.
   * @return {!Element} The switch.
   */
  M.toggle = function (list) {
    var box = h("input", { type: "checkbox", name: "show-marks", checked: M.shown() });
    box.addEventListener("change", function () {
      M.setShown(box.checked);
      apply(list, box.checked);
    });
    apply(list, box.checked);
    return h("label", { class: "check marks-toggle" }, box, "Show marks");
  };
})(window.App);
