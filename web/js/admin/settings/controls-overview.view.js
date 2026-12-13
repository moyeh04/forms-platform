/**
 * Form Controls Summary Grid at the top of the Setup tab: quick status tiles
 * and direct switches that stay in sync with the underlying Setup panels.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var h = App.ui.h;

  /**
   * Opens a Setup panel and scrolls it into view.
   *
   * @param {?Element} panel The Setup panel to reveal.
   */
  function jumpTo(panel) {
    if (!panel) return;
    if (panel.focusPanel) panel.focusPanel();
    else {
      panel.setOpen(true);
      if (panel.scrollIntoView) panel.scrollIntoView({ block: "start" });
    }
  }

  /**
   * Syncs a panel checkbox with a boolean value and dispatches a change event
   * so panel logic and the dirty save bar update cleanly.
   *
   * @param {?Element} panel The owning Setup panel.
   * @param {string} selector CSS selector for the backing checkbox.
   * @param {boolean} on New checked state.
   */
  function syncTarget(panel, selector, on) {
    var target = panel ? panel.querySelector(selector) : null;
    if (!target || target.checked === on) return;
    target.checked = on;
    target.dispatchEvent(new Event("change", { bubbles: true }));
  }

  /**
   * Reads the live boolean state of a panel's backing switch element.
   *
   * @param {?Element} panel The owning Setup panel.
   * @param {string} selector CSS selector for the backing checkbox.
   * @return {boolean} Current checked state.
   */
  function readTarget(panel, selector) {
    var target = panel ? panel.querySelector(selector) : null;
    return !!(target && target.checked);
  }

  /**
   * Draws a status-summary tile with an optional live switch.
   *
   * @param {!Object} spec Tile spec: `name`, `panel`, optional `switchName`,
   *     `targetSelector`, `statusForm`.
   * @return {{node: !Element, paint: function()}} The tile element and painter.
   */
  function makeTile(spec) {
    var val = h("span", { class: "control-tile-val" });
    var btn = h(
      "button",
      {
        type: "button",
        class: "control-tile-btn",
        onclick: jumpTo.bind(null, spec.panel),
      },
      h("span", { class: "control-tile-name" }, spec.name),
      val,
    );
    var sw = spec.switchName
      ? h("input", {
          type: "checkbox",
          role: "switch",
          class: "switch-input",
          name: spec.switchName,
          "aria-label": spec.name,
          checked: readTarget(spec.panel, spec.targetSelector),
          onchange: function (e) {
            syncTarget(spec.panel, spec.targetSelector, e.target.checked);
          },
        })
      : null;
    var badgeEl = spec.statusForm ? A.badge("", "") : null;

    /** Refreshes tile text, badge, and switch state from the form model. */
    function paint() {
      val.textContent = spec.panel.summary ? spec.panel.summary() : "";
      if (sw) sw.checked = readTarget(spec.panel, spec.targetSelector);
      if (badgeEl) {
        var st = spec.statusForm.status;
        badgeEl.textContent = st.charAt(0).toUpperCase() + st.slice(1);
        badgeEl.className = "badge " + st;
      }
    }
    paint();
    return {
      node: h("div", { class: "control-tile" }, btn, sw || badgeEl),
      paint: paint,
    };
  }

  /**
   * Builds the tile specs for the current form type.
   *
   * @param {!Object} f The form model.
   * @param {!Object} panels Map of Setup panels.
   * @return {!Array<!Object>} Ordered tile specs.
   */
  function tileSpecs(f, panels) {
    var specs = [
      { name: "Status", panel: panels.general, statusForm: f },
      {
        name: "Edit keys",
        panel: panels.editKey,
        switchName: "overview-editKey",
        targetSelector: '[name="editKeyEnabled"]',
      },
      {
        name: "Confirmation emails",
        panel: panels.emails,
        switchName: "overview-confirmEmail",
        targetSelector: '[name="confirmEmail"]',
      },
    ];
    if (panels.marks) {
      specs.push({
        name: "Booking marks",
        panel: panels.marks,
        switchName: "overview-marks",
        targetSelector: '[name="marks-enabled"]',
      });
    }
    if (panels.progress) specs.push({ name: "Progress tracking", panel: panels.progress });
    if (panels.alerts) specs.push({ name: "Small-team alerts", panel: panels.alerts });
    specs.push({ name: "Review steps", panel: panels.review });
    return specs;
  }

  /**
   * Draws the Form Controls Summary Grid pinned at the top of Setup.
   *
   * @param {!Object} s Settings state.
   * @param {!Object} panels Map of Setup panels (`general`, `editKey`,
   *     `emails`, `review`, `progress`, `alerts`, `marks`).
   * @return {!Element} The summary grid section.
   */
  A.controlsOverview = function (s, panels) {
    var tiles = tileSpecs(s.f, panels).map(makeTile);
    var node = h(
      "section",
      { class: "controls-overview", "aria-label": "Form controls" },
      h(
        "div",
        { class: "controls-overview-head" },
        h("h2", null, "Form controls"),
        h("span", { class: "muted-note" }, "Click any card to open its full section."),
      ),
      h(
        "div",
        { class: "controls-grid" },
        tiles.map(function (t) {
          return t.node;
        }),
      ),
    );
    node.pinned = true;
    /** Repaints every control tile after any form edit. */
    node.refresh = function () {
      tiles.forEach(function (t) {
        t.paint();
      });
    };
    /** No-op summary hook expected by the settings save bar. */
    node.paintSummary = function () {};
    return node;
  };
})(window.App);
