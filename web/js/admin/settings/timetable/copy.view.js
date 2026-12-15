/**
 * Inline per-day Repeat/Copy drawer with exact booking-impact diffs and
 * booked-slot protection, plus shared drawer action/week-preset helpers.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var TT = A.tt;
  var h = App.ui.h;
  var Rules = window.Rules;

  /**
   * Renders preview pills showing exact New / Update / Booking impact per date.
   * @param {!Array<!Object>} targets Impact rows from `TT.copyImpact`.
   * @return {!Element} Preview strip.
   */
  function impactPills(targets) {
    return h(
      "div",
      { class: "tt-copy-targets" },
      targets.map(function (item) {
        var note = !item.existing
          ? "New"
          : item.orphaned
            ? A.plural(item.orphaned, "booking", "bookings") + " affected"
            : item.keptBooked
              ? A.plural(item.keptBooked, "booking", "bookings") + " kept"
              : "Update";
        if (item.raised) note += " · " + A.plural(item.raised, "limit raised", "limits raised");
        var cls = "tt-copy-pill" + (item.orphaned ? " is-warn" : item.existing ? " is-update" : "");
        return h("span", { class: cls }, Rules.dayLabel(item.date), h("em", null, note));
      }),
    );
  }

  /**
   * Renders the booking-preservation checkbox and warning when target days hold
   * bookings that a raw copy would displace.
   * @param {!Object} opts `{name, rawOrphaned, impact, keepBooked, onToggle}`.
   * @return {?Element} Guard block, or null when no bookings are affected.
   */
  function bookingGuard(opts) {
    if (!opts.rawOrphaned) return null;
    return h(
      "div",
      { class: "tt-copy-guard" },
      h(
        "label",
        { class: "tt-copy-check" },
        h("input", {
          type: "checkbox",
          name: opts.name,
          checked: !!opts.keepBooked,
          onchange: (e) => opts.onToggle(e.target.checked),
        }),
        h("span", null, "Keep slots that already have bookings"),
      ),
      opts.impact.totalOrphaned
        ? h(
            "p",
            { class: "tt-copy-warn", role: "alert" },
            A.plural(opts.impact.totalOrphaned, "booking", "bookings") +
              " on target days will lose their slot. Keep booked slots checked, or tell those" +
              " teams to book again.",
          )
        : h(
            "p",
            { class: "help" },
            A.plural(opts.impact.totalKept, "existing booking", "existing bookings") +
              " on target days will be kept.",
          ),
    );
  }

  /**
   * Renders the per-day "Repeat weekly" tab body.
   * @param {!Object} r Row descriptor `{t, d, i}`.
   * @param {!Object} state Drawer state.
   * @return {!Element} Weekly body.
   */
  function weeklyBody(r, state) {
    var dates = TT.weeklyTargets(r.t, r.d.date, state.weeks);
    var rawImpact = TT.copyImpact(r.t, r.d, dates, false);
    var impact = TT.copyImpact(r.t, r.d, dates, state.keepBooked);
    return h(
      "div",
      { class: "tt-copy-body" },
      h(
        "div",
        { class: "tt-copy-weeks", role: "group", "aria-label": "Weeks to repeat" },
        h("span", { class: "label" }, "Repeat for next"),
        TT.WEEK_CHOICES.map((w) =>
          h(
            "button",
            {
              type: "button",
              class: "toggle-chip sm",
              name: "copy-weeks-" + r.i + "-" + w,
              "aria-pressed": state.weeks === w ? "true" : "false",
              onclick: () => ((state.weeks = w), TT.replaceDayCard(r.t, r.d)),
            },
            A.plural(w, "week", "weeks"),
          ),
        ),
      ),
      impactPills(impact.targets),
      bookingGuard({
        name: "copy-keep-booked-" + r.i,
        rawOrphaned: rawImpact.totalOrphaned,
        impact: impact,
        keepBooked: state.keepBooked,
        onToggle: (v) => ((state.keepBooked = v), TT.replaceDayCard(r.t, r.d)),
      }),
      TT.drawerActions({
        applyName: "copy-apply-" + r.i,
        cancelName: "copy-cancel-" + r.i,
        applyLabel: "Apply to " + A.plural(dates.length, "week", "weeks"),
        canApply: dates.length > 0,
        onApply: () => (
          TT.copyToDates(r.t, r.d, dates, state.keepBooked),
          delete r.d._copy,
          r.t.paint()
        ),
        onCancel: () => (delete r.d._copy, TT.replaceDayCard(r.t, r.d)),
      }),
    );
  }

  /**
   * Builds quick-select links and target checkboxes for copying to other days.
   * @param {!Object} r Row descriptor.
   * @param {!Object} state Drawer state.
   * @param {!Array<!Object>} others Upcoming target days.
   * @return {!Array<!Element>} Quick actions and checkbox grid.
   */
  function otherDayPicker(r, state, others) {
    var srcDow = Rules.utcDate(r.d.date, 0)?.getUTCDay();
    var quick = h(
      "div",
      { class: "tt-copy-quick" },
      TT.linkBtn("copy-all-" + r.i, "Select all upcoming", () => {
        others.forEach((x) => (state.picked[x.date] = true));
        TT.replaceDayCard(r.t, r.d);
      }),
      TT.linkBtn("copy-same-dow-" + r.i, "Same weekday", () => {
        others.forEach((x) => {
          state.picked[x.date] = Rules.utcDate(x.date, 0)?.getUTCDay() === srcDow;
        });
        TT.replaceDayCard(r.t, r.d);
      }),
    );
    var checks = h(
      "div",
      { class: "tt-copy-checks" },
      others.map((other) =>
        h(
          "label",
          { class: "tt-copy-check" },
          h("input", {
            type: "checkbox",
            name: "copy-target-" + r.i + "-" + other.date,
            checked: !!state.picked[other.date],
            onchange: (e) => (
              (state.picked[other.date] = e.target.checked),
              TT.replaceDayCard(r.t, r.d)
            ),
          }),
          h("span", null, other.label),
        ),
      ),
    );
    return [quick, checks];
  }

  /**
   * Renders the per-day "Other upcoming days" tab body (excludes past days).
   * @param {!Object} r Row descriptor `{t, d, i}`.
   * @param {!Object} state Drawer state.
   * @return {!Element} Other-days panel.
   */
  function daysBody(r, state) {
    var others = TT.partitionDays(r.t).upcoming.filter((x) => x.date && x.date !== r.d.date);
    if (!others.length) {
      return h(
        "div",
        { class: "tt-copy-body" },
        h("p", { class: "help" }, "Add another upcoming day first, or use Repeat weekly."),
        TT.drawerActions({
          applyName: "copy-apply-" + r.i,
          cancelName: "copy-cancel-" + r.i,
          applyLabel: "Copy",
          canApply: false,
          onApply: () => {},
          onCancel: () => (delete r.d._copy, TT.replaceDayCard(r.t, r.d)),
        }),
      );
    }
    var selected = others.filter((x) => state.picked[x.date]).map((x) => x.date);
    var rawImpact = TT.copyImpact(r.t, r.d, selected, false);
    var impact = TT.copyImpact(r.t, r.d, selected, state.keepBooked);
    return h(
      "div",
      { class: "tt-copy-body" },
      otherDayPicker(r, state, others),
      bookingGuard({
        name: "copy-keep-booked-" + r.i,
        rawOrphaned: rawImpact.totalOrphaned,
        impact: impact,
        keepBooked: state.keepBooked,
        onToggle: (v) => ((state.keepBooked = v), TT.replaceDayCard(r.t, r.d)),
      }),
      TT.drawerActions({
        applyName: "copy-apply-" + r.i,
        cancelName: "copy-cancel-" + r.i,
        applyLabel: "Copy to " + A.plural(selected.length, "day", "days"),
        canApply: selected.length > 0,
        onApply: () => (
          TT.copyToDates(r.t, r.d, selected, state.keepBooked),
          delete r.d._copy,
          r.t.paint()
        ),
        onCancel: () => (delete r.d._copy, TT.replaceDayCard(r.t, r.d)),
      }),
    );
  }

  /**
   * Opens or closes the per-day Copy / Repeat drawer.
   * @param {!Object} r Row descriptor.
   */
  TT.toggleCopy = function (r) {
    if (r.d._copy) delete r.d._copy;
    else r.d._copy = { mode: "weekly", weeks: TT.DEFAULT_WEEKS, picked: {}, keepBooked: true };
    TT.replaceDayCard(r.t, r.d);
  };

  /**
   * Draws the per-day inline Copy / Repeat drawer.
   * @param {!Object} r Row descriptor `{t, d, i}`.
   * @return {!Element} Drawer element.
   */
  TT.copyDrawer = function (r) {
    var state = r.d._copy;
    /**
     * Draws a mode switch button.
     * @param {string} mode `'weekly'` or `'days'`.
     * @param {string} label Button text.
     * @return {!Element} Tab button.
     */
    function tab(mode, label) {
      return h(
        "button",
        {
          type: "button",
          class: "seg-btn",
          name: "copy-mode-" + mode + "-" + r.i,
          "aria-pressed": state.mode === mode ? "true" : "false",
          onclick: () => ((state.mode = mode), TT.replaceDayCard(r.t, r.d)),
        },
        label,
      );
    }
    return h(
      "div",
      {
        class: "tt-copy-drawer",
        onkeydown: (e) =>
          e.key === "Escape" ? (delete r.d._copy, TT.replaceDayCard(r.t, r.d)) : null,
      },
      h(
        "div",
        { class: "tt-copy-head" },
        h("strong", null, "Repeat or copy " + r.d.label),
        h(
          "div",
          { class: "seg-control", role: "group", "aria-label": "Copy mode" },
          tab("weekly", "Repeat weekly"),
          tab("days", "Other days"),
        ),
      ),
      state.mode === "weekly" ? weeklyBody(r, state) : daysBody(r, state),
    );
  };
})(window.App);
