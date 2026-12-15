/**
 * Bookings mode of an open day card for `A.tt`: the On / off and Bookings
 * switch, Select all times, the selection of times, and the bar that sets the
 * booking limit of every selected time.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var TT = A.tt;
  var ui = App.ui;
  var h = ui.h;
  var Rules = window.Rules;

  /**
   * Gives the selected times of a day: none when another day holds the
   * selection.
   * @param {!Object} t Timetable state.
   * @param {!Object} d Day object.
   * @return {!Array<string>} Selected slot strings, in offered order.
   */
  TT.pickOf = function (t, d) {
    return t.pick.d === d ? t.pick.times.filter((tm) => d.times.indexOf(tm) !== -1) : [];
  };

  /**
   * Keeps the times that can be selected: switched on and not ended.
   * @param {!Object} r Row descriptor.
   * @param {!Array<string>} times Slot strings.
   * @return {!Array<string>} Selectable slot strings.
   */
  function pickable(r, times) {
    var d = r.d;
    var spec = TT.offeredSpec(r.t, d);
    var day = { date: d.date, times: spec.times, overnightTimes: spec.overnightTimes };
    var now = TT.now(r.t);
    return times.filter((tm) => d.times.indexOf(tm) !== -1 && !Rules.isPastSlot(day, tm, now));
  }

  /**
   * Sets the selection, repaints the chips and the bar, and keeps focus on
   * the chip that had it.
   * @param {!Object} r Row descriptor.
   * @param {!Array<string>} times Selected slot strings.
   * @param {number=} last Index of the chip a Shift+click counts from.
   */
  function setPick(r, times, last) {
    var had = document.activeElement;
    var name = had && r.slotsHost.contains(had) ? had.getAttribute("name") : "";
    r.t.pick = { d: r.d, times: times, last: last };
    TT.patchDayCard(r);
    paintBar(r);
    if (name) r.slotsHost.querySelector('[name="' + name + '"]')?.focus({ preventScroll: true });
  }

  /**
   * Drops selected times that are no longer offered, on or open, after the
   * day's hours or times change, and redraws the bar when any went.
   * @param {!Object} r Row descriptor.
   */
  TT.prunePick = function (r) {
    if (r.t.pick.d !== r.d || !r.limitBar) return;
    var kept = pickable(r, r.t.pick.times);
    if (kept.length === r.t.pick.times.length) return;
    r.t.pick = { d: r.d, times: kept };
    paintBar(r);
  };

  /**
   * Selects or unselects the time at `k`. With Shift, adds every selectable
   * time between the last clicked chip and this one.
   * @param {!Object} r Row descriptor.
   * @param {!Array<string>} times Offered slots.
   * @param {number} k Clicked slot index.
   * @param {boolean} shift True when Shift was held.
   */
  TT.pickAt = function (r, times, k, shift) {
    var cur = TT.pickOf(r.t, r.d);
    var last = r.t.pick.d === r.d ? r.t.pick.last : undefined;
    var tm = times[k];
    var next;
    if (shift && last !== undefined && last !== k) {
      var span = times.slice(Math.min(last, k), Math.max(last, k) + 1);
      next = cur.concat(pickable(r, span));
    } else {
      next = cur.indexOf(tm) === -1 ? cur.concat([tm]) : cur.filter((x) => x !== tm);
    }
    setPick(
      r,
      times.filter((x) => next.indexOf(x) !== -1),
      k,
    );
  };

  /**
   * Selects every selectable time between two chips, as a drag does.
   * @param {!Object} r Row descriptor.
   * @param {!Array<string>} times Offered slots.
   * @param {number} from Index the drag started on.
   * @param {number} to Index the pointer is on.
   */
  TT.pickRange = function (r, times, from, to) {
    setPick(r, pickable(r, times.slice(Math.min(from, to), Math.max(from, to) + 1)), to);
  };

  /**
   * Draws **Use default** when a selected time has its own limit and the
   * default holds its bookings. Pressing it removes the button, so focus
   * moves to the + of the redrawn bar, or to − when + is at its bound, or
   * else to the active mode button, never to the page.
   * @param {!Object} r Row descriptor.
   * @param {!Array<string>} picked Selected slot strings.
   * @param {!Element} host Element patched in place.
   */
  function paintDefault(r, picked, host) {
    ui.clear(host);
    var back = TT.defaultable(r.t, r.d, picked);
    if (!back.length) return;
    var btn = h(
      "button",
      {
        type: "button",
        class: "btn btn-quiet sm",
        name: "limit-default",
        onclick: function () {
          TT.useDefault(r.d, back);
          TT.patchDayCard(r);
          paintBar(r);
          var next =
            r.limitBar.querySelector('[name="limit-up"]:not(:disabled)') ||
            r.limitBar.querySelector('[name="limit-down"]:not(:disabled)') ||
            r.limitTools.querySelector('[aria-pressed="true"]');
          next?.focus();
        },
      },
      "Use default",
    );
    host.appendChild(btn);
  }

  /**
   * Builds the bar for the selected times: their count, one stepper that sets
   * all of them ("Mixed" while they differ), **Use default**, and the floor
   * with its reason.
   * @param {!Object} r Row descriptor.
   * @param {!Array<string>} picked Selected slot strings.
   * @return {!Element} The bar.
   */
  function bar(r, picked) {
    var limits = picked.map((tm) => TT.limitOf(r.t, r.d, tm));
    var most = TT.floorOf(r.t, r.d, picked);
    var defaultHost = h("span", { class: "tt-limit-default" });
    var row = TT.stepperRow({
      title: "Bookings",
      helpEl: null,
      value: Math.max.apply(null, limits),
      min: Math.max(TT.CAPACITY.MIN, most.n),
      max: TT.CAPACITY.MAX,
      name: "limit",
      downLabel: "Fewer bookings for the selected times",
      upLabel: "More bookings for the selected times",
      onChange: function (n) {
        TT.setLimits(r.d, TT.pickOf(r.t, r.d), n);
        TT.patchDayCard(r);
        paintDefault(r, TT.pickOf(r.t, r.d), defaultHost);
      },
    });
    if (limits.some((n) => n !== limits[0])) row.querySelector("output").textContent = "Mixed";
    paintDefault(r, picked, defaultHost);
    var start = TT.displaySlot(r.t, most.tm).split(" - ")[0];
    var floor =
      most.n > TT.CAPACITY.MIN
        ? A.plural(most.n, "team", "teams") +
          " already booked " +
          start +
          ", so the limit can't go below " +
          most.n +
          "."
        : "";
    return h(
      "div",
      { class: "tt-limit-bar", role: "group", "aria-label": "Bookings for the selected times" },
      h(
        "strong",
        { class: "tt-limit-count" },
        A.plural(picked.length, "time", "times") + " selected",
      ),
      row,
      defaultHost,
      floor ? h("p", { class: "help tt-limit-floor" }, floor) : null,
    );
  }

  /**
   * Draws the bar while times are selected, and nothing otherwise.
   * @param {!Object} r Row descriptor.
   */
  function paintBar(r) {
    ui.clear(r.limitBar);
    var picked = TT.pickOf(r.t, r.d);
    if (picked.length) r.limitBar.appendChild(bar(r, picked));
  }

  /**
   * Switches what a click on a time does, clearing the selection.
   * @param {!Object} r Row descriptor.
   * @param {string} mode `'onoff'` or `'bookings'`.
   */
  function setMode(r, mode) {
    if (r.t.limitMode === mode) return;
    r.t.limitMode = mode;
    r.t.pick = { d: null, times: [] };
    paintTools(r);
    TT.patchDayCard(r);
    paintBar(r);
    r.limitTools.querySelector('[name="limit-mode-' + mode + '"]')?.focus();
  }

  /**
   * Draws the On / off and Bookings switch, and **Select all times** in
   * Bookings mode.
   * @param {!Object} r Row descriptor.
   */
  function paintTools(r) {
    var t = r.t;
    /**
     * Builds one mode button.
     * @param {string} mode `'onoff'` or `'bookings'`.
     * @param {string} label Button text.
     * @return {!Element} The button.
     */
    var btn = (mode, label) =>
      h(
        "button",
        {
          type: "button",
          class: "seg-btn",
          name: "limit-mode-" + mode,
          "aria-pressed": t.limitMode === mode ? "true" : "false",
          onclick: () => setMode(r, mode),
        },
        label,
      );
    var all =
      t.limitMode === "bookings"
        ? TT.linkBtn("limit-select-all", "Select all times", () =>
            setPick(r, pickable(r, TT.offered(t, r.d))),
          )
        : null;
    ui.clear(r.limitTools);
    r.limitTools.append(
      h(
        "div",
        { class: "seg-control", role: "group", "aria-label": "What a click on a time does" },
        btn("onoff", "On / off"),
        btn("bookings", "Bookings"),
      ),
    );
    if (all) r.limitTools.append(all);
  }

  /**
   * Builds the Bookings-mode controls of an open day card. They sit above
   * the slot grid, outside `r.slotsHost`, so stepping the bar keeps focus.
   * Escape inside the card clears the selection.
   * @param {!Object} r Row descriptor with `slotsHost` set.
   * @return {!Element} The controls.
   */
  TT.limitsPanel = function (r) {
    if (r.t.pick.d !== r.d) r.t.pick = { d: null, times: [] };
    r.limitTools = h("div", { class: "tt-limit-tools" });
    r.limitBar = h("div", { class: "tt-limit-host" });
    /**
     * Clears the selection on Escape. From inside the bar, which goes with
     * the selection, focus moves to the active mode button.
     * @param {!KeyboardEvent} e The key event.
     */
    var onKey = function (e) {
      if (e.key !== "Escape" || !TT.pickOf(r.t, r.d).length) return;
      e.preventDefault();
      var inBar = r.limitBar.contains(e.target);
      setPick(r, []);
      if (inBar) r.limitTools.querySelector('[aria-pressed="true"]')?.focus();
    };
    r.slotsHost.addEventListener("keydown", onKey);
    paintTools(r);
    paintBar(r);
    return h("div", { class: "tt-limits", onkeydown: onKey }, r.limitTools, r.limitBar);
  };
})(window.App);
