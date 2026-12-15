/**
 * Day rows of the timetable: collapsed 44px summary rows, expanded active day
 * inspector with focus-safe custom hours, booked-day removal guard, and
 * read-only historical past rows.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var TT = A.tt;
  var ui = App.ui;
  var h = ui.h;
  var icon = ui.icon;
  var Rules = window.Rules;

  /**
   * Computes plain-English mode badge text and CSS class for a day.
   * @param {!Object} d Day object.
   * @return {{label: string, cls: string}} Badge descriptor.
   */
  function modeBadge(d) {
    if (d._own) return { label: "Custom hours", cls: "badge--sea" };
    if (d._kept) return { label: "Saved times", cls: "badge--gold" };
    return { label: "General", cls: "badge--muted" };
  }

  /**
   * Summarizes a day's effective time window for collapsed rows.
   * @param {!Object} t Timetable state.
   * @param {!Object} d Day object.
   * @return {string} Short range summary.
   */
  function dayWindowText(t, d) {
    if (d._kept) {
      return d.times.length ? TT.displaySlot(t, d.times[0]) + (d.times.length > 1 ? " …" : "") : "";
    }
    var cfg = d._own || t.pat;
    var tail = Rules.analyzeRange(cfg.start, cfg.end, t.dayCutoff).overnight ? " (next day)" : "";
    return TT.displayClock(t, cfg.start) + " – " + TT.displayClock(t, cfg.end) + tail;
  }

  /**
   * Draws a collapsed 44px summary row for an inactive upcoming day.
   * @param {!Object} t Timetable state.
   * @param {!Object} d Day object.
   * @param {number} i Index in `t.days`.
   * @return {!Element} Collapsed row button.
   */
  TT.collapsedDayRow = function (t, d, i) {
    var badge = modeBadge(d);
    var booked = TT.bookedOn(t, d);
    var bits = [dayWindowText(t, d), A.plural(d.times.length, "slot", "slots")];
    if (booked) bits.push(booked + " booked");
    return h(
      "button",
      {
        type: "button",
        class: "tt-row-collapsed" + (d.times.length ? "" : " bad"),
        name: "expand-day-" + i,
        dataset: { day: d.date || d.label },
        "aria-expanded": "false",
        onclick: () => TT.selectDay(t, d.date),
      },
      h("span", { class: "tt-chev", "aria-hidden": "true" }, "▸"),
      h("strong", { class: "tt-col-title" }, d.label),
      h("span", { class: "muted-note tt-col-meta" }, bits.join(" · ")),
      h("span", { class: "badge " + badge.cls }, badge.label),
    );
  };

  /**
   * Builds a custom-hours minutes field bound to `own[prop]`.
   * @param {!Object} r Row descriptor.
   * @param {string} prop `'length'` or `'gap'`.
   * @param {string} label Field label.
   * @return {!Element} Minutes field element.
   */
  function ownMinField(r, prop, label) {
    var key = r.d.date || String(r.i);
    var limit = prop === "length" ? TT.MINUTES.LENGTH : TT.MINUTES.GAP;
    return TT.minutesField({
      t: r.t,
      name: "day-" + prop + "-" + r.i,
      errKey: "day-" + prop + "-" + key,
      label: label,
      value: r.d._own[prop],
      placeholder: String(r.t.pat[prop]),
      limit: limit,
      allowEmpty: true,
      onChange: function (v) {
        if (v === null) delete r.d._own[prop];
        else r.d._own[prop] = v;
        TT.settle(r.t, r.d);
        TT.patchDayCard(r);
      },
    });
  }

  /**
   * Draws inline custom-hours controls using paired pickers + surgical patching.
   * @param {!Object} r Row descriptor.
   * @return {!Element} Custom hours block.
   */
  function ownHours(r) {
    var own = r.d._own;
    var key = r.d.date || String(r.i);
    return h(
      "div",
      { class: "tt-own" },
      TT.timePicker({
        name: "day-start-" + r.i,
        label: "Starts",
        value: own.start,
        display: r.t.display,
        onChange: (clean) => ((own.start = clean), TT.settle(r.t, r.d), TT.patchDayCard(r)),
      }),
      TT.timePicker({
        name: "day-end-" + r.i,
        label: "Ends by",
        value: own.end,
        display: r.t.display,
        onChange: (clean) => ((own.end = clean), TT.settle(r.t, r.d), TT.patchDayCard(r)),
      }),
      ownMinField(r, "length", "Slot"),
      ownMinField(r, "gap", "Break"),
      TT.linkBtn("general-hours-" + r.i, "Use default hours", function () {
        delete r.d._own;
        delete r.t.inputErrors["day-length-" + key];
        delete r.t.inputErrors["day-gap-" + key];
        TT.settle(r.t, r.d);
        TT.replaceDayCard(r.t, r.d);
        TT.paintCalendar(r.t);
      }),
    );
  }

  /**
   * Draws inline rename input or day title + badge.
   * @param {!Object} r Row descriptor.
   * @return {!Element} Name block.
   */
  function dayName(r) {
    var d = r.d;
    if (!d.date || d._rename) {
      var done = d.date
        ? TT.linkBtn("rename-done-" + r.i, "Done", () => {
            d._rename = false;
            TT.replaceDayCard(r.t, d);
          })
        : null;
      var input = h("input", {
        class: "input",
        type: "text",
        name: "day-name-" + r.i,
        value: d.label,
        placeholder: "Name of this day, e.g. Week 11 - Sunday",
        "aria-label": "Name of day " + (r.i + 1),
        oninput: (e) => ((d.label = e.target.value), (d._named = true)),
        onkeydown: (e) => {
          if (e.key !== "Enter" && e.key !== "Escape") return;
          if (e.key === "Escape" && d._prevLabel !== undefined) d.label = d._prevLabel;
          d._rename = false;
          TT.replaceDayCard(r.t, d);
        },
      });
      return h("div", { class: "tt-row-name" }, input, done);
    }
    var badge = modeBadge(d);
    return h(
      "div",
      { class: "tt-row-name" },
      h("strong", null, d.label),
      h("span", { class: "badge " + badge.cls }, badge.label),
      TT.linkBtn("rename-day-" + r.i, "Rename", () => {
        d._prevLabel = d.label;
        d._rename = true;
        TT.replaceDayCard(r.t, d);
        TT.focusName(r.t, r.i);
      }),
    );
  }

  /**
   * Draws the Repeat/Copy, Custom hours, and Remove toolbar for a day card.
   * @param {!Object} r Row descriptor.
   * @param {number} count Existing booking count on the day.
   * @return {!Element} Toolbar span.
   */
  function rowTools(r, count) {
    var t = r.t;
    var d = r.d;
    var i = r.i;
    var copyBtn = d.date
      ? TT.linkBtn("copy-day-" + i, "Repeat / Copy", () => TT.toggleCopy(r), {
          "aria-expanded": d._copy ? "true" : "false",
        })
      : null;
    var ownBtn = d._own
      ? null
      : TT.linkBtn("own-hours-" + i, d._kept ? "Set hours for this day" : "Custom hours", () => {
          delete d._kept;
          delete d._keptOvernight;
          d._own = { start: t.pat.start, end: t.pat.end, length: t.pat.length, gap: t.pat.gap };
          TT.settle(t, d);
          TT.replaceDayCard(t, d);
          TT.paintCalendar(t);
        });
    var delBtn = h(
      "button",
      {
        type: "button",
        class: "icon-btn sm",
        name: "remove-day-" + i,
        "aria-label": "Remove " + (d.label || "this day"),
        onclick: () => {
          if (count && !d._confirmDel) {
            d._confirmDel = true;
            TT.replaceDayCard(t, d);
            return;
          }
          TT.removeAt(t, i);
          t.paint();
        },
      },
      icon("trash", A.ICON_SIZE.MENU),
    );
    return h("span", { class: "tt-row-tools" }, copyBtn, ownBtn, delBtn);
  }

  /**
   * Draws the inline booked-day deletion confirmation strip when active.
   * @param {!Object} r Row descriptor.
   * @param {number} count Bookings on this day.
   * @return {?Element} Guard banner, or null.
   */
  function deleteGuard(r, count) {
    if (!r.d._confirmDel) return null;
    var confirm = h(
      "button",
      {
        type: "button",
        class: "btn btn-danger sm",
        name: "confirm-remove-" + r.i,
        onclick: () => (TT.removeAt(r.t, r.i), r.t.paint()),
      },
      "Remove anyway",
    );
    var cancel = h(
      "button",
      {
        type: "button",
        class: "btn btn-quiet sm",
        name: "cancel-remove-" + r.i,
        onclick: () => (delete r.d._confirmDel, TT.replaceDayCard(r.t, r.d)),
      },
      "Cancel",
    );
    var msg = A.plural(count, "booking is", "bookings are") + " on " + r.d.label + ".";
    return h(
      "div",
      { class: "tt-del-guard", role: "alert" },
      h("span", null, msg),
      h("span", { class: "tt-del-actions" }, confirm, cancel),
    );
  }

  /**
   * Draws the expanded active day inspector card.
   * @param {!Object} t Timetable state.
   * @param {!Object} d Day object.
   * @param {number} i Index in `t.days`.
   * @return {!Element} Expanded day card.
   */
  TT.dayRow = function (t, d, i) {
    var r = { t: t, d: d, i: i };
    var count = TT.bookedOn(t, d);
    var metaText =
      A.plural(d.times.length, "slot", "slots") + (count ? " · " + count + " booked" : "");
    r.metaEl = h("span", { class: "muted-note tt-row-meta" }, metaText);
    r.slotsHost = h("div", { class: "tt-slots-host" });
    var cls = "tt-row is-open" + (d.times.length ? "" : " bad");
    r.cardEl = h(
      "div",
      { class: cls, tabindex: "-1", dataset: { day: d.date || d.label } },
      h("div", { class: "tt-row-head" }, dayName(r), r.metaEl, rowTools(r, count)),
      deleteGuard(r, count),
      d._own ? ownHours(r) : null,
      d._copy ? TT.copyDrawer(r) : null,
      TT.limitsPanel(r),
      r.slotsHost,
    );
    r.slotsHost.appendChild(TT.buildSlotsPane(r));
    return r.cardEl;
  };
})(window.App);
