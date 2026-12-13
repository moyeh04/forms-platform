/**
 * A section of the settings page folded to one line: its name and what it
 * is set to now. A click on the line unfolds it.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var h = App.ui.h;

  /** Duration of the focus highlight ring when jumping to a panel, in ms. */
  var FOCUS_MS = 450;

  /** Selector for the first editable control inside an unfolded panel. */
  var FIRST_CONTROL = "input:not(:disabled), select:not(:disabled), textarea:not(:disabled)";

  /**
   * Builds the elements of a folded section.
   *
   * @param {string} title Its name.
   * @param {*} help The help under the name, or null.
   * @param {!Array<*>} body What it holds.
   * @return {{content: !Element, sum: !Element, head: !Element, node: !Element}}
   *     The body, the folded line, the button and the section.
   */
  function frame(title, help, body) {
    var content = h(
      "div",
      { class: "panel-body", hidden: true },
      help ? h("p", { class: "help" }, help) : null,
      body,
    );
    var sum = h("span", { class: "panel-sum" });
    var head = h(
      "button",
      { type: "button", class: "panel-head", "aria-expanded": "false" },
      h("span", { class: "panel-title" }, title),
      sum,
    );
    var node = h(
      "section",
      { class: "panel fold", dataset: { panel: title } },
      h("h2", null, head),
      content,
    );
    node.panelTitle = title;
    return { content: content, sum: sum, head: head, node: node };
  }

  /**
   * Applies open/closed state to a panel and notifies toggle listeners.
   *
   * @param {!Object} parts Panel elements from `frame`.
   * @param {!Array<function(boolean)>} toggles Registered toggle listeners.
   * @param {boolean} open True to unfold it.
   */
  function applyOpen(parts, toggles, open) {
    var on = !!open;
    parts.content.hidden = !on;
    parts.head.setAttribute("aria-expanded", on ? "true" : "false");
    parts.node.classList.toggle("open", on);
    toggles.forEach(function (fn) {
      fn(on);
    });
    if (parts.node.onToggle) parts.node.onToggle(on);
  }

  /**
   * Draws a folded section.
   *
   * @param {string} title Its name.
   * @param {*} help The help under the name, or null.
   * @param {...*} body What it holds.
   * @return {!Element} The section.
   */
  A.panel = function (title, help, ...body) {
    var parts = frame(title, help, body);
    var node = parts.node;
    var toggles = [];

    /**
     * Tells whether the section is unfolded.
     *
     * @return {boolean} True when it is.
     */
    function isOpen() {
      return !parts.content.hidden;
    }

    /** Draws the folded line again. */
    function paintSummary() {
      parts.sum.textContent = node.summary ? node.summary() : "";
    }

    /** Keeps the section open: a work area has nothing to fold to. */
    function pin() {
      node.pinned = true;
      node.classList.add("pinned");
      parts.head.disabled = true;
      node.setOpen(true);
    }

    /** Unfolds the panel, scrolls it into view, flashes focus, and focuses its first control. */
    function focusPanel() {
      node.setOpen(true);
      var reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
      node.scrollIntoView?.({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
      node.classList.remove("is-focused");
      node.classList.add("is-focused");
      setTimeout(() => node.classList.remove("is-focused"), FOCUS_MS);
      var ctrl = parts.content.querySelector(FIRST_CONTROL) || parts.head;
      ctrl?.focus?.({ preventScroll: true });
    }

    node.isOpen = isOpen;
    node.setOpen = applyOpen.bind(null, parts, toggles);
    node.addToggle = toggles.push.bind(toggles);
    node.paintSummary = paintSummary;
    node.pin = pin;
    node.focusPanel = focusPanel;
    parts.head.addEventListener("click", function () {
      node.setOpen(parts.content.hidden);
    });
    return node;
  };
})(window.App);
