/**
 * Answers picked from a list: chips for a few choices and a dropdown for many.
 */
(function (App) {
  "use strict";

  var P = App.formPage;
  var h = App.ui.h;
  var t = P.t;
  var L = P.L;
  var S = P.S;

  /** The most choices shown as chips; more take a dropdown. */
  var MAX_CHIPS = 4;

  /**
   * Lists the options a choice field currently offers, narrowing the top-level
   * `section` field to `-T#` options when Bylaw 2018 is picked and `-T#`
   * sections exist on the form.
   *
   * @param {!Object} field The question.
   * @param {string} path The path of its answer.
   * @return {!Array<!Object>} Active option objects.
   */
  function effectiveOptions(field, path) {
    var all = field.options || [];
    if (path !== "section" || !Rules.isBylaw2018(P.getVal("curriculum"))) return all;
    var narrow = Rules.bylaw2018Sections(all);
    return narrow.length ? narrow : all;
  }

  /**
   * Fills in the only possible answer of a required question, such as a
   * form limited to one specialization.
   *
   * @param {!Object} field The question.
   * @param {string} path The path of its answer.
   * @param {!Array<!Object>} opts The active options.
   * @return {*} The answer now kept.
   */
  function onlyChoice(field, path, opts) {
    var cur = P.getVal(path) || "";
    var only = opts.length === 1 && field.required !== false;
    if (only && String(cur) !== String(opts[0].value)) {
      cur = opts[0].value;
      P.setVal(path, cur);
    }
    return cur;
  }

  /**
   * Clears stale Bylaw 2018 inline errors when curriculum or section changes.
   *
   * @param {boolean} cleared True when an incompatible section was cleared.
   */
  function clearBylawErrors(cleared) {
    if (!Rules.isBylaw2018(P.getVal("curriculum"))) {
      var codeField = Rules.fieldByRole(S.form, "code");
      if (codeField && S.errors[codeField.id]?.error === "bylaw_2018_code") {
        delete S.errors[codeField.id];
        P.paintError(codeField.id);
      }
    }
    if (cleared || S.errors.section?.error === "bylaw_2018_section") {
      delete S.errors.section;
      P.paintError("section");
    }
  }

  /**
   * Repaints the mounted `section` select or chip group with active options.
   *
   * @param {!Element} wrap The `.field[data-path="section"]` wrapper.
   * @param {!Object} sec The section field definition.
   * @param {!Array<!Object>} opts Active option objects.
   * @param {boolean} cleared True when an incompatible section was cleared.
   */
  function repaintSectionControl(wrap, sec, opts, cleared) {
    var sel = wrap.querySelector('select[name="section"]');
    if (sel) {
      var cur = String(P.getVal("section") || "");
      App.ui.clear(sel);
      sel.appendChild(h("option", { value: "" }, t("choose")));
      opts.forEach((o) =>
        sel.appendChild(h("option", { value: o.value, selected: cur === o.value }, L(o.label))),
      );
      sel.value = cur;
      if (cleared) P.hint(sel, t("bylaw2018SectionHint"));
      return;
    }
    var curCtrl = wrap.querySelector(".chips");
    if (!curCtrl) return;
    var fresh = selectControl(sec, "section", curCtrl.id);
    curCtrl.replaceWith(fresh);
    if (cleared) P.hint(fresh, t("bylaw2018SectionHint"));
  }

  /**
   * Rebuilds the mounted `section` options in place when Bylaw changes to or
   * from `"2018"`, clearing a non-`-T#` choice with an inline hint.
   */
  function syncBylawSection() {
    var sec = (S.form?.fields || []).find((f) => f.enabled !== false && f.id === "section");
    if (!sec || !Rules.bylaw2018Sections(sec.options).length) return;
    var opts = effectiveOptions(sec, "section");
    var cur = String(P.getVal("section") || "");
    var cleared = !!(cur && !opts.some((o) => String(o.value) === cur));
    if (cleared) P.setVal("section", "");
    clearBylawErrors(cleared);
    var wrap = P.root.querySelector('.field[data-path="section"]');
    if (wrap) repaintSectionControl(wrap, sec, opts, cleared);
  }

  /**
   * Keeps a picked answer and clears its error.
   *
   * @param {string} path The path of the answer.
   * @param {*} v The answer.
   */
  function pick(path, v) {
    P.setVal(path, v);
    if (S.errors[path]) {
      delete S.errors[path];
      P.paintError(path);
    }
    if (path === "curriculum") syncBylawSection();
    P.saveDraft();
  }

  /**
   * Draws a few choices as chips.
   *
   * @param {!Array<!Object>} opts The active options.
   * @param {string} path The path of its answer.
   * @param {string} id The id of the control.
   * @param {*} cur The answer now.
   * @return {!Element} The chips.
   */
  function chips(opts, path, id, cur) {
    return h(
      "div",
      {
        class: "chips",
        role: "radiogroup",
        id: id,
        "aria-describedby": id + "-err",
      },
      opts.map(function (o) {
        return h(
          "label",
          { class: "chip" },
          h("input", {
            type: "radio",
            name: path,
            value: o.value,
            checked: String(cur) === String(o.value),
            onchange: function () {
              pick(path, o.value);
            },
          }),
          h("span", null, L(o.label)),
        );
      }),
    );
  }

  /**
   * Draws many choices as a dropdown.
   *
   * @param {!Array<!Object>} opts The active options.
   * @param {string} path The path of its answer.
   * @param {string} id The id of the control.
   * @param {*} cur The answer now.
   * @return {!Element} The dropdown.
   */
  function dropdown(opts, path, id, cur) {
    return h(
      "select",
      {
        id: id,
        class: "select",
        name: path,
        "aria-describedby": id + "-help " + id + "-err",
        onchange: function (e) {
          pick(path, e.target.value);
        },
      },
      h("option", { value: "" }, t("choose")),
      opts.map(function (o) {
        return h(
          "option",
          { value: o.value, selected: String(cur) === String(o.value) },
          L(o.label),
        );
      }),
    );
  }

  /**
   * Says whether a choice question is drawn as chips.
   *
   * @param {!Object} field The question.
   * @return {boolean} True for a few choices.
   */
  function usesChips(field) {
    var count = (field.options || []).length;
    return count > 0 && count <= MAX_CHIPS;
  }

  /**
   * Draws a question answered by picking from a list.
   *
   * @param {!Object} field The question.
   * @param {string} path The path of its answer.
   * @param {string} id The id of the control.
   * @return {!Element} Chips for a few choices, a dropdown for more.
   */
  function selectControl(field, path, id) {
    var opts = effectiveOptions(field, path);
    var cur = onlyChoice(field, path, opts);
    if (usesChips(field)) return chips(opts, path, id, cur);
    return dropdown(opts, path, id, cur);
  }

  P.selectControl = selectControl;
  P.usesChips = usesChips;
})(window.App);
