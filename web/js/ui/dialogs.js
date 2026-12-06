/**
 * The messages that sit over a page: a short toast that goes away by
 * itself, and a confirmation dialog that waits for an answer.
 */
(function (App) {
  "use strict";

  var h = App.ui.h;

  /** How long a toast stays, in milliseconds. */
  var TOAST_MS = 3600;

  /** Counter for unique modal dialog title element ids. */
  var dialogSeq = 0;

  /**
   * Finds the box the toasts go in, and makes it the first time.
   *
   * @return {!Element} The box, read aloud politely by screen readers.
   */
  function toastHost() {
    var host = document.getElementById("toasts");
    if (host) return host;
    host = h("div", {
      id: "toasts",
      class: "toasts",
      role: "status",
      "aria-live": "polite",
    });
    document.body.appendChild(host);
    return host;
  }

  /**
   * Shows a short message that goes away by itself.
   *
   * @param {string} message The message.
   * @param {string=} kind Its look, such as 'error' or 'success'.
   */
  function toast(message, kind) {
    var t = h("div", { class: "toast" + (kind ? " toast-" + kind : "") }, message);
    toastHost().appendChild(t);
    setTimeout(function () {
      if (t.parentNode) t.parentNode.removeChild(t);
    }, TOAST_MS);
  }

  /**
   * Makes the two buttons of a confirmation, putting `autofocus` on the safe
   * cancel button.
   *
   * @param {!Object} o The dialog, as confirmDialog takes it.
   * @param {function(boolean)} done Closes the dialog with the answer.
   * @return {{yes: !Element, no: !Element}} The buttons.
   */
  function dialogButtons(o, done) {
    var yes = h(
      "button",
      {
        type: "button",
        class: "btn " + (o.danger ? "btn-danger" : "btn-primary"),
        name: "confirm-yes",
        onclick: function () {
          if (!o.ready || o.ready()) done(true);
        },
      },
      o.confirmText || "OK",
    );
    var no = h(
      "button",
      {
        type: "button",
        class: "btn btn-quiet",
        autofocus: true,
        onclick: function () {
          done(false);
        },
      },
      o.cancelText || "Cancel",
    );
    return { yes: yes, no: no };
  }

  /**
   * Checks whether a pointer event landed outside the dialog's box.
   *
   * @param {!HTMLDialogElement} dialog The modal dialog element.
   * @param {!PointerEvent} e The pointer event.
   * @return {boolean} True when coordinates fall outside the dialog rect.
   */
  function isOutside(dialog, e) {
    var r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  }

  /**
   * Adds coordinate-based backdrop light-dismiss only when the browser lacks
   * native `closedby="any"` support.
   *
   * @param {!HTMLDialogElement} dialog The modal dialog element.
   * @param {function()} dismiss Dismisses the dialog.
   */
  function addBackdropFallback(dialog, dismiss) {
    if ("HTMLDialogElement" in window && "closedBy" in window.HTMLDialogElement.prototype) return;
    var downOutside = false;
    dialog.addEventListener("pointerdown", function (e) {
      downOutside = e.button === 0 && e.target === dialog && isOutside(dialog, e);
    });
    dialog.addEventListener("pointerup", function (e) {
      var shouldClose = downOutside && e.target === dialog && isOutside(dialog, e);
      downOutside = false;
      if (shouldClose) dismiss();
    });
    dialog.addEventListener("pointercancel", function () {
      downOutside = false;
    });
  }

  /**
   * Builds a native `<dialog>` element for confirmation prompts.
   *
   * @param {!Object} o The dialog, as confirmDialog takes it.
   * @param {{yes: !Element, no: !Element}} buttons Its buttons.
   * @return {!HTMLDialogElement} The dialog element.
   */
  function dialogBox(o, buttons) {
    var titleId = "dialog-title-" + ++dialogSeq;
    return h(
      "dialog",
      {
        class: "dialog",
        closedby: "any",
        "aria-labelledby": titleId,
      },
      h("h2", { id: titleId, class: "dialog-title" }, o.title),
      o.body ? h("p", null, o.body) : null,
      o.content || null,
      h("div", { class: "dialog-actions" }, buttons.no, buttons.yes),
    );
  }

  /**
   * Opens a dialog modally when supported, or falls back to `open` plus an
   * Escape key listener and returns a cleanup callback.
   *
   * @param {!HTMLDialogElement} dialog The dialog element.
   * @param {function()} dismiss Dismisses the dialog.
   * @return {?function()} Cleanup function removing fallback listeners, or null.
   */
  function showDialog(dialog, dismiss) {
    if (typeof dialog.showModal === "function") {
      dialog.showModal();
      return null;
    }
    dialog.setAttribute("open", "");
    /**
     * Dismisses the fallback dialog on Escape.
     *
     * @param {!KeyboardEvent} e The key event.
     */
    function onEscape(e) {
      if (e.key === "Escape") dismiss();
    }
    document.addEventListener("keydown", onEscape);
    return function () {
      document.removeEventListener("keydown", onEscape);
    };
  }

  /**
   * Shows a native modal confirmation and resolves once with the answer.
   * Escape, backdrop light-dismiss, or Cancel resolve false.
   *
   * @param {!Object} o The dialog, as confirmDialog takes it.
   * @param {function(boolean)} resolve Gets the answer.
   */
  function openDialog(o, resolve) {
    var settled = false;
    var dialog;
    var unlisten = null;

    /**
     * Finalizes the dialog cleanup and resolves the promise once.
     *
     * @param {boolean} answer True when confirmed.
     */
    function finish(answer) {
      if (settled) return;
      settled = true;
      if (unlisten) unlisten();
      if (dialog.parentNode) dialog.parentNode.removeChild(dialog);
      resolve(answer);
    }

    /**
     * Closes the native dialog with the chosen answer.
     *
     * @param {boolean} answer True when confirmed.
     */
    function done(answer) {
      var val = answer ? "yes" : "no";
      if (dialog.open && typeof dialog.close === "function") dialog.close(val);
      else finish(answer);
    }

    var buttons = dialogButtons(o, done);
    dialog = dialogBox(o, buttons);
    dialog.addEventListener("close", function () {
      var accepted = dialog.returnValue === "yes";
      dialog.returnValue = "";
      finish(accepted);
    });
    addBackdropFallback(dialog, done.bind(null, false));
    document.body.appendChild(dialog);
    unlisten = showDialog(dialog, done.bind(null, false));
    if (document.activeElement !== buttons.no && buttons.no.focus) buttons.no.focus();
  }

  /**
   * Asks for a confirmation, styled like the rest of the page.
   * `o.content` is a node of questions under the text; `o.ready()` then
   * says whether they are answered, and a "no" keeps the dialog open.
   *
   * @param {!Object} o The dialog: `title`, and optionally `body`,
   *     `content`, `ready`, `danger`, `confirmText` and `cancelText`.
   * @return {!Promise<boolean>} True when confirmed.
   */
  function confirmDialog(o) {
    return new Promise(function (resolve) {
      openDialog(o, resolve);
    });
  }

  App.ui.toast = toast;
  App.ui.confirm = confirmDialog;
})(window.App);
