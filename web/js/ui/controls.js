/**
 * Shared controls for Admin and Viewer (not loaded by `index.html`): selects,
 * icon buttons, search inputs, segmented controls, badges, metadata tags,
 * actionable empty states, copy buttons, switches, category buckets, and menus.
 */
(function (App) {
  "use strict";

  var ui = App.ui;
  var h = ui.h;
  var icon = ui.icon;
  var TOOL_ICON = 16;
  var NAV_KEYS = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"];
  var ROLE_SPEC = {
    radiogroup: { groupRole: "radiogroup", btnRole: "radio", stateAttr: "aria-checked" },
    tablist: { groupRole: "tablist", btnRole: "tab", stateAttr: "aria-selected" },
    group: { groupRole: "group", btnRole: null, stateAttr: "aria-pressed" },
  };
  var menusBound = false;

  /**
   * Builds one `<option>` or `<optgroup>` node for `ui.select()`.
   * @param {*} o Scalar, `[value, label]` pair, or `{label, options}` group.
   * @param {*} cur Selected value.
   * @return {!Element} Option or optgroup element.
   */
  function selectChild(o, cur) {
    if (o && typeof o === "object" && Array.isArray(o.options)) {
      var kids = o.options.map((c) => selectChild(c, cur));
      return h("optgroup", { label: o.label }, kids);
    }
    var v = Array.isArray(o) ? o[0] : o;
    var lbl = Array.isArray(o) ? o[1] : o;
    return h("option", { value: v, selected: String(v) === String(cur) }, lbl);
  }

  /**
   * Draws a `<select>` supporting flat items or `{label, options}` optgroups.
   * @param {*} value Selected value.
   * @param {!Array<*>} options Entries or optgroups.
   * @param {function(string)} onchange Value change callback.
   * @param {!Object=} attrs Optional extra attributes.
   * @return {!Element} Select element.
   */
  ui.select = function (value, options, onchange, attrs) {
    var extra = Object.assign({}, attrs || {});
    var cls = extra.class ? "select " + extra.class : "select";
    delete extra.class;
    var props = Object.assign({ class: cls, onchange: (e) => onchange(e.target.value) }, extra);
    var opts = options.map((o) => selectChild(o, value));
    return h("select", props, opts);
  };

  /**
   * Draws a quiet toolbar button with an optional icon and label.
   * @param {!Object} o `{icon, label, onclick, name, cls, ariaLabel, title, iconSize}`.
   * @return {!Element} Button element.
   */
  ui.toolButton = function (o) {
    var attrs = {
      type: "button",
      class: o.cls || "btn btn-quiet sm",
      name: o.name || null,
      title: o.title || null,
      "aria-label": o.ariaLabel || null,
      onclick: o.onclick,
    };
    return h("button", attrs, o.icon ? icon(o.icon, o.iconSize || TOOL_ICON) : null, o.label);
  };

  /**
   * Draws a toolbar search input.
   * @param {!Object} o `{value, placeholder, onInput, name, label, cls}`.
   * @return {!Element} Search input element.
   */
  ui.searchInput = function (o) {
    return h("input", {
      class: o.cls || "input toolbar-search",
      type: "search",
      name: o.name || "search",
      value: o.value || "",
      placeholder: o.placeholder || "Search name, code, phone, project",
      "aria-label": o.label || "Search",
      oninput: (e) => o.onInput(e.target.value),
    });
  };

  /**
   * Builds segmented item buttons and wires click + arrow-key navigation.
   * @param {!Object} o Segmented config.
   * @param {!Object} spec ARIA spec from `ROLE_SPEC`.
   * @param {string} cur Current selected value.
   * @param {function(string)} pick Handler called with next value.
   * @return {!Array<!Element>} Button elements.
   */
  function segmentButtons(o, spec, cur, pick) {
    var roving = !!spec.btnRole;
    var btns = (o.items || []).map((raw, idx) => {
      var it = Array.isArray(raw) ? { value: String(raw[0]), label: raw[1] } : raw;
      var val = String(it.value);
      var on = val === cur;
      var attrs = {
        type: "button",
        class: (o.btnCls || "seg-btn") + (it.cls ? " " + it.cls : ""),
        role: spec.btnRole,
        name: it.name || (o.namePrefix ? o.namePrefix + val : null),
        disabled: !!o.disabled || !!it.disabled,
        tabindex: roving ? (on || (!cur && idx === 0) ? 0 : -1) : null,
        dataset: Object.assign({ value: val }, it.dataset || {}),
      };
      attrs[spec.stateAttr] = on ? "true" : "false";
      return h("button", attrs, it.label);
    });
    btns.forEach((btn, idx) => {
      btn.addEventListener("click", () => pick(btn.dataset.value));
      btn.addEventListener("keydown", (e) => {
        if (NAV_KEYS.indexOf(e.key) === -1) return;
        e.preventDefault();
        var step = e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 1;
        var next = btns[(idx + step + btns.length) % btns.length];
        if (!next || next.disabled) return;
        if (roving) pick(next.dataset.value);
        next.focus();
      });
    });
    return btns;
  }

  /**
   * Draws an accessible segmented control with arrow keys and `.sync(val)`.
   * @param {!Object} o `{items, value, label, onPick, role, namePrefix, cls,
   *     btnCls, disabled, allowDeselect}`.
   * @return {!Element} Segmented container with `.sync(nextValue)`.
   */
  ui.segmented = function (o) {
    var spec = ROLE_SPEC[o.role] || ROLE_SPEC.group;
    var roving = !!spec.btnRole;
    var cur = String(o.value == null ? "" : o.value);
    var btns = [];
    /**
     * Updates active ARIA state and roving tabindex in place.
     * @param {string} nextVal Active item value.
     */
    function sync(nextVal) {
      cur = String(nextVal == null ? "" : nextVal);
      btns.forEach((b, idx) => {
        var on = b.dataset.value === cur;
        b.setAttribute(spec.stateAttr, on ? "true" : "false");
        if (roving) b.setAttribute("tabindex", String(on || (!cur && idx === 0) ? 0 : -1));
      });
    }
    /**
     * Picks (or deselects) an item and fires `o.onPick`.
     * @param {string} val Target value.
     */
    function pick(val) {
      var next = o.allowDeselect && val === cur ? "" : val;
      sync(next);
      o.onPick?.(next);
    }
    btns = segmentButtons(o, spec, cur, pick);
    var props = { class: o.cls || "seg-control", role: spec.groupRole, "aria-label": o.label };
    var node = h("div", props, btns);
    node.sync = sync;
    return node;
  };

  /**
   * Draws a semantic status or capability badge.
   * @param {string} text Badge text.
   * @param {string=} kind Modifier or status class.
   * @return {!Element} Badge element.
   */
  ui.badge = (text, kind) =>
    h("span", { class: "badge " + (kind || String(text).toLowerCase()) }, text);

  /**
   * Draws a form's metadata tags (subject code, term, or batch year).
   * @param {?Object} form Form metadata object.
   * @return {!Array<!Element>} Metadata tag elements.
   */
  ui.termTags = function (form) {
    if (!form) return [];
    return FormMetadata.display(form).map((it) => {
      var cls = it.variant === "subject" ? "tag-sm tag-subject" : "tag-sm";
      return h("span", { class: cls }, it.value);
    });
  };

  /**
   * Draws an empty-state callout with an optional recovery action button.
   * @param {string} message Primary empty-state text.
   * @param {!Object=} opts `{actionLabel, onAction, cls, actionName}`.
   * @return {!Element} Empty block.
   */
  ui.empty = function (message, opts) {
    var o = opts || {};
    var act = o.actionLabel && o.onAction;
    var cfg = { label: o.actionLabel, name: o.actionName || "clear-filters", onclick: o.onAction };
    var btn = act ? h("div", { class: "empty-action" }, ui.toolButton(cfg)) : null;
    return h("div", { class: "empty" + (o.cls ? " " + o.cls : "") }, message, btn);
  };

  /**
   * Draws a button that copies a value with clipboard toast feedback.
   * @param {!Object} o `{value, label, toast, iconName, ariaLabel, name, cls, iconSize}`.
   * @return {!Element} Copy button.
   */
  ui.copyButton = function (o) {
    var base = { icon: o.iconName || "copy", label: o.label || "Copy" };
    return ui.toolButton(
      Object.assign(base, o, { onclick: () => void ui.copyToast?.(o.value, o.toast) }),
    );
  };

  /**
   * Draws an accessible `<input type="checkbox" role="switch">` toggle row.
   * @param {*} label Label text or node.
   * @param {boolean} checked Initial checked state.
   * @param {function(boolean)} onchange Called with the new boolean value.
   * @param {!Object=} opts `{name, disabled, help, className}`.
   * @return {!Element} Switch row element.
   */
  ui.toggle = function (label, checked, onchange, opts) {
    var o = opts || {};
    var lbl = h("span", { class: "switch-label" }, label);
    var help = o.help ? h("span", { class: "help switch-help" }, o.help) : null;
    var copy = help ? h("span", { class: "switch-copy" }, lbl, help) : lbl;
    var input = h("input", {
      type: "checkbox",
      role: "switch",
      class: "switch-input",
      name: o.name || null,
      checked: !!checked,
      disabled: !!o.disabled,
      onchange: (e) => onchange(e.target.checked),
    });
    var cls = "switch-row" + (o.className ? " " + o.className : "");
    return h("label", { class: cls }, copy, input);
  };

  /**
   * Groups forms into alphabetical category buckets with uncategorized last.
   * @param {!Array<!Object>} forms Form records.
   * @return {!Array<{key: string, label: string, cards: !Array<!Object>}>} Buckets.
   */
  ui.categoryBuckets = function (forms) {
    var map = Object.create(null);
    (forms || []).forEach((f) => {
      var key = FormMetadata.category(f?.category);
      (map[key] = map[key] || []).push(f);
    });
    return Object.keys(map)
      .sort((a, b) => (!a ? 1 : !b ? -1 : a.localeCompare(b)))
      .map((key) => ({ key, label: key || "General", cards: map[key] }));
  };

  /**
   * Handles Escape and ArrowUp/Down/Home/End navigation for `details.more` menus.
   * @param {!KeyboardEvent} e Key event.
   */
  function onMenuKey(e) {
    if (e.key === "Escape") {
      var open = document.querySelectorAll("details.more[open]");
      open.forEach((d) => (d.open = false));
      open[open.length - 1]?.querySelector("summary")?.focus?.();
      return;
    }
    var menu = e.target?.closest?.("details.more[open]");
    var items = menu ? Array.from(menu.querySelectorAll('[role="menuitem"]:not(:disabled)')) : [];
    if (!items.length) return;
    var i = items.indexOf(document.activeElement);
    var idx = {
      ArrowDown: (i + 1) % items.length,
      ArrowUp: (i <= 0 ? items.length : i) - 1,
      Home: 0,
      End: items.length - 1,
    }[e.key];
    if (idx !== undefined) {
      e.preventDefault();
      items[idx].focus();
    }
  }

  /** Attaches document-level outside-click and keyboard listeners for `details.more`. */
  ui.bindMenus = function () {
    if (menusBound) return;
    menusBound = true;
    document.addEventListener("click", (e) =>
      document.querySelectorAll("details.more[open]").forEach((d) => {
        if (!d.contains(e.target)) d.open = false;
      }),
    );
    document.addEventListener("keydown", onMenuKey);
  };
})(window.App);
