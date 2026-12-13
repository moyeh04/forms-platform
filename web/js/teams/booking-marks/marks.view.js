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
  var CHIP_ICON = 16;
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
    var counts = {
      teamLen: teamC.length,
      indLen: indC.length,
      teamFilled,
      graded,
      membersLen: members.length,
    };
    var p = progressSummary(view, counts);
    return {
      emptyRo: false,
      text: p.text,
      mod: done ? "is-done" : "is-partial",
      label: "Marks for " + subject + ": " + p.detail,
    };
  }

  /**
   * Opens a marks-chunk dialog, loading the lazy `marks` chunk when needed.
   * @param {string} prop App namespace property (`marksDialog` or `marksConfigDialog`).
   * @param {string} errMsg Toast error shown when chunk loading fails.
   * @param {!Object} o Dialog options.
   * @return {!Promise|undefined} Chunk load promise when lazy-loading.
   */
  function openLazy(prop, errMsg, o) {
    if (App[prop]) return void App[prop].open(o);
    if (opening) return undefined;
    opening = true;
    return App.loadChunk("marks")
      .then(() => App[prop]?.open(o))
      .catch(() => ui.toast(errMsg, "err"))
      .finally(() => (opening = false));
  }

  /**
   * Opens the adaptive Mark Entry dialog.
   * @param {!Object} o Dialog options.
   * @return {!Promise|undefined} Chunk load promise when lazy-loading.
   */
  M.open = (o) => openLazy("marksDialog", "Could not open marks. Try again.", o);

  /**
   * Opens the Configure Marks criteria dialog.
   * @param {!Object} o Dialog options.
   * @return {!Promise|undefined} Chunk load promise when lazy-loading.
   */
  M.openConfig = (o) =>
    openLazy("marksConfigDialog", "Could not open mark settings. Try again.", o);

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
    var saved = App.storage?.get ? App.storage.get(SHOW_KEY) : null;
    if (saved === "hide" || saved === "show") return saved === "show";
    return shownCache === null ? true : shownCache;
  };

  /**
   * Remembers whether the Mark column is shown in storage and in memory.
   * @param {boolean} on True to show it.
   */
  M.setShown = function (on) {
    shownCache = !!on;
    App.storage?.set?.(SHOW_KEY, shownCache ? "show" : "hide");
  };

  /**
   * Returns `.marks-host` container classes synced with the Show marks toggle.
   * @param {boolean} enabled True when the form shows marks.
   * @return {string} Container class string.
   */
  M.hostClass = (enabled) => "marks-host" + (enabled && !M.shown() ? " marks-hidden" : "");

  /**
   * Formats the marks dialog subtitle (`Day · Time · N members` or `Solo`).
   * @param {string} dayLabel Day heading.
   * @param {string} timeLabel Formatted time slot.
   * @param {?Object} view Marks view object.
   * @return {string} Subtitle string.
   */
  M.subtitle = function (dayLabel, timeLabel, view) {
    var count = (view?.members || []).length;
    var teamText = count === 1 ? "Solo" : count > 1 ? count + " members" : "";
    return [dayLabel || "", timeLabel || "", teamText].filter(Boolean).join(" · ");
  };

  /**
   * Draws a booking Mark table cell wired to `M.cell` and `M.subtitle`.
   * @param {!Object} o `{subject, dayLabel, timeLabel, view, canEdit, save, onSync}`.
   * @return {!Element} Table cell element.
   */
  M.bookingCell = (o) =>
    M.cell({
      title: "Marks · " + (o.subject || "Booking"),
      subtitle: M.subtitle(o.dayLabel, o.timeLabel, o.view),
      view: o.view,
      canEdit: !!o.canEdit,
      onSync: o.onSync,
      save: o.save,
    });

  /**
   * Draws the Show marks pill toggle and keeps `.marks-host` and print synced.
   * @param {function(boolean)=} onToggle Optional callback after toggling.
   * @return {!Element} Chip toggle button.
   */
  M.showChip = function (onToggle) {
    var shown = M.shown();
    var btn = h(
      "button",
      {
        type: "button",
        class: "chip-toggle",
        name: "show-marks",
        "aria-pressed": shown ? "true" : "false",
        onclick: function () {
          shown = !shown;
          M.setShown(shown);
          btn.setAttribute("aria-pressed", String(shown));
          document
            .querySelectorAll(".marks-host")
            .forEach((el) => el.classList.toggle("marks-hidden", !shown));
          App.printSheet?.reset?.();
          onToggle?.(shown);
        },
      },
      ui.icon("eye", CHIP_ICON),
      "Show marks",
    );
    return btn;
  };
})(window.App);
