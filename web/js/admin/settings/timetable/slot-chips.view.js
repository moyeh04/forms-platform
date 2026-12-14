/**
 * Slot chips for an expanded day card: ended-slot locks on today and
 * click, drag and Shift+click break carving.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var TT = A.tt;
  var ui = App.ui;
  var h = ui.h;
  var Rules = window.Rules;

  /** Active pointer-drag paint session for rapid break carving across chips. */
  var dragPaint = null;

  if (typeof window !== "undefined") {
    window.addEventListener("pointerup", () => {
      if (dragPaint) dragPaint = null;
    });
  }

  /**
   * Sets a single slot on or off for day `d`.
   * @param {!Object} t Timetable state.
   * @param {!Object} d Day object.
   * @param {string} tm Slot string.
   * @param {boolean} turnOn Desired enabled state.
   */
  function setSlotOn(t, d, tm, turnOn) {
    if (turnOn) d._off = (d._off || []).filter((x) => x !== tm);
    else if ((d._off || []).indexOf(tm) === -1) (d._off = d._off || []).push(tm);
    TT.settle(t, d);
  }

  /**
   * Toggles a slot chip (supporting Shift+click range carving) and patches UI.
   * @param {!Object} r Row descriptor.
   * @param {!Array<string>} times Offered slots.
   * @param {number} k Clicked slot index.
   * @param {?Event} e Click event.
   */
  function toggleSlotAt(r, times, k, e) {
    var d = r.d;
    var tm = times[k];
    var turnOn = d.times.indexOf(tm) === -1;
    if (e?.shiftKey && d._lastSlotIdx !== undefined && d._lastSlotIdx !== k) {
      var lo = Math.min(d._lastSlotIdx, k);
      var hi = Math.max(d._lastSlotIdx, k);
      var spec = TT.offeredSpec(r.t, d);
      var offeredDay = { date: d.date, times: spec.times, overnightTimes: spec.overnightTimes };
      var now = TT.now(r.t);
      for (var j = lo; j <= hi; j++) {
        if (!Rules.isPastSlot(offeredDay, times[j], now)) setSlotOn(r.t, d, times[j], turnOn);
      }
    } else {
      setSlotOn(r.t, d, tm, turnOn);
    }
    d._lastSlotIdx = k;
    TT.patchDayCard(r);
  }

  /**
   * Draws a locked `Ended` slot chip for a time on today that already started.
   * @param {!Object} r Row descriptor.
   * @param {string} tm Slot string.
   * @param {number} n Booking count.
   * @return {!Element} Locked chip span.
   */
  function endedChip(r, tm, n) {
    return h(
      "span",
      { class: "tt-slot is-ended", title: "This time has already passed." },
      h("span", { class: "tt-slot-txt" }, TT.displaySlot(r.t, tm)),
      h("span", { class: "tt-slot-tag" }, "Ended"),
      TT.chipCount(r.t, r.d, tm, n),
    );
  }

  /**
   * Draws an interactive slot toggle chip with drag and Shift+click carving.
   * @param {!Object} r Row descriptor.
   * @param {!Array<string>} times Offered slots.
   * @param {number} k Slot index.
   * @param {boolean} ended True when slot has already started on today.
   * @return {!Element} Chip element.
   */
  TT.slotChip = function (r, times, k, ended) {
    var d = r.d;
    var tm = times[k];
    var n = TT.booked(r.t, d, tm);
    if (ended) return endedChip(r, tm, n);
    if (r.t.limitMode === "bookings") return pickChip(r, times, k, n);
    var on = d.times.indexOf(tm) !== -1;
    var tip =
      (on ? "Switch off" : "Switch on") +
      (n ? ". " + A.plural(n, "team has", "teams have") + " booked it." : "");
    return h(
      "button",
      {
        type: "button",
        class: chipClass(d, tm, n, ""),
        name: "slot-" + r.i + "-" + k,
        "aria-pressed": on ? "true" : "false",
        title: tip,
        onpointerdown: (e) => {
          if (e.button === 0 && !e.shiftKey) {
            dragPaint = { r: r, times: times, turnOn: !on, moved: false, startK: k };
          }
        },
        onpointerenter: () => {
          if (!dragPaint || dragPaint.r.d !== d) return;
          if (!dragPaint.moved) {
            setSlotOn(r.t, d, times[dragPaint.startK], dragPaint.turnOn);
            dragPaint.moved = true;
          }
          setSlotOn(r.t, d, tm, dragPaint.turnOn);
          TT.patchDayCard(r);
        },
        onclick: (e) => {
          if (dragPaint?.moved) {
            dragPaint = null;
            return;
          }
          dragPaint = null;
          toggleSlotAt(r, times, k, e);
        },
      },
      h("span", { class: "tt-slot-txt" }, TT.displaySlot(r.t, tm)),
      TT.chipCount(r.t, d, tm, n),
    );
  };

  /**
   * Builds a chip's class list: booked, and a limit of its own.
   * @param {!Object} d Day object.
   * @param {string} tm Slot string.
   * @param {number} n Booking count.
   * @param {string} extra More classes, or ''.
   * @return {string} The class attribute.
   */
  function chipClass(d, tm, n, extra) {
    return "tt-slot" + extra + (n ? " booked" : "") + (TT.hasOwnLimit(d, tm) ? " has-limit" : "");
  }

  /**
   * Draws a chip's count: `booked/limit` for a time with its own limit (or for
   * every time in Bookings mode), else the booked count, else nothing.
   * @param {!Object} t Timetable state.
   * @param {!Object} d Day object.
   * @param {string} tm Slot string.
   * @param {number} n Booking count.
   * @return {?Element} Count badge, or null.
   */
  TT.chipCount = function (t, d, tm, n) {
    var full = t.limitMode === "bookings" || TT.hasOwnLimit(d, tm);
    if (!full && !n) return null;
    var text = full ? n + "/" + TT.limitOf(t, d, tm) : String(n);
    return h("span", { class: "tt-slot-n" }, text);
  };

  /** Active pointer-drag selection in Bookings mode. */
  var dragPick = null;

  if (typeof window !== "undefined") {
    window.addEventListener("pointerup", () => {
      if (dragPick) dragPick = null;
    });
  }

  /**
   * Draws a Bookings-mode chip: click, drag and Shift+click select times. A
   * switched-off time cannot be selected.
   * @param {!Object} r Row descriptor.
   * @param {!Array<string>} times Offered slots.
   * @param {number} k Slot index.
   * @param {number} n Booking count.
   * @return {!Element} Chip element.
   */
  function pickChip(r, times, k, n) {
    var d = r.d;
    var tm = times[k];
    var on = d.times.indexOf(tm) !== -1;
    var picked = TT.pickOf(r.t, d).indexOf(tm) !== -1;
    return h(
      "button",
      {
        type: "button",
        class: chipClass(d, tm, n, " is-pick"),
        name: "slot-" + r.i + "-" + k,
        "aria-pressed": picked ? "true" : "false",
        disabled: !on,
        title: on
          ? "Select to set its bookings."
          : "Switched off. Switch it on to set its bookings.",
        onpointerdown: (e) => {
          if (e.button === 0 && !e.shiftKey) dragPick = { r: r, startK: k, moved: false };
        },
        onpointerenter: () => {
          if (!dragPick || dragPick.r.d !== d) return;
          dragPick.moved = true;
          TT.pickRange(r, times, dragPick.startK, k);
        },
        onclick: (e) => {
          var moved = dragPick?.moved;
          dragPick = null;
          if (!moved) TT.pickAt(r, times, k, !!e?.shiftKey);
        },
      },
      h("span", { class: "tt-slot-txt" }, TT.displaySlot(r.t, tm)),
      TT.chipCount(r.t, d, tm, n),
      picked ? h("span", { class: "sr-only" }, ", selected") : null,
    );
  }
})(window.App);
