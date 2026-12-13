/**
 * Admin slot dialogs: Book slot for an unbooked parent team and Move slot for
 * an existing booking, sharing one live-capacity Day/Time selector.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var R = A.responses;
  var Rules = window.Rules;
  var ui = App.ui;
  var h = ui.h;
  var toast = ui.toast;

  /**
   * Counts taken bookings per `day|time` key, optionally ignoring one booking.
   * @param {!Array<!Object>} rows Active bookings.
   * @param {string=} excludeId Submission id to ignore.
   * @return {!Object<string, number>} Taken count per slot key.
   */
  function takenMap(rows, excludeId) {
    var counts = Object.create(null);
    (rows || []).forEach((s) => {
      if (excludeId && s.id === excludeId) return;
      var sl = s.data?.slot;
      var key = sl?.day && sl?.time ? Rules.slotKey(sl.day, sl.time) : s.slot || "";
      if (key) counts[key] = (counts[key] || 0) + 1;
    });
    return counts;
  }

  /**
   * Counts remaining open seats across all times of a day.
   * @param {!Object} day Timetable day descriptor.
   * @param {!Object<string, number>} taken Taken counts by slot key.
   * @param {number} cap Maximum bookings per slot.
   * @return {number} Total open places on `day`.
   */
  function dayOpenCount(day, taken, cap) {
    return (day.times || []).reduce(
      (sum, tm) => sum + Math.max(0, cap - (taken[Rules.slotKey(day.id, tm)] || 0)),
      0,
    );
  }

  /**
   * Formats one time option with its range and open/taken availability.
   * @param {!Object} day Timetable day descriptor.
   * @param {string} tm Canonical 24h time string.
   * @param {{taken: !Object<string, number>, cap: number, currentKey: string}} ctx Context.
   * @return {{value: string, label: string, disabled: boolean}} Option metadata.
   */
  function timeOption(day, tm, ctx) {
    var key = Rules.slotKey(day.id, tm);
    var used = ctx.taken[key] || 0;
    var open = Math.max(0, ctx.cap - used);
    var range = Rules.formatSlotLabel(day, tm);
    if (key === ctx.currentKey) {
      return { value: tm, label: range + " (current slot)", disabled: true };
    }
    var status =
      open > 0 ? open + " of " + ctx.cap + " open" : "Full (" + used + "/" + ctx.cap + ")";
    return { value: tm, label: range + " — " + status, disabled: open === 0 };
  }

  /**
   * Populates the time `<select>` for the active day and picks the first open slot.
   * @param {!Element} timeSel Time select element.
   * @param {?Object} day Active timetable day descriptor.
   * @param {{taken: !Object<string, number>, cap: number, currentKey: string}} ctx Context.
   * @param {{day: string, time: string}} state Mutable picker state.
   */
  function paintTimes(timeSel, day, ctx, state) {
    ui.clear(timeSel);
    var list = day ? (day.times || []).map((tm) => timeOption(day, tm, ctx)) : [];
    var firstOpen = list.find((it) => !it.disabled);
    state.time = firstOpen ? firstOpen.value : "";
    list.forEach((it) =>
      timeSel.appendChild(
        h(
          "option",
          { value: it.value, disabled: it.disabled, selected: it.value === state.time },
          it.label,
        ),
      ),
    );
    if (!firstOpen) {
      timeSel.prepend(
        h("option", { value: "", selected: true, disabled: true }, "No open slots on this day"),
      );
    }
  }

  /**
   * Builds Day and Time `<select>` controls reflecting live slot availability.
   * @param {!Object} form Reservation form.
   * @param {!Array<!Object>} rows Current bookings on the form.
   * @param {{excludeId: (string|undefined), currentSlot: (?Object|undefined),
   *     onChange: (function()|undefined)}=} opts Picker options.
   * @return {{node: !Element, value: function(): ?{day: string, time: string}}} Picker handle.
   */
  function slotPicker(form, rows, opts) {
    var o = opts || {};
    var days = form.slots?.days || [];
    var cap = Math.max(1, parseInt(form.slots?.capacity, 10) || 1);
    var taken = takenMap(rows, o.excludeId);
    var cur = o.currentSlot;
    var ctx = {
      taken: taken,
      cap: cap,
      currentKey: cur?.day && cur?.time ? Rules.slotKey(cur.day, cur.time) : "",
    };
    var firstDay =
      days.find((d) => (d.times || []).some((tm) => !timeOption(d, tm, ctx).disabled)) || days[0];
    var state = { day: firstDay ? firstDay.id : "", time: "" };
    var daySel = h("select", { class: "select", name: "slot-day" });
    var timeSel = h("select", { class: "select", name: "slot-time" });
    days.forEach((d) => {
      var open = dayOpenCount(d, taken, cap);
      var suffix = open > 0 ? " — " + open + " open" : " (Full)";
      var text = d.label + (d.date ? " (" + d.date + ")" : "") + suffix;
      daySel.appendChild(h("option", { value: d.id, selected: d.id === state.day }, text));
    });

    /** Refreshes the time options for the currently selected day. */
    function syncTimes() {
      paintTimes(timeSel, days.find((d) => d.id === state.day) || null, ctx, state);
      o.onChange?.();
    }

    /**
     * Reads the selected `{day, time}` slot, or null when none is open.
     * @return {?{day: string, time: string}} Selected slot or null.
     */
    function getValue() {
      return state.day && state.time ? { day: state.day, time: state.time } : null;
    }

    daySel.addEventListener("change", () => ((state.day = daySel.value), syncTimes()));
    timeSel.addEventListener("change", () => ((state.time = timeSel.value), o.onChange?.()));
    syncTimes();
    return {
      node: h(
        "div",
        { class: "slot-pick-fields" },
        A.field("Day", daySel),
        A.field("Time slot", timeSel),
      ),
      value: getValue,
    };
  }

  /**
   * Builds a compact team summary header inside slot dialogs.
   * @param {{number: (number|undefined), ref: string, name: string,
   *     title: string, extra: (string|undefined)}} info Team details.
   * @return {!Element} Summary block.
   */
  function teamSummary(info) {
    var head = info.number ? "Team " + info.number : info.ref;
    return h(
      "div",
      { class: "slot-dialog-summary" },
      h(
        "div",
        { class: "slot-dialog-head" },
        h("span", { class: "team-no" }, head),
        ui.bdi(info.name),
      ),
      info.title ? h("p", { class: "slot-dialog-title" }, info.title) : null,
      info.extra ? h("p", { class: "muted-note" }, info.extra) : null,
    );
  }

  /**
   * Opens a small slot-action modal with Cancel and one primary submit button.
   * @param {string} title Dialog title.
   * @param {!Element} body Dialog body content.
   * @param {{text: string, name: string}} cta Primary button text and name.
   * @param {function(!Object): !Promise} onConfirm Async confirm handler.
   * @return {!Object} Mounted dialog handle.
   */
  function openSlotModal(title, body, cta, onConfirm) {
    var dlg = null;
    /**
     * Runs the primary dialog callback against the mounted modal handle.
     * @return {!Promise<boolean|undefined>} False to keep modal open.
     */
    async function run() {
      return onConfirm(dlg);
    }
    dlg = A.modal(
      title,
      body,
      [
        { text: "Cancel", kind: "quiet" },
        { text: cta.text, kind: "primary", name: cta.name, onclick: run },
      ],
      { size: "sm" },
    );
    return dlg;
  }

  /**
   * Opens the "Book slot" dialog for an unbooked parent team.
   * @param {!Object} form Linked reservation form.
   * @param {!Object} team Unbooked parent team entry.
   * @param {!Object} page Responses page state.
   */
  R.bookForTeam = function (form, team, page) {
    var summary = teamSummary(team);
    if (!(form.slots?.days || []).length) {
      var note = h("p", { class: "muted-note" }, "Add days and slots in Timetable before booking.");
      A.modal("Book slot", h("div", null, summary, note), [{ text: "Close", kind: "quiet" }], {
        size: "sm",
      });
      return;
    }
    var sendEmail = false;
    var dlg = null;
    var picker = slotPicker(form, page.all, { onChange: () => dlg?.setError("") });
    var check = A.check("Send confirmation email to team leader", false, (v) => (sendEmail = v), {
      name: "send-email",
    });
    dlg = openSlotModal(
      "Book slot",
      h("div", null, summary, picker.node, check),
      { text: "Book slot", name: "confirm-book" },
      async (d) => {
        var pick = picker.value();
        if (!pick) return (d?.setError("Choose an open time slot."), false);
        var res = await A.call("admin.bookings.bookForTeam", {
          slug: form.slug,
          parentRef: team.ref,
          slot: pick,
          sendEmail: sendEmail,
        });
        toast("Booked " + res.ref, "ok");
        if (page?.onBooked) page.onBooked(res.submission, team.ref);
        else page?.reload?.();
      },
    );
  };

  /**
   * Opens the "Move slot" dialog for an existing booking.
   * @param {!Object} form Reservation form.
   * @param {!Object} s Existing booking submission.
   * @param {(!Object|function())} page Responses page state or reload callback.
   */
  R.moveSlot = function (form, s, page) {
    var slotField = Rules.fieldByRole(form, "slot");
    var currentSlot = slotField ? s.data?.[slotField.id] : s.data?.slot;
    var rows = typeof page === "object" && Array.isArray(page.all) ? page.all : [];
    var dlg = null;
    var picker = slotPicker(form, rows, {
      excludeId: s.id,
      currentSlot: currentSlot,
      onChange: () => dlg?.setError(""),
    });
    var summary = teamSummary({
      ref: s.ref,
      name: s.name || s.ref,
      title: s.title || "",
      extra: currentSlot ? "Current slot: " + R.slotText(form, currentSlot) : "",
    });
    dlg = openSlotModal(
      "Move slot · " + s.ref,
      h("div", null, summary, picker.node),
      { text: "Move slot", name: "confirm-move" },
      async (d) => {
        var pick = picker.value();
        if (!pick || !slotField) return (d?.setError("Choose another open time slot."), false);
        var dataPatch = {};
        dataPatch[slotField.id] = pick;
        await A.call("admin.submission.update", {
          slug: form.slug,
          submissionId: s.id,
          patch: { data: dataPatch },
        });
        s.data[slotField.id] = pick;
        s.slot = Rules.slotKey(pick.day, pick.time);
        toast("Moved to " + R.slotText(form, pick), "ok");
        if (typeof page === "function") page();
        else if (page?.paint) {
          page.syncSnap?.();
          page.paint();
        }
      },
    );
  };
})(window.App);
