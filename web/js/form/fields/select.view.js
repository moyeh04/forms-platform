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
   * Resolves the sibling field scope for a top-level or member answer path.
   *
   * @param {string} path Answer path (`section` or `members.0.section`).
   * @return {{prefix: string, leaf: string, fields: !Array<!Object>}} Scope info.
   */
  function pathScope(path) {
    var dot = path.lastIndexOf(".");
    if (dot === -1) return { prefix: "", leaf: path, fields: S.form?.fields || [] };
    var parentId = path.split(".")[0];
    var parent = (S.form?.fields || []).find((f) => f.id === parentId);
    return {
      prefix: path.slice(0, dot + 1),
      leaf: path.slice(dot + 1),
      fields: parent?.fields || [],
    };
  }

  /**
   * Lists the options a choice field currently offers, narrowing a `section`
   * field (top-level or per-member) to `-T#` options when its sibling
   * `curriculum` is Bylaw 2018 and `-T#` sections exist.
   *
   * @param {!Object} field The question.
   * @param {string} path The path of its answer.
   * @return {!Array<!Object>} Active option objects.
   */
  function effectiveOptions(field, path) {
    var all = field.options || [];
    var scope = pathScope(path);
    if (scope.leaf !== "section" || !Rules.isBylaw2018(P.getVal(scope.prefix + "curriculum"))) {
      return all;
    }
    var narrow = Rules.bylaw2018Sections(all);
    return narrow.length ? narrow : all;
  }

  /**
   * Fills in the only possible answer of a required question on a new form,
   * without mutating existing answers during edit-mode rendering.
   *
   * @param {!Object} field The question.
   * @param {string} path The path of its answer.
   * @param {!Array<!Object>} opts The active options.
   * @return {*} The answer now kept.
   */
  function onlyChoice(field, path, opts) {
    var cur = P.getVal(path) || "";
    var only = opts.length === 1 && field.required !== false;
    if (only && S.mode !== "edit" && String(cur) !== String(opts[0].value)) {
      cur = opts[0].value;
      P.setVal(path, cur);
    }
    return cur;
  }

  /**
   * Clears stale Bylaw 2018 inline errors in `scope` when curriculum changes.
   *
   * @param {{prefix: string, leaf: string, fields: !Array<!Object>}} scope Sibling scope.
   * @param {boolean} cleared True when an incompatible section was cleared.
   */
  function clearBylawErrors(scope, cleared) {
    var secPath = scope.prefix + "section";
    if (!Rules.isBylaw2018(P.getVal(scope.prefix + "curriculum"))) {
      var codeField = scope.fields.find((f) => f.enabled !== false && f.role === "code");
      var codePath = codeField ? scope.prefix + codeField.id : "";
      if (codePath && S.errors[codePath]?.error === "bylaw_2018_code") {
        delete S.errors[codePath];
        P.paintError(codePath);
      }
    }
    if (cleared || S.errors[secPath]?.error === "bylaw_2018_section") {
      delete S.errors[secPath];
      P.paintError(secPath);
    }
  }

  /**
   * Repaints a mounted `section` select or chip group with active options.
   *
   * @param {!Element} wrap The `.field[data-path]` wrapper.
   * @param {!Object} sec The section field definition.
   * @param {{path: string, opts: !Array<!Object>, cleared: boolean}} info Repaint info.
   */
  function repaintSectionControl(wrap, sec, info) {
    var sel = wrap.querySelector("select");
    if (sel) {
      var cur = String(P.getVal(info.path) || "");
      App.ui.clear(sel);
      sel.appendChild(h("option", { value: "" }, t("choose")));
      info.opts.forEach((o) =>
        sel.appendChild(h("option", { value: o.value, selected: cur === o.value }, L(o.label))),
      );
      sel.value = cur;
      if (info.cleared) P.hint(sel, t("bylaw2018SectionHint"));
      return;
    }
    var curCtrl = wrap.querySelector(".chips");
    if (!curCtrl) return;
    var fresh = selectControl(sec, info.path, curCtrl.id);
    curCtrl.replaceWith(fresh);
    if (info.cleared) P.hint(fresh, t("bylaw2018SectionHint"));
  }

  /**
   * Rebuilds the mounted `section` options in place within `scope` when Bylaw
   * changes to or from `"2018"`, clearing a non-`-T#` choice with a hint.
   *
   * @param {{prefix: string, leaf: string, fields: !Array<!Object>}} scope Sibling scope.
   */
  function syncBylawSection(scope) {
    var secPath = scope.prefix + "section";
    var sec = scope.fields.find((f) => f.enabled !== false && f.id === "section");
    if (!sec || !Rules.bylaw2018Sections(sec.options).length) {
      clearBylawErrors(scope, false);
      return;
    }
    var opts = effectiveOptions(sec, secPath);
    var cur = String(P.getVal(secPath) || "");
    var cleared = !!(cur && !opts.some((o) => String(o.value) === cur));
    if (cleared) P.setVal(secPath, "");
    clearBylawErrors(scope, cleared);
    var wrap = Array.from(P.root.querySelectorAll(".field[data-path]")).find(
      (el) => el.dataset.path === secPath,
    );
    if (wrap) repaintSectionControl(wrap, sec, { path: secPath, opts, cleared });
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
    var scope = pathScope(path);
    if (scope.leaf === "curriculum") syncBylawSection(scope);
    P.saveDraft();
  }

  /**
   * Draws a few choices as chips.
   *
   * @param {{opts: !Array<!Object>, path: string, id: string, cur: *, describedBy: string}} c
   *     Control configuration.
   * @return {!Element} The chips.
   */
  function chips(c) {
    return h(
      "div",
      {
        class: "chips",
        role: "radiogroup",
        id: c.id,
        "aria-describedby": c.describedBy,
      },
      c.opts.map(function (o) {
        return h(
          "label",
          { class: "chip" },
          h("input", {
            type: "radio",
            name: c.path,
            value: o.value,
            checked: String(c.cur) === String(o.value),
            onchange: function () {
              pick(c.path, o.value);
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
   * @param {{opts: !Array<!Object>, path: string, id: string, cur: *, describedBy: string}} c
   *     Control configuration.
   * @return {!Element} The dropdown.
   */
  function dropdown(c) {
    return h(
      "select",
      {
        id: c.id,
        class: "select",
        name: c.path,
        "aria-describedby": c.describedBy,
        onchange: function (e) {
          pick(c.path, e.target.value);
        },
      },
      h("option", { value: "" }, t("choose")),
      c.opts.map(function (o) {
        return h(
          "option",
          { value: o.value, selected: String(c.cur) === String(o.value) },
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
    var describedBy = field.help ? id + "-help " + id + "-err" : id + "-err";
    var cfg = { opts, path, id, cur, describedBy };
    return usesChips(field) ? chips(cfg) : dropdown(cfg);
  }

  P.selectControl = selectControl;
  P.usesChips = usesChips;
})(window.App);
