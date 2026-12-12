/**
 * Reusable timetable form primitives: zero-invalid-state paired Hour/Minute
 * select pickers, duration/break preset + numeric controls with inline errors,
 * bounded steppers, and compact action links.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var TT = A.tt;
  var h = App.ui.h;

  /** Hours on a 12-hour clock face. */
  var CLOCK_HOURS = 12;

  /** Standard 5-minute stops plus :59 for ranges like 21:59–23:59. */
  // oxlint-disable-next-line no-magic-numbers -- standard 5-minute clock stops plus :59
  var MINUTE_STOPS = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 59];

  /**
   * Pads an integer to two digits.
   * @param {number} n Integer 0..59.
   * @return {string} Two-digit string.
   */
  function p2(n) {
    return n < 10 ? "0" + n : String(n);
  }

  /**
   * Formats one 24-hour option label showing both clocks clearly.
   * @param {number} hr Hour 0..23.
   * @param {string} display `'12h'` or `'24h'`.
   * @return {string} Option text.
   */
  function hourLabel(hr, display) {
    var h12 = (hr % CLOCK_HOURS || CLOCK_HOURS) + (hr < CLOCK_HOURS ? " AM" : " PM");
    return display === "24h" ? p2(hr) + " (" + h12 + ")" : h12 + " (" + p2(hr) + ")";
  }

  /**
   * Parses `"HH:MM"` into `{h, m}` integers, falling back to `{h: 0, m: 0}`.
   * @param {string} hhmm Time string.
   * @return {{h: number, m: number}} Parsed parts.
   */
  function splitClock(hhmm) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || "").trim());
    if (!m) return { h: 0, m: 0 };
    var hr = parseInt(m[1], 10);
    var mn = parseInt(m[2], 10);
    return { h: hr === 24 ? 0 : Math.min(24 - 1, Math.max(0, hr)), m: Math.min(60 - 1, mn) };
  }

  /**
   * Builds the minute option list, inserting `cur` if it is a non-standard stop.
   * @param {number} cur Current minute value.
   * @return {!Array<number>} Sorted minute values.
   */
  function minuteChoices(cur) {
    if (MINUTE_STOPS.indexOf(cur) !== -1) return MINUTE_STOPS;
    return MINUTE_STOPS.concat([cur]).sort((a, b) => a - b);
  }

  /**
   * Draws a compact link button inside the timetable editor.
   * @param {string} name Button name attribute.
   * @param {string} label Visible text.
   * @param {!Function} onclick Click handler.
   * @param {?Object=} extra Optional extra attributes.
   * @return {!Element} Button element.
   */
  TT.linkBtn = function (name, label, onclick, extra) {
    var attrs = Object.assign({ type: "button", class: "link-btn", name, onclick }, extra || {});
    return h("button", attrs, label);
  };

  /**
   * Draws a paired Hour + Minute `<select>` time picker that cannot enter an
   * invalid state and works identically on mobile and desktop keyboards.
   * @param {!Object} opts `{name, label, value, display, onChange}`.
   * @return {!Element} Field wrapper with `.sync(hhmm, display)` helper.
   */
  TT.timePicker = function (opts) {
    var parts = splitClock(opts.value);
    var hourSel = h("select", {
      class: "select tt-time-h",
      name: opts.name + "-h",
      "aria-label": opts.label + " hour",
    });
    var minSel = h("select", {
      class: "select tt-time-m",
      name: opts.name + "-m",
      "aria-label": opts.label + " minute",
    });

    /**
     * Populates both `<select>` elements for a given value and display mode.
     * @param {string} val Current HH:MM value.
     * @param {string} disp `'12h'` or `'24h'`.
     */
    function fill(val, disp) {
      var cur = splitClock(val);
      App.ui.clear(hourSel);
      for (var hr = 0; hr < 24; hr++) {
        hourSel.appendChild(
          h("option", { value: p2(hr), selected: hr === cur.h }, hourLabel(hr, disp)),
        );
      }
      App.ui.clear(minSel);
      minuteChoices(cur.m).forEach(function (mn) {
        minSel.appendChild(h("option", { value: p2(mn), selected: mn === cur.m }, ":" + p2(mn)));
      });
      hourSel.value = p2(cur.h);
      minSel.value = p2(cur.m);
    }

    /** Emits the combined `HH:MM` value when either select changes. */
    function changed() {
      opts.onChange(hourSel.value + ":" + minSel.value);
    }

    hourSel.addEventListener("change", changed);
    minSel.addEventListener("change", changed);
    fill(p2(parts.h) + ":" + p2(parts.m), opts.display || "12h");

    var wrap = h(
      "div",
      { class: "field-row tt-time-field" },
      h("span", { class: "label" }, opts.label),
      h("div", { class: "tt-time-pair" }, hourSel, minSel),
    );
    wrap.sync = fill;
    return wrap;
  };

  /**
   * Builds preset pills for a minutes field.
   * @param {!Object} opts Field options.
   * @param {!Element} input Numeric input element.
   * @param {!Element} err Inline error element.
   * @return {?Element} Preset button group, or null.
   */
  function minutesPresets(opts, input, err) {
    if (!opts.presets) return null;
    var bar = h(
      "div",
      { class: "tt-presets", role: "group", "aria-label": opts.label + " presets" },
      opts.presets.map(function (mins) {
        var btnName = opts.presetPrefix + mins;
        return h(
          "button",
          {
            type: "button",
            class: "tt-preset",
            name: btnName,
            "aria-pressed": Number(input.value) === mins ? "true" : "false",
            onclick: function () {
              input.value = String(mins);
              err.hidden = true;
              delete opts.t.inputErrors[opts.errKey];
              bar.querySelectorAll(".tt-preset").forEach((b) => {
                b.setAttribute("aria-pressed", b.name === btnName ? "true" : "false");
              });
              opts.onChange(mins);
            },
          },
          mins + "m",
        );
      }),
    );
    return bar;
  }

  /**
   * Validates and emits changes for a bounded minutes input.
   * @param {!Object} opts Field options.
   * @param {!Element} err Inline error element.
   * @param {string} raw Trimmed input value.
   */
  function applyMinutesInput(opts, err, raw) {
    if (!raw && opts.allowEmpty) {
      err.hidden = true;
      delete opts.t.inputErrors[opts.errKey];
      opts.onChange(null);
      return;
    }
    var v = parseInt(raw, 10);
    if (Number.isNaN(v) || v < opts.limit.MIN || v > opts.limit.MAX) {
      var msg =
        opts.label + " must be between " + opts.limit.MIN + " and " + opts.limit.MAX + " min.";
      err.textContent = msg;
      err.hidden = false;
      opts.t.inputErrors[opts.errKey] = msg;
      return;
    }
    err.hidden = true;
    delete opts.t.inputErrors[opts.errKey];
    opts.onChange(v);
  }

  /**
   * Draws a bounded minutes input with optional preset pills and inline error.
   * @param {!Object} opts `{t, name, errKey, label, value, placeholder, limit,
   *     presets, onChange}`.
   * @return {!Element} Field wrapper.
   */
  TT.minutesField = function (opts) {
    var errId = "tt-err-" + opts.name;
    var err = h("span", { class: "tt-field-err", id: errId, role: "alert", hidden: true });
    var input = h("input", {
      id: opts.name,
      class: "input tt-num-input",
      type: "number",
      inputmode: "numeric",
      min: String(opts.limit.MIN),
      max: String(opts.limit.MAX),
      placeholder: opts.placeholder || "",
      name: opts.name,
      value: opts.value === undefined || opts.value === null ? "" : String(opts.value),
      "aria-describedby": errId,
      oninput: (e) => applyMinutesInput(opts, err, String(e.target.value).trim()),
    });
    var bar = minutesPresets(opts, input, err);
    return h(
      "div",
      { class: "field-row tt-min-field" },
      h("label", { class: "label", for: opts.name }, opts.label),
      h("div", { class: "tt-min-row" }, h("span", { class: "tt-unit" }, input, "min"), bar),
      err,
    );
  };

  /**
   * Builds one +/- stepper button.
   * @param {!Object} cfg `{name, label, symbol, disabled, onClick}`.
   * @return {!Element} Stepper button.
   */
  function stepButton(cfg) {
    return h(
      "button",
      {
        type: "button",
        class: "icon-btn sm",
        name: cfg.name,
        "aria-label": cfg.label,
        disabled: cfg.disabled,
        onclick: cfg.onClick,
      },
      cfg.symbol,
    );
  }

  /**
   * Draws a bounded +/- stepper row that disables buttons at their limits.
   * @param {!Object} o `{title, helpEl, value, min, max, name, downLabel,
   *     upLabel, onChange}`.
   * @return {!Element} Stepper row.
   */
  TT.stepperRow = function (o) {
    var cur = o.value;
    var val = h("output", { class: "stepper-val", name: o.name }, String(cur));
    var down = stepButton({
      name: o.name + "-down",
      label: o.downLabel,
      symbol: "−",
      disabled: cur <= o.min,
      onClick: () => step(-1),
    });
    var up = stepButton({
      name: o.name + "-up",
      label: o.upLabel,
      symbol: "+",
      disabled: cur >= o.max,
      onClick: () => step(1),
    });

    /**
     * Moves value by `by`, updates button limits, and notifies owner.
     * @param {number} by Step delta (-1 or 1).
     */
    function step(by) {
      var next = Math.max(o.min, Math.min(o.max, cur + by));
      if (next === cur) return;
      cur = next;
      val.textContent = String(cur);
      down.disabled = cur <= o.min;
      up.disabled = cur >= o.max;
      o.onChange(cur);
    }

    var btns = h("div", { class: "stepper" }, down, val, up);
    var head = h("div", null, h("span", { class: "label" }, o.title), o.helpEl);
    return h("div", { class: "tt-rule-row" }, head, btns);
  };
})(window.App);
