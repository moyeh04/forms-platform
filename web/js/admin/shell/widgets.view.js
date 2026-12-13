/**
 * Admin-only form and action primitives (`A.field`, `A.check`, `A.text`,
 * `A.number`, `A.savebar`, `A.actButton`) plus aliases to shared `App.ui`
 * controls (`A.badge`, `A.toggle`, `A.select`).
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var ui = App.ui;
  var h = ui.h;

  A.badge = ui.badge;
  A.toggle = ui.toggle;
  A.select = ui.select;

  /**
   * Draws a control with its label and a help line.
   *
   * @param {string} label The label.
   * @param {!Element} control The control.
   * @param {string=} help The help line.
   * @return {!Element} The field.
   */
  A.field = function (label, control, help) {
    return h(
      "label",
      { class: "field-row" },
      h("span", { class: "label" }, label),
      control,
      help ? h("span", { class: "help" }, help) : null,
    );
  };

  /**
   * Draws a checkbox with its label.
   *
   * @param {*} label The label.
   * @param {boolean} checked True when it starts ticked.
   * @param {function(boolean)} onchange Called with the new value.
   * @param {{disabled: (boolean|undefined), name: (string|undefined)}=} opts
   *     Whether it is greyed out, and its name.
   * @return {!Element} The checkbox.
   */
  A.check = function (label, checked, onchange, opts) {
    var o = opts || {};
    return h(
      "label",
      { class: "check" },
      h("input", {
        type: "checkbox",
        name: o.name || null,
        checked: !!checked,
        disabled: !!o.disabled,
        onchange: (e) => onchange(e.target.checked),
      }),
      label,
    );
  };

  /**
   * Draws an input box that reports each change.
   *
   * @param {string} type The kind of box.
   * @param {*} value Its value.
   * @param {function(string)} onchange Called with each new value.
   * @param {!Object=} attrs Its other attributes.
   * @return {!Element} The box.
   */
  function box(type, value, onchange, attrs) {
    return h(
      "input",
      Object.assign(
        {
          class: "input",
          type: type,
          value: value == null ? "" : value,
          oninput: (e) => onchange(e.target.value),
        },
        attrs || {},
      ),
    );
  }

  /**
   * Draws a text box.
   *
   * @param {*} value Its value.
   * @param {function(string)} onchange Called with each new value.
   * @param {!Object=} attrs Its other attributes.
   * @return {!Element} The box.
   */
  A.text = function (value, onchange, attrs) {
    return box("text", value, onchange, attrs);
  };

  /**
   * Draws a number box with the number keyboard on phones.
   *
   * @param {*} value Its value.
   * @param {function(string)} onchange Called with each new value.
   * @param {!Object=} attrs Its other attributes.
   * @return {!Element} The box.
   */
  A.number = function (value, onchange, attrs) {
    return box("number", value, onchange, Object.assign({ inputmode: "numeric" }, attrs || {}));
  };

  /**
   * Draws a busy-guarded async action button.
   *
   * @param {!Object} o `{name, cls, content, onclick, ariaLabel}`.
   * @return {!Element} Button element.
   */
  A.actButton = function (o) {
    return h(
      "button",
      {
        type: "button",
        class: o.cls,
        name: o.name || null,
        "aria-label": o.ariaLabel || null,
        onclick: (e) => A.busy(e.currentTarget, o.onclick),
      },
      o.content,
    );
  };

  /**
   * Draws the shared sticky `.savebar` shell (`Discard` + primary save + notes).
   *
   * @param {!Object} o `{saveLabel, saveName, onSave, onDiscard, noteText, withWarn}`.
   * @return {{node: !Element, note: !Element, warn: ?Element, saveBtn: !Element}} Bar parts.
   */
  A.savebar = function (o) {
    var note = h("span", { class: "savebar-note", role: "status" }, o.noteText || "");
    var warn = o.withWarn ? h("span", { class: "savebar-warn" }) : null;
    var saveBtn = h(
      "button",
      {
        type: "button",
        class: "btn btn-primary",
        name: o.saveName || "save",
        onclick: () => A.busy(saveBtn, o.onSave),
      },
      o.saveLabel || "Save",
    );
    var discardBtn = h(
      "button",
      { type: "button", class: "btn btn-quiet", name: "discard", onclick: o.onDiscard },
      "Discard",
    );
    var textSlot = warn ? h("span", { class: "savebar-text" }, note, warn) : note;
    var node = h("div", { class: "savebar", hidden: true }, textSlot, discardBtn, saveBtn);
    return { node, note, warn, saveBtn };
  };
})(window.App);
