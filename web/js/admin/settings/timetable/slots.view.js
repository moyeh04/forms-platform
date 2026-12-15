/**
 * Slot grid for an expanded day card: midnight boundary dividers, orphan
 * alerts, and surgical day-card patching that preserves custom-hours focus.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var TT = A.tt;
  var ui = App.ui;
  var h = ui.h;
  var Rules = window.Rules;

  /**
   * Builds the chip grid children with `Upcoming times` and `After midnight`
   * dividers where applicable.
   * @param {!Object} r Row descriptor.
   * @param {!Array<string>} times Offered slots.
   * @return {!Array<!Element>} Chip and divider elements.
   */
  function slotChildren(r, times) {
    var d = r.d;
    var spec = TT.offeredSpec(r.t, d);
    var offeredDay = { date: d.date, times: spec.times, overnightTimes: spec.overnightTimes };
    var starts = Rules.slotStarts(times, spec.overnightTimes);
    var now = TT.now(r.t);
    var isToday = d.date === now.date;
    var nextLabel = d.date ? Rules.dayLabel(Rules.shiftDate(d.date, 1)) : "next day";
    var children = [];
    var midnightShown = false;
    var nowShown = false;
    var hadEnded = false;
    times.forEach(function (tm, k) {
      var ended = isToday && Rules.isPastSlot(offeredDay, tm, now);
      if (ended) hadEnded = true;
      if (!ended && hadEnded && !nowShown) {
        nowShown = true;
        children.push(h("div", { class: "tt-divider is-now" }, "Upcoming times"));
      }
      if (!midnightShown && starts[k] >= Rules.MINUTES_PER_DAY) {
        midnightShown = true;
        var midTxt =
          "After midnight · early " + nextLabel + " (still booked under " + d.label + ")";
        children.push(h("div", { class: "tt-divider is-midnight" }, midTxt));
      }
      children.push(TT.slotChip(r, times, k, ended));
    });
    return children;
  }

  /**
   * Says what click, drag and Shift+click do in the current mode.
   * @param {!Object} t Timetable state.
   * @return {string} The hint.
   */
  function footHint(t) {
    return t.limitMode === "bookings"
      ? "Click, drag, or Shift+click times to select them."
      : "Click, drag, or Shift+click times to carve breaks.";
  }

  /**
   * Builds the slot grid, orphan banner, and break-carving footer for a day.
   * @param {!Object} r Row descriptor.
   * @return {!Element} Slots pane element.
   */
  TT.buildSlotsPane = function (r) {
    var d = r.d;
    var times = TT.offered(r.t, d);
    if (!times.length) {
      return h(
        "p",
        { class: "error" },
        "No slots fit these hours. Choose an end time after the start time, or raise the" +
          " late-night limit.",
      );
    }
    var offCount = (d._off || []).length;
    var dayOrph = TT.dayOrphans(r.t, d);
    return h(
      "div",
      { class: "tt-slots-wrap" },
      dayOrph
        ? h(
            "p",
            { class: "tt-copy-warn", role: "alert" },
            A.plural(dayOrph, "booking is", "bookings are") +
              " on a switched-off slot on this day. Switch it back on, or tell those teams to" +
              " book again.",
          )
        : null,
      h("div", { class: "tt-slots" }, slotChildren(r, times)),
      h(
        "div",
        { class: "tt-slots-foot" },
        h("span", { class: "muted-note" }, footHint(r.t)),
        offCount
          ? TT.linkBtn(
              "restore-off-" + r.i,
              "Restore " + A.plural(offCount, "switched-off slot", "switched-off slots"),
              () => ((d._off = []), TT.settle(r.t, d), TT.patchDayCard(r)),
            )
          : null,
      ),
    );
  };

  /**
   * Updates only the day's slot pane, header counts, the Rules bar or pin
   * note, and calendar without rebuilding custom-hours inputs (preserves
   * keyboard focus while editing). Drops selected times the day no longer
   * offers.
   * @param {!Object} r Row descriptor `{t, d, i, cardEl, metaEl, slotsHost}`.
   */
  TT.patchDayCard = function (r) {
    if (!r.slotsHost || !r.slotsHost.isConnected) {
      r.t.paint();
      return;
    }
    var count = TT.bookedOn(r.t, r.d);
    r.metaEl.textContent =
      A.plural(r.d.times.length, "slot", "slots") + (count ? " · " + count + " booked" : "");
    r.cardEl.classList.toggle("bad", !r.d.times.length);
    ui.clear(r.slotsHost);
    r.slotsHost.appendChild(TT.buildSlotsPane(r));
    TT.prunePick(r);
    TT.paintHeaderAndBanners(r.t);
    if (r.t.rulesOpen) TT.paintPins(r.t);
    else TT.paintHours(r.t);
    TT.paintCalendar(r.t);
  };

  /**
   * Replaces a single day's card in place without rebuilding the list or
   * jumping the page scroll position.
   * @param {!Object} t Timetable state.
   * @param {!Object} d Day object.
   */
  TT.replaceDayCard = function (t, d) {
    var key = d.date || d.label;
    var cur = t.listBox.querySelector('[data-day="' + key + '"]');
    var idx = t.days.indexOf(d);
    if (!cur || idx === -1) {
      t.paintResult();
      return;
    }
    cur.replaceWith(TT.dayRow(t, d, idx));
    TT.paintHeaderAndBanners(t);
    TT.syncCalendarActive(t);
  };

  /**
   * Switches the active expanded day by swapping only the previous and clicked
   * day elements in place, preserving viewport position and focus.
   * @param {!Object} t Timetable state.
   * @param {string} date Target day ISO date.
   * @param {?Object=} opts Optional `{keepFocus: boolean}`.
   */
  TT.selectDay = function (t, date, opts) {
    if (!date || t.activeDate === date) return;
    var prevDate = t.activeDate;
    var targetEl = t.listBox.querySelector('[data-day="' + date + '"]');
    var hasRect = !!targetEl?.getBoundingClientRect;
    var beforeTop = hasRect ? targetEl.getBoundingClientRect().top : 0;
    t.activeDate = date;
    var ni = t.days.findIndex((x) => x.date === date);
    var nextCard = null;
    if (targetEl && ni !== -1) {
      nextCard = TT.dayRow(t, t.days[ni], ni);
      targetEl.replaceWith(nextCard);
    } else {
      t.paintResult();
      nextCard = t.listBox.querySelector('.tt-row.is-open[data-day="' + date + '"]');
    }
    var prevEl = prevDate
      ? t.listBox.querySelector('.tt-row.is-open[data-day="' + prevDate + '"]')
      : null;
    if (prevEl) {
      var pi = t.days.findIndex((x) => x.date === prevDate);
      if (pi !== -1) prevEl.replaceWith(TT.collapsedDayRow(t, t.days[pi], pi));
    }
    TT.syncCalendarActive(t);
    if (nextCard && hasRect && nextCard.getBoundingClientRect) {
      var afterTop = nextCard.getBoundingClientRect().top;
      if (afterTop < 0 && typeof window.scrollBy === "function") {
        window.scrollBy(0, afterTop - Math.max(0, beforeTop));
      }
    }
    if (!opts?.keepFocus && nextCard?.focus) nextCard.focus({ preventScroll: true });
  };
})(window.App);
