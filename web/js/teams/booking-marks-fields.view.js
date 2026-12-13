/**
 * Dialog-chunk parsing, inline field validation, live subtotal/total
 * calculation, and keyed change collection for the adaptive Mark Entry dialog.
 */
(function (App) {
  "use strict";

  var ui = App.ui;
  var h = ui.h;

  /** Decimal rounding multiplier for live subtotals and totals. */
  var PRECISION = 100;

  /**
   * Parses and validates one mark input string against `[0, max]`.
   * @param {string} raw Raw input text.
   * @param {number} max Criterion maximum.
   * @return {{empty: boolean, val: ?number, ok: boolean, msg: string}} Parse result.
   */
  function parseMark(raw, max) {
    var s = String(raw ?? "").trim();
    if (!s) return { empty: true, val: null, ok: true, msg: "" };
    var n = Number(s);
    if (!Number.isFinite(n)) {
      return { empty: false, val: null, ok: false, msg: "Enter a number from 0 to " + max + "." };
    }
    if (n < 0) return { empty: false, val: n, ok: false, msg: "Enter 0 or higher." };
    if (n > max) return { empty: false, val: n, ok: false, msg: "Enter " + max + " or lower." };
    return { empty: false, val: n, ok: true, msg: "" };
  }

  /**
   * Resolves the stable key for a member (`key` for redacted links, else `code`).
   * @param {!Object} m Member object from `view.members`.
   * @param {number} i Positional fallback index.
   * @return {string} Member map key.
   */
  function memberKey(m, i) {
    return m.key || m.code || String(i);
  }

  /**
   * Shows or clears an inline field validation message and ARIA attributes.
   * @param {!Object} f Field handle (`input`, `errEl`).
   * @param {string} msg Error message, or '' to clear.
   */
  function setFieldError(f, msg) {
    f.errEl.textContent = msg;
    f.errEl.hidden = !msg;
    f.input.classList.toggle("is-invalid", !!msg);
    if (msg) {
      f.input.setAttribute("aria-invalid", "true");
      f.input.setAttribute("aria-describedby", f.errEl.id);
    } else {
      f.input.removeAttribute("aria-invalid");
      f.input.removeAttribute("aria-describedby");
    }
  }

  /**
   * Builds one editable score input with `/ max`, conflict diff hint, and error slot.
   * @param {!Object} spec Input descriptor (`name`, `errId`, `val`, `max`, `label`, `cid`, `mKey`).
   * @param {function(!Object)} onInput Called on every input event.
   * @return {!Object} Field handle.
   */
  function makeField(spec, onInput) {
    var input = h("input", {
      class: "input mark-input",
      type: "number",
      inputmode: "decimal",
      min: "0",
      max: String(spec.max),
      step: "any",
      name: spec.name,
      value: spec.val === null || spec.val === undefined ? "" : String(spec.val),
      "aria-label": spec.label,
    });
    var diffEl = h("span", { class: "marks-diff-hint", hidden: true });
    var errEl = h("p", {
      class: "error marks-field-err",
      id: spec.errId,
      role: "alert",
      hidden: true,
    });
    var wrap = h(
      "span",
      { class: "marks-input-wrap" },
      input,
      h("span", { class: "marks-of" }, "/ " + spec.max),
    );
    var field = { wrap, input, diffEl, errEl, max: spec.max, cid: spec.cid, mKey: spec.mKey };
    input.addEventListener("input", () => onInput(field));
    return field;
  }

  /**
   * Tallies valid filled scores for one scope (team or one member).
   * @param {!Object} state Dialog state.
   * @param {!Array<!Object>} criteria Criteria list.
   * @param {?Object} fields Field handle map by criterion id.
   * @param {?Object} stored Stored value map by criterion id.
   * @return {{sum: number, filled: number, bad: boolean}} Tally.
   */
  function tallyScope(state, criteria, fields, stored) {
    var out = { sum: 0, filled: 0, bad: false };
    criteria.forEach((c) => {
      var f = fields?.[c.id];
      var sv = stored?.[c.id];
      var r =
        state.canEdit && f
          ? parseMark(f.input.value, f.max)
          : { empty: sv == null, val: sv == null ? null : Number(sv), ok: true };
      if (!r.ok) out.bad = true;
      else if (!r.empty) {
        out.filled += 1;
        out.sum += r.val;
      }
    });
    return out;
  }

  /**
   * Recalculates and paints the live team subtotal and every member's total.
   * @param {!Object} state Dialog state.
   */
  function paintLive(state) {
    var team = tallyScope(state, state.teamC, state.teamFields, state.view.team);
    if (state.teamSubEl) {
      var max = state.view.teamMax;
      var suffix = team.filled < state.teamC.length ? " (partial)" : "";
      var sum = Math.round(team.sum * PRECISION) / PRECISION;
      var body = team.bad || !team.filled ? "— / " + max : sum + " / " + max + suffix;
      state.teamSubEl.textContent = "Team subtotal: " + body;
    }
    var expected = state.view.criteria.length;
    state.view.members.forEach((m, i) => {
      var mKey = memberKey(m, i);
      var el = state.memberTotals[mKey];
      if (!el) return;
      var ind = tallyScope(state, state.indC, state.memberFields[mKey], m.values);
      ui.clear(el);
      var err = team.bad || ind.bad;
      el.classList.toggle("is-err", err);
      var lbl = h("span", { class: "marks-total-lbl" }, "Total: ");
      if (err) {
        el.append(lbl, "—");
        return;
      }
      var filled = team.filled + ind.filled;
      if (expected > 0 && filled === expected) {
        var total = Math.round((team.sum + ind.sum) * PRECISION) / PRECISION;
        el.append(lbl, total + " / " + state.view.grandMax);
        return;
      }
      el.append(lbl, "—", h("span", { class: "total-sub" }, filled + "/" + expected));
    });
  }

  /**
   * Extracts `{critId: number | ""}` scores from a set of criterion inputs.
   * @param {!Array<!Object>} criteria Criteria list.
   * @param {!Object} fields Field handles keyed by criterion id.
   * @return {!Object<string, (number|string)>} Score patch map.
   */
  function readPatch(criteria, fields) {
    var out = {};
    criteria.forEach((c) => {
      var r = parseMark(fields[c.id].input.value, c.max);
      out[c.id] = r.empty ? "" : r.val;
    });
    return out;
  }

  /**
   * Validates every field inline and collects the keyed save payload.
   * @param {!Object} state Dialog state.
   * @param {string} baseAt Optimistic concurrency timestamp.
   * @return {?Object} Keyed change payload, or null when any field is invalid.
   */
  function collectChange(state, baseAt) {
    var firstBad = null;
    state.allFields.forEach((f) => {
      var res = parseMark(f.input.value, f.max);
      setFieldError(f, res.ok ? "" : res.msg);
      if (!res.ok && !firstBad) firstBad = f;
    });
    if (firstBad) {
      state.dlg.setError("Fix the highlighted marks before saving.");
      firstBad.input.focus();
      return null;
    }
    var change = { baseAt };
    if (state.teamC.length) change.team = readPatch(state.teamC, state.teamFields);
    if (state.indC.length) {
      change.members = {};
      state.view.members.forEach((m, i) => {
        var mKey = memberKey(m, i);
        change.members[mKey] = readPatch(state.indC, state.memberFields[mKey]);
      });
    }
    return change;
  }

  App.marksFields = { parseMark, memberKey, setFieldError, makeField, paintLive, collectChange };
})(window.App);
