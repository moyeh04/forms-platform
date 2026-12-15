/**
 * The slots of a reservation: the days on a calendar (slot-calendar.view.js),
 * the times of the picked day with the places left in each, and the text of a
 * booked slot.
 */
(function (App) {
  "use strict";

  var P = App.formPage;
  var h = App.ui.h;
  var t = P.t;
  var S = P.S;

  /** The size of the icon before the note about moving, in pixels. */
  var NOTE_ICON_SIZE = 18;

  /**
   * Counts everyone else's bookings per slot, excluding the student's own.
   *
   * @return {!Object<string, number>} Bookings by slot key.
   */
  function othersIn() {
    var counts = Object.assign({}, S.taken);
    if (S.ownSlot && counts[S.ownSlot]) counts[S.ownSlot] -= 1;
    return counts;
  }

  /**
   * Gives today and the current local time as YYYY-MM-DD and HH:MM.
   *
   * @return {{date: string, time: string}} Current date and time.
   */
  function now() {
    if (S.serverToday && S.serverClock) {
      return { date: S.serverToday, time: S.serverClock };
    }
    var d = new Date();
    var yyyy = d.getFullYear();
    var mm = String(d.getMonth() + 1).padStart(2, "0");
    var dd = String(d.getDate()).padStart(2, "0");
    var hh = String(d.getHours()).padStart(2, "0");
    var mi = String(d.getMinutes()).padStart(2, "0");
    return { date: yyyy + "-" + mm + "-" + dd, time: hh + ":" + mi };
  }

  /**
   * Counts the remaining places on a day using precomputed render state.
   *
   * @param {!Object} ctx Render snapshot.
   * @param {!Object} d The day.
   * @return {number} Places left.
   */
  function dayRoom(ctx, d) {
    if (Rules.isPastDay(d, ctx.now)) return 0;
    return d.times.reduce(function (n, tm) {
      if (Rules.isPastSlot(d, tm, ctx.now)) return n;
      return n + Rules.slotRoom(S.form, ctx.counts, Rules.slotKey(d.id, tm));
    }, 0);
  }

  /**
   * Writes the sub-line under a time chip.
   *
   * @param {string} shut Reason key, or ''.
   * @param {boolean} many True when the time takes more than one team.
   * @param {number} room Places left.
   * @return {?Element} The note, or null.
   */
  function timeNote(shut, many, room) {
    if (shut) return h("small", { class: "slot-left" }, t(shut));
    return many ? h("small", { class: "slot-left" }, t("slotsLeft", { n: room })) : null;
  }

  /**
   * Makes one time chip, disabled while live availability is loading or full.
   *
   * @param {!Object} ctx Render snapshot.
   * @param {!Object} day The day.
   * @param {string} tm The time.
   * @return {!Element} The chip.
   */
  function timeChip(ctx, day, tm) {
    var room = Rules.slotRoom(S.form, ctx.counts, Rules.slotKey(day.id, tm));
    var over = Rules.isPastSlot(day, tm, ctx.now);
    var taken = (!room || over) && ctx.cur.time !== tm;
    var shut = !taken || ctx.loading ? "" : over ? "Past" : "Full";
    var display = Rules.formatSlot(tm);
    var overnight = Rules.isOvernightSlot(day, tm);
    return h(
      "button",
      {
        type: "button",
        class: "slot-chip time" + (shut && " is-" + shut.toLowerCase()),
        disabled: ctx.loading || taken,
        "aria-pressed": ctx.cur.time === tm ? "true" : "false",
        onclick: function () {
          ctx.choose({ day: day.id, time: tm });
        },
      },
      h("span", { dir: "ltr" }, display + (overnight ? " (" + t("slotNextDay") + ")" : "")),
      ctx.loading
        ? null
        : timeNote(
            shut && (over ? "slotTimePast" : "slotFull"),
            Rules.slotCapacity(S.form, day.id, tm) > 1,
            room,
          ),
    );
  }

  /**
   * Draws the times of the picked day.
   *
   * @param {!Object} ctx Render snapshot.
   * @param {?Object} day The picked day, or null.
   * @return {!Element} The times block or help text.
   */
  function timesOf(ctx, day) {
    if (!day) return h("p", { class: "help" }, ctx.loading ? t("loading") : t("slotPick"));
    var open = day.times.filter(function (tm) {
      var room = Rules.slotRoom(S.form, ctx.counts, Rules.slotKey(day.id, tm));
      var openSlot = room && !Rules.isPastSlot(day, tm, ctx.now);
      return ctx.loading || openSlot || ctx.cur.time === tm;
    });
    if (!open.length) return h("p", { class: "help" }, t("slotNone"));
    return h(
      "div",
      { class: "slot-times-box" },
      h("span", { class: "label", dir: "auto" }, t("slotTime") + " · " + day.label),
      h(
        "div",
        { class: "slot-times", role: "group", "aria-label": t("slotTime") },
        day.times.map(function (tm) {
          return timeChip(ctx, day, tm);
        }),
      ),
    );
  }

  /**
   * Draws the move notice when changing an existing booked slot.
   *
   * @param {!Object} cur The slot picked now.
   * @return {?Element} The note, or null.
   */
  function moveNote(cur) {
    var picked = cur.day && cur.time ? Rules.slotKey(cur.day, cur.time) : "";
    if (S.mode !== "edit" || !S.ownSlot || !picked || picked === S.ownSlot) return null;
    return h(
      "p",
      { class: "slot-move", role: "status", name: "slot-move" },
      App.ui.icon("info", NOTE_ICON_SIZE),
      h("span", null, t("slotMove", { was: slotText(S.ownSlot) })),
    );
  }

  /**
   * Clears a stale draft pick that is now in the past, keeping own booked slot.
   *
   * @param {!Object} ctx Render snapshot.
   * @param {?Object} day The picked day, or undefined.
   * @param {!Object} cur The slot picked now.
   * @return {!Object} The slot to keep.
   */
  function dropPast(ctx, day, cur) {
    if (!day) return cur;
    if (cur.time && Rules.slotKey(day.id, cur.time) === S.ownSlot) return cur;
    if (Rules.isPastDay(day, ctx.now)) return { day: "", time: "" };
    if (cur.time && Rules.isPastSlot(day, cur.time, ctx.now)) {
      return { day: cur.day, time: "" };
    }
    return cur;
  }

  /**
   * Keeps a picked slot and redraws the slot box.
   *
   * @param {!Element} wrap The box.
   * @param {string} path The path of the answer.
   * @param {!Object} value The `{day, time}` slot.
   */
  function chooseSlot(wrap, path, value) {
    if (S.slotsLoading) return;
    P.setVal(path, value);
    delete S.errors[path];
    P.paintError(path);
    P.saveDraft();
    paintSlots(wrap, path);
    if (value.day && !value.time && window.matchMedia?.("(max-width: 600px)")?.matches) {
      var box = wrap.querySelector(".slot-times-box");
      var reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
      box?.scrollIntoView?.({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
    }
  }

  /**
   * Draws the calendar and time chips into the slot box, computing `now()`
   * and `othersIn()` once per render.
   *
   * @param {!Element} wrap The box.
   * @param {string} path The path of the answer.
   */
  function paintSlots(wrap, path) {
    var days = S.form.slots?.days || [];
    var cur = P.getVal(path) || {};
    var choose = chooseSlot.bind(null, wrap, path);
    var ctx = {
      counts: othersIn(),
      now: now(),
      loading: !!S.slotsLoading,
      cur: cur,
      choose: choose,
    };
    var day = days.find(function (d) {
      return d.id === cur.day;
    });
    var kept = dropPast(ctx, day, cur);
    if (kept !== cur) {
      ctx.cur = kept;
      P.setVal(path, kept);
      if (!kept.day) day = undefined;
    }
    wrap.setAttribute("aria-busy", ctx.loading ? "true" : "false");
    App.ui.clear(wrap);
    wrap.append(
      P.slotCalendar({
        days: days,
        cur: ctx.cur,
        roomOf: dayRoom.bind(null, ctx),
        isPast: function (d) {
          return Rules.isPastDay(d, ctx.now);
        },
        today: ctx.now.date,
        loading: ctx.loading,
        choose: choose,
        view: wrap.calendarView,
      }),
      timesOf(ctx, day),
    );
    var note = day ? moveNote(ctx.cur) : null;
    if (note) wrap.appendChild(note);
  }

  /**
   * Draws the slot question of a reservation.
   *
   * @param {!Object} _field The question.
   * @param {string} path The path of its answer.
   * @param {string} id The id of the box.
   * @return {!Element} The box.
   */
  function slotControl(_field, path, id) {
    var wrap = h("div", { class: "slot", id: id });
    wrap.calendarView = {};
    wrap.repaintSlots = paintSlots.bind(null, wrap, path);
    paintSlots(wrap, path);
    return wrap;
  }

  /** Repaints any mounted slot control in place once live availability arrives. */
  function repaintSlots() {
    var wrap = P.root.querySelector(".slot");
    if (wrap?.repaintSlots) wrap.repaintSlots();
  }

  /**
   * Wraps text in LTR isolate marks for Arabic sentences.
   *
   * @param {string} text The text.
   * @return {string} Isolated text.
   */
  function ltr(text) {
    return "\u2066" + text + "\u2069";
  }

  /**
   * Formats a slot key (`day|time`) for display.
   *
   * @param {string} key The slot key.
   * @return {*} Formatted text.
   */
  function slotText(key) {
    var parts = String(key).split("|");
    return P.displayValue(P.slotField(), { day: parts[0], time: parts.slice(1).join("|") });
  }

  P.slotControl = slotControl;
  P.repaintSlots = repaintSlots;
  P.localNow = now;
  P.ltr = ltr;
})(window.App);
