/**
 * Eager booking marks shell shared by Admin and Viewer: `word` formatter,
 * single-line Mark cell trigger button, Show marks column toggle, and lazy
 * loader for the `marks` dialog chunk (`App.marksDialog`).
 */
(function (App) {
  "use strict";

  var ui = App.ui;
  var h = ui.h;
  App.marks = App.marks || {};
  var M = App.marks;
  var SHOW_KEY = "forms.marks.show";
  var HIDDEN_CLASS = "marks-hidden";
  var shownCache = null;

  /**
   * Writes a mark for reading.
   * @param {?number} v The mark.
   * @param {number=} max Its maximum.
   * @return {string} The mark, `—` when there is none.
   */
  M.word = function (v, max) {
    return v === null || v === undefined ? "—" : max ? v + " / " + max : String(v);
  };

  /**
   * Builds editable multi-member / partial text and accessible description.
   * @param {!Object} view Marks view.
   * @param {!Object} c Counts (`teamLen`, `indLen`, `teamFilled`, `graded`, `membersLen`).
   * @return {{text: string, detail: string}} Visible text and spoken summary.
   */
  function progressSummary(view, c) {
    if (c.teamLen && c.indLen) {
      var head =
        view.teamSubtotal !== null
          ? "Team " + view.teamSubtotal + "/" + view.teamMax
          : "Team " + (c.teamFilled ? c.teamFilled + "/" + c.teamLen : "—/" + view.teamMax);
      var tWord = view.teamSubtotal ?? "partial";
      return {
        text: head + " · " + c.graded + "/" + c.membersLen,
        detail:
          `Team ${tWord} out of ${view.teamMax}, ` +
          `${c.graded} of ${c.membersLen} members graded`,
      };
    }
    var text = c.indLen
      ? c.graded + "/" + c.membersLen + " graded"
      : c.teamFilled + "/" + c.teamLen + " criteria";
    return { text, detail: text };
  }

  /**
   * Computes single-line button text, modifier class, and screen-reader label
   * for a booking's Mark table cell.
   * @param {!Object} view Marks view from the server.
   * @param {boolean} canEdit Whether this user can edit marks.
   * @param {string} subject Short label for `aria-label` (project or leader).
   * @return {{emptyRo: boolean, text: string, mod: string, label: string}} Cell model.
   */
  function cellModel(view, canEdit, subject) {
    var criteria = view?.criteria || [];
    var teamC = criteria.filter((c) => c.scope === MarkScope.TEAM);
    var indC = criteria.filter((c) => c.scope === MarkScope.INDIVIDUAL);
    var members = view?.members || [];
    var teamFilled = teamC.filter((c) => view.team?.[c.id] != null).length;
    var graded = members.filter((m) => indC.every((c) => m.values?.[c.id] != null)).length;
    var any = teamFilled > 0 || members.some((m) => indC.some((c) => m.values?.[c.id] != null));
    if (!any) {
      return {
        emptyRo: !canEdit,
        text: "Add mark",
        mod: "is-empty",
        label: "Add marks for " + subject,
      };
    }
    var done =
      teamFilled === teamC.length &&
      (!indC.length || (members.length > 0 && graded === members.length));
    var same =
      done &&
      members.length > 0 &&
      (!indC.length || members.every((m) => m.total === members[0].total));
    if (same && members[0].total !== null) {
      return {
        emptyRo: false,
        text: members[0].total + "/" + view.grandMax,
        mod: "is-done",
        label: "Marks for " + subject + ": " + members[0].total + " out of " + view.grandMax,
      };
    }
    if (!canEdit) {
      return { emptyRo: false, text: "View", mod: "is-ro", label: "View marks for " + subject };
    }
    var p = progressSummary(view, {
      teamLen: teamC.length,
      indLen: indC.length,
      teamFilled,
      graded,
      membersLen: members.length,
    });
    return {
      emptyRo: false,
      text: p.text,
      mod: done ? "is-done" : "is-partial",
      label: "Marks for " + subject + ": " + p.detail,
    };
  }

  /**
   * Opens the adaptive Mark Entry dialog, lazily loading the `marks` chunk on
   * published pages when not yet loaded.
   * @param {!Object} o Dialog options (`title`, `subtitle`, `view`, `canEdit`, `save`, `saved`).
   * @return {!Promise|undefined} Chunk load promise when lazy-loading.
   */
  M.open = function (o) {
    if (App.marksDialog) {
      App.marksDialog.open(o);
      return undefined;
    }
    return App.loadChunk("marks").then(() => App.marksDialog.open(o));
  };

  /**
   * Draws the Mark cell of a booking: single-line `.mark-btn`, or plain `—`
   * when read-only with no marks entered.
   * @param {!Object} o As `M.open` takes it, without `saved`.
   * @return {!Element} The table cell.
   */
  M.cell = function (o) {
    var td = h("td", { class: "col-mark" });
    var subject = String(o.title || "").replace(/^Marks\s*·\s*/, "") || "booking";
    /**
     * Paints the cell trigger from the latest marks view.
     * @param {!Object} view The marks view.
     */
    function show(view) {
      o.view = view;
      ui.clear(td);
      var m = cellModel(view, !!o.canEdit, subject);
      if (m.emptyRo) {
        td.appendChild(h("span", { class: "muted-note" }, "—"));
        return;
      }
      var btn = h(
        "button",
        { type: "button", class: "mark-btn " + m.mod, name: "marks-open", "aria-label": m.label },
        m.text,
      );
      btn.addEventListener("pointerenter", () => App.loadChunk("marks").catch(() => {}), {
        once: true,
      });
      btn.addEventListener("click", () => M.open(Object.assign({}, o, { saved: show })));
      td.appendChild(btn);
    }
    show(o.view);
    return td;
  };

  /**
   * Whether this browser shows the Mark column.
   * @return {boolean} True unless the viewer hid it.
   */
  M.shown = function () {
    try {
      var saved = localStorage.getItem(SHOW_KEY);
      if (saved === "hide" || saved === "show") return saved === "show";
    } catch {}
    return shownCache === null ? true : shownCache;
  };

  /**
   * Remembers whether the Mark column is shown in storage and in memory.
   * @param {boolean} on True to show it.
   */
  M.setShown = function (on) {
    shownCache = !!on;
    try {
      localStorage.setItem(SHOW_KEY, shownCache ? "show" : "hide");
    } catch {}
  };

  /**
   * Draws the switch that shows or hides the Mark column of a list.
   * @param {!Element} list The list whose column it switches.
   * @return {!Element} The switch.
   */
  M.toggle = function (list) {
    var box = h("input", { type: "checkbox", name: "show-marks", checked: M.shown() });
    box.addEventListener("change", () => {
      M.setShown(box.checked);
      list.classList.toggle(HIDDEN_CLASS, !box.checked);
    });
    list.classList.toggle(HIDDEN_CLASS, !box.checked);
    return h("label", { class: "check marks-toggle" }, box, "Show marks");
  };
})(window.App);
