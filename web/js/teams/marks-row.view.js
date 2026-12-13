/**
 * Criterion row DOM and inline field validation for the shared Marks Criteria
 * Builder (used by Admin Setup and Viewer Configure Marks).
 */
(function (App) {
  "use strict";

  var ui = App.ui;
  var h = ui.h;
  var icon = ui.icon;

  /** Generic cycling placeholders for newly added mark criteria. */
  var PLACEHOLDERS = ["e.g. Demo quality", "e.g. Code review", "e.g. Discussion"];

  /** Minimum input step hint for decimal maximums. */
  var MIN_MAX_ATTR = "0.5";

  /** Size of the remove-row trash icon, in pixels. */
  var TRASH_ICON = 16;

  /**
   * Shows or clears an inline criterion field error and its ARIA bindings.
   * @param {!HTMLInputElement} input Field input element.
   * @param {!Element} errEl Error paragraph element.
   * @param {string} msg Error copy, or '' to clear.
   */
  function setFieldError(input, errEl, msg) {
    errEl.textContent = msg;
    errEl.hidden = !msg;
    if (msg) {
      input.setAttribute("aria-invalid", "true");
      input.setAttribute("aria-describedby", errEl.id);
    } else {
      input.removeAttribute("aria-invalid");
      input.removeAttribute("aria-describedby");
    }
  }

  /**
   * Validates one criterion name against empty, length, and uniqueness rules.
   * @param {!Array<!Object>} list Current criteria array.
   * @param {number} idx Row index.
   * @return {string} Error sentence, or ''.
   */
  function nameError(list, idx) {
    var name = String(list[idx]?.name || "").trim();
    if (!name) return "Enter a name for this criterion.";
    if (name.length > Rules.MARK_NAME_MAX) {
      return "Use " + Rules.MARK_NAME_MAX + " characters or fewer.";
    }
    var lower = name.toLowerCase();
    var dup = list.some(
      (other, j) =>
        j !== idx &&
        String(other.name || "")
          .trim()
          .toLowerCase() === lower,
    );
    return dup ? 'Use a unique name. Another criterion is already called "' + name + '".' : "";
  }

  /**
   * Validates one criterion maximum against `(0, MARK_MAX_VALUE]`.
   * @param {*} raw Raw maximum value on the criterion.
   * @return {string} Error sentence, or ''.
   */
  function maxError(raw) {
    var n = Rules.markNumber(raw);
    if (n === null || !Number.isFinite(n) || n <= 0 || n > Rules.MARK_MAX_VALUE) {
      return "Enter a number above 0, up to " + Rules.MARK_MAX_VALUE + ".";
    }
    return "";
  }

  /**
   * Syncs a row's index, field names, error ids, ARIA labels, and boundary states.
   * @param {!Object} row Row handle.
   * @param {number} i 0-based index.
   * @param {number} len Total criteria count.
   */
  function syncRowMeta(row, i, len) {
    var title = String(row.c.name || "").trim() || "Criterion " + (i + 1);
    row.num.textContent = String(i + 1);
    row.nameIn.name = "crit-name-" + i;
    row.nameIn.setAttribute("aria-label", "Criterion " + (i + 1) + " name");
    row.nameErr.id = "crit-err-name-" + i;
    if (row.nameIn.hasAttribute("aria-invalid")) {
      row.nameIn.setAttribute("aria-describedby", row.nameErr.id);
    }
    row.scopeGroup.setAttribute("aria-label", "Scope for " + title);
    row.maxIn.name = "crit-max-" + i;
    row.maxIn.setAttribute("aria-label", "Maximum mark for " + title);
    row.maxErr.id = "crit-err-max-" + i;
    if (row.maxIn.hasAttribute("aria-invalid")) {
      row.maxIn.setAttribute("aria-describedby", row.maxErr.id);
    }
    row.up.name = "crit-up-" + i;
    row.up.setAttribute("aria-label", "Move " + title + " up");
    row.up.disabled = i === 0;
    row.down.name = "crit-down-" + i;
    row.down.setAttribute("aria-label", "Move " + title + " down");
    row.down.disabled = i === len - 1;
    row.remove.name = "crit-remove-" + i;
    row.remove.setAttribute("aria-label", "Remove " + title);
    row.remove.hidden = len <= 1;
  }

  /**
   * Builds the `Team | Individual` segmented radio control for one criterion.
   * @param {!Object} g Builder state.
   * @param {!Object} c Criterion object mutated on pick.
   * @return {!Element} Segmented radio group element.
   */
  function buildScopeControl(g, c) {
    var btns = [
      [MarkScope.TEAM, "Team"],
      [MarkScope.INDIVIDUAL, "Individual"],
    ].map((pair) => {
      var active = c.scope === pair[0];
      return h(
        "button",
        {
          type: "button",
          class: "seg-btn",
          role: "radio",
          tabindex: active ? 0 : -1,
          "aria-checked": active ? "true" : "false",
          dataset: { scope: pair[0] },
        },
        pair[1],
      );
    });
    /**
     * Switches the criterion scope and updates ARIA checked and roving tabindex.
     * @param {string} next Target MarkScope value.
     */
    function pick(next) {
      c.scope = next;
      btns.forEach((b) => {
        var on = b.dataset.scope === next;
        b.setAttribute("aria-checked", on ? "true" : "false");
        b.setAttribute("tabindex", String(on ? 0 : -1));
      });
      g.onChange();
    }
    btns.forEach((btn, idx) => {
      btn.addEventListener("click", () => pick(btn.dataset.scope));
      btn.addEventListener("keydown", (e) => {
        if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
        e.preventDefault();
        var other = btns[1 - idx];
        pick(other.dataset.scope);
        other.focus();
      });
    });
    return h("div", { class: "seg-control marks-scope", role: "radiogroup" }, btns);
  }

  /**
   * Re-evaluates visible name alerts on sibling rows so resolved duplicates clear.
   * @param {!Object} g Builder state.
   * @param {?Object=} skip Optional row currently being typed into.
   */
  function refreshNameErrors(g, skip) {
    g.rows.forEach((other, idx) => {
      if (other === skip || !other.nameIn.hasAttribute("aria-invalid")) return;
      setFieldError(other.nameIn, other.nameErr, nameError(g.marks.criteria, idx));
    });
  }

  /**
   * Wires input, blur, move, and remove event listeners on a criterion row.
   * @param {!Object} g Builder state.
   * @param {!Object} row Row handle.
   */
  function wireRowEvents(g, row) {
    row.nameIn.addEventListener("input", () => {
      row.c.name = row.nameIn.value;
      setFieldError(row.nameIn, row.nameErr, "");
      refreshNameErrors(g, row);
      syncRowMeta(row, g.rows.indexOf(row), g.rows.length);
      g.onChange();
    });
    row.nameIn.addEventListener("blur", () => {
      setFieldError(row.nameIn, row.nameErr, nameError(g.marks.criteria, g.rows.indexOf(row)));
    });
    row.maxIn.addEventListener("input", () => {
      var raw = row.maxIn.value.trim();
      var parsed = Rules.markNumber(raw);
      row.c.max = raw === "" || parsed === null || !Number.isFinite(parsed) ? raw : parsed;
      setFieldError(row.maxIn, row.maxErr, "");
      g.onChange();
    });
    row.maxIn.addEventListener("blur", () =>
      setFieldError(row.maxIn, row.maxErr, maxError(row.c.max)),
    );
    row.up.addEventListener("click", () => g.move(row, -1));
    row.down.addEventListener("click", () => g.move(row, 1));
    row.remove.addEventListener("click", () => g.remove(row));
  }

  /**
   * Builds one interactive criterion row (`<li>`) and returns its control handle.
   * @param {!Object} g Builder state.
   * @param {!Object} c Criterion object mutated in place.
   * @param {number} i Initial 0-based index.
   * @return {!Object} Row handle with DOM references.
   */
  function buildRow(g, c, i) {
    var num = h("span", { class: "marks-crit-n" }, String(i + 1));
    var nameErr = h("p", { class: "error marks-crit-err", role: "alert", hidden: true });
    var nameIn = h("input", {
      class: "input",
      type: "text",
      maxlength: String(Rules.MARK_NAME_MAX),
      dir: "auto",
      value: c.name || "",
      placeholder: PLACEHOLDERS[i % PLACEHOLDERS.length],
    });
    var scopeGroup = buildScopeControl(g, c);
    var maxErr = h("p", { class: "error marks-crit-err", role: "alert", hidden: true });
    var maxIn = h("input", {
      class: "input marks-max-input",
      type: "number",
      inputmode: "decimal",
      min: MIN_MAX_ATTR,
      max: String(Rules.MARK_MAX_VALUE),
      step: "any",
      value: c.max === "" || c.max === undefined ? "" : String(c.max),
    });
    var [up, down] = ["↑", "↓"].map((t) =>
      h("button", { type: "button", class: "icon-btn sm" }, t),
    );
    var remove = h(
      "button",
      { type: "button", class: "icon-btn sm danger" },
      icon("trash", TRASH_ICON),
    );
    var maxLbl = h(
      "label",
      { class: "marks-max-field" },
      h("span", { class: "marks-max-lbl" }, "Out of"),
      maxIn,
    );
    var el = h(
      "li",
      { class: "marks-crit-row", dataset: { id: c.id || "" } },
      num,
      h("div", { class: "marks-crit-name-cell" }, nameIn, nameErr),
      scopeGroup,
      h("div", { class: "marks-crit-max-cell" }, maxLbl, maxErr),
      h("span", { class: "marks-crit-tools" }, up, down, remove),
    );
    var row = { el, c, num, nameIn, nameErr, scopeGroup, maxIn, maxErr, up, down, remove };
    wireRowEvents(g, row);
    syncRowMeta(row, i, g.marks.criteria.length);
    return row;
  }

  /**
   * Validates every criterion row inline and reports whether all are valid.
   * @param {!Object} g Builder state.
   * @return {boolean} True when every enabled criterion is valid.
   */
  function validateAll(g) {
    if (!g.marks.enabled) return true;
    var ok = g.rows.length > 0 && g.rows.length <= Rules.MARKS_MAX_CRITERIA;
    g.rows.forEach((row, i) => {
      var nErr = nameError(g.marks.criteria, i);
      var mErr = maxError(row.c.max);
      setFieldError(row.nameIn, row.nameErr, nErr);
      setFieldError(row.maxIn, row.maxErr, mErr);
      if (nErr || mErr) ok = false;
    });
    return ok;
  }

  App.marksRow = { buildRow, syncRowMeta, validateAll, refreshNameErrors };
})(window.App);
