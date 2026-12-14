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
   * Counts remaining open non-past seats across all times of a day.
   * @param {!Object} day Timetable day descriptor.
   * @param {!Object} ctx Picker context (`taken`, `cap`, `now`).
   * @return {number} Total open places on `day`.
   */
  function dayOpenCount(day, ctx) {
    return (day.times || []).reduce((sum, tm) => {
      if (ctx.now && Rules.isPastSlot(day, tm, ctx.now)) return sum;
      return sum + Math.max(0, ctx.cap - (ctx.taken[Rules.slotKey(day.id, tm)] || 0));
    }, 0);
  }

  /**
   * Formats one time option with its range and past/open/taken availability.
   * @param {!Object} day Timetable day descriptor.
   * @param {string} tm Canonical 24h time string.
   * @param {!Object} ctx Context (`taken`, `cap`, `currentKey`, `now`).
   * @return {{value: string, label: string, disabled: boolean}} Option metadata.
   */
  function timeOption(day, tm, ctx) {
    var key = Rules.slotKey(day.id, tm);
    var used = ctx.taken[key] || 0;
    var open = Math.max(0, ctx.cap - used);
    var range = Rules.formatSlotLabel(day, tm);
    if (key === ctx.currentKey)
      return { value: tm, label: range + " (current slot)", disabled: true };
    if (ctx.now && Rules.isPastSlot(day, tm, ctx.now)) {
      return { value: tm, label: range + " (Past)", disabled: true };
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
    list.forEach((it) => {
      var attrs = { value: it.value, disabled: it.disabled, selected: it.value === state.time };
      timeSel.appendChild(h("option", attrs, it.label));
    });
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
   * @param {!Object=} opts Picker options (`excludeId`, `currentSlot`, `today`,
   *     `clockNow`, `onChange`).
   * @return {{node: !Element, value: function(): ?{day: string, time: string}}} Picker handle.
   */
  function slotPicker(form, rows, opts) {
    var o = opts || {};
    var days = form.slots?.days || [];
    var cap = Math.max(1, parseInt(form.slots?.capacity, 10) || 1);
    var cur = o.currentSlot;
    var ctx = {
      taken: takenMap(rows, o.excludeId),
      cap,
      currentKey: cur?.day && cur?.time ? Rules.slotKey(cur.day, cur.time) : "",
      now: o.today ? { date: o.today, time: o.clockNow || "00:00" } : null,
    };
    var firstDay =
      days.find(
        (d) =>
          !(ctx.now && Rules.isPastDay(d, ctx.now)) &&
          (d.times || []).some((tm) => !timeOption(d, tm, ctx).disabled),
      ) || days[0];
    var state = { day: firstDay ? firstDay.id : "", time: "" };
    var [daySel, timeSel] = [
      h("select", { class: "select", name: "slot-day" }),
      h("select", { class: "select", name: "slot-time" }),
    ];
    days.forEach((d) => {
      var past = !!(ctx.now && Rules.isPastDay(d, ctx.now));
      var open = past ? 0 : dayOpenCount(d, ctx);
      var suffix = past ? " (Past)" : open > 0 ? " — " + open + " open" : " (Full)";
      var text = d.label + (d.date ? " (" + d.date + ")" : "") + suffix;
      var attrs = { value: d.id, disabled: past, selected: d.id === state.day };
      daySel.appendChild(h("option", attrs, text));
    });
    /** Refreshes time options for the selected day. */
    function syncTimes() {
      paintTimes(timeSel, days.find((d) => d.id === state.day) || null, ctx, state);
      o.onChange?.();
    }
    /**
     * Reads the selected slot.
     * @return {?{day: string, time: string}} Slot or null.
     */
    function getValue() {
      return state.day && state.time ? { day: state.day, time: state.time } : null;
    }
    daySel.addEventListener("change", () => ((state.day = daySel.value), syncTimes()));
    timeSel.addEventListener("change", () => ((state.time = timeSel.value), o.onChange?.()));
    syncTimes();
    var kids = [A.field("Day", daySel), A.field("Time slot", timeSel)];
    return { node: h("div", { class: "slot-pick-fields" }, kids), value: getValue };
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
     * Runs the primary confirm handler against the mounted modal.
     * @return {!Promise<boolean|undefined>} False to keep modal open.
     */
    function run() {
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
    var picker = slotPicker(form, page.all, {
      today: page?.today,
      clockNow: page?.clockNow,
      onChange: () => dlg?.setError(""),
    });
    var check = String(team.email || "").trim()
      ? A.check("Send confirmation email to team leader", false, (v) => (sendEmail = v), {
          name: "send-email",
        })
      : null;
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
          sendEmail,
        });
        var emailNote =
          sendEmail && res.emailed === false ? " (confirmation email could not be sent)" : "";
        toast("Booked " + res.ref + emailNote, "ok");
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
      currentSlot,
      today: typeof page === "object" ? page?.today : "",
      clockNow: typeof page === "object" ? page?.clockNow : "",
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
