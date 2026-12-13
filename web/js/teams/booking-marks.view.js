/**
 * Eager booking marks shell shared by Admin and Viewer: `word` formatter,
 * single-line Mark cell trigger button, Show marks preference, and lazy
 * loader for the `marks` dialog chunk (`App.marksDialog`).
 */
(function (App) {
  "use strict";

  var ui = App.ui;
  var h = ui.h;
  App.marks = App.marks || {};
  var M = App.marks;
  var SHOW_KEY = "forms.marks.show";
  var shownCache = null;
  var opening = false;

  /**
   * Reads an own property value from a plain score map, or null.
   * @param {?Object} obj Score map.
   * @param {string} key Criterion id.
   * @return {*} Value, or null when missing.
   */
  function ownVal(obj, key) {
    return obj && Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : null;
  }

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
      var hasSub = view.teamSubtotal !== null;
      var head = hasSub
        ? "Team " + view.teamSubtotal + "/" + view.teamMax
        : "Team " + (c.teamFilled ? c.teamFilled + "/" + c.teamLen + " crit" : "—/" + view.teamMax);
      var spokenHead = hasSub
        ? `Team ${view.teamSubtotal} out of ${view.teamMax}`
        : c.teamFilled
          ? `${c.teamFilled} of ${c.teamLen} team criteria entered`
          : `No team marks yet out of ${view.teamMax}`;
      return {
        text: head + " · " + c.graded + "/" + c.membersLen,
        detail: `${spokenHead}, ${c.graded} of ${c.membersLen} members graded`,
      };
    }
    var text = c.indLen
      ? c.graded + "/" + c.membersLen + " graded"
      : c.teamFilled + "/" + c.teamLen + " criteria";
    return { text, detail: text };
  }

  /**
   * Computes uniform total score when all required marks are complete and equal.
   * @param {!Object} view Marks view.
   * @param {!Array<!Object>} members Team member mark entries.
   * @param {boolean} hasInd True when individual criteria exist.
   * @return {?number} Uniform score, or null when scores vary or are missing.
   */
  function uniformTotal(view, members, hasInd) {
    if (!members.length) return !hasInd && view.teamSubtotal !== null ? view.teamSubtotal : null;
    var same = !hasInd || members.every((m) => m.total === members[0].total);
    return same && members[0].total !== null ? members[0].total : null;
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
    var teamFilled = teamC.filter((c) => ownVal(view.team, c.id) != null).length;
    var graded = members.filter((m) => indC.every((c) => ownVal(m.values, c.id) != null)).length;
    var any =
      teamFilled > 0 || members.some((m) => indC.some((c) => ownVal(m.values, c.id) != null));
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
    var total = done ? uniformTotal(view, members, indC.length > 0) : null;
    if (total !== null) {
      return {
        emptyRo: false,
        text: total + "/" + view.grandMax,
        mod: "is-done",
        label: "Marks for " + subject + ": " + total + " out of " + view.grandMax,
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
    if (opening) return undefined;
    opening = true;
    return App.loadChunk("marks")
      .then(() => {
        if (App.marksDialog) App.marksDialog.open(o);
      })
      .catch(() => ui.toast("Could not open marks. Try again.", "err"))
      .finally(() => {
        opening = false;
      });
  };

  /**
   * Opens the Configure Marks criteria dialog, lazily loading the `marks`
   * chunk on published pages when not yet loaded.
   * @param {!Object} o Dialog options (`title`, `subtitle`, `marks`, `usage`, `base`, `save`,
   *     `onSaved`, `onReload`).
   * @return {!Promise|undefined} Chunk load promise when lazy-loading.
   */
  M.openConfig = function (o) {
    if (App.marksConfigDialog) {
      App.marksConfigDialog.open(o);
      return undefined;
    }
    if (opening) return undefined;
    opening = true;
    return App.loadChunk("marks")
      .then(() => {
        if (App.marksConfigDialog) App.marksConfigDialog.open(o);
      })
      .catch(() => ui.toast("Could not open mark settings. Try again.", "err"))
      .finally(() => {
        opening = false;
      });
  };

  /**
   * Draws the Mark cell of a booking: single-line `.mark-btn`, or plain `—`
   * when read-only with no marks entered.
   * @param {!Object} o As `M.open` takes it, with optional `onSync(view)`.
   * @return {!Element} The table cell.
   */
  M.cell = function (o) {
    var td = h("td", { class: "col-mark" });
    var subject = String(o.title || "").replace(/^Marks\s*·\s*/, "") || "booking";
    /**
     * Paints the cell trigger from the latest marks view and syncs backing state.
     * @param {!Object} view The marks view.
     * @param {boolean=} skipSync True on initial mount before user edits.
     */
    function show(view, skipSync) {
      o.view = view;
      if (!skipSync && o.onSync) o.onSync(view);
      var m = cellModel(view, !!o.canEdit, subject);
      if (m.emptyRo) {
        ui.clear(td);
        td.appendChild(h("span", { class: "muted-note" }, "—"));
        return;
      }
      var cur = td.firstElementChild;
      if (cur && cur.tagName === "BUTTON") {
        cur.className = "mark-btn " + m.mod;
        cur.textContent = m.text;
        cur.setAttribute("aria-label", m.label);
        return;
      }
      ui.clear(td);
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
    show(o.view, true);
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
})(window.App);
