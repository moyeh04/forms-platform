/**
 * Overlays shared by every page: short toasts, the unified native `<dialog>`
 * shell (`App.ui.dialog`), `closeAllDialogs`, and confirmation dialogs.
 */
(function (App) {
  "use strict";

  var h = App.ui.h;
  var TOAST_MS = 3600;
  var EDITABLE =
    'input:not([type="hidden"]):not(:disabled), select:not(:disabled), textarea:not(:disabled)';
  var dialogSeq = 0;

  /**
   * Shows a short message that disappears automatically, promoting `#toasts`
   * above open modal `<dialog>` elements via manual popover when supported.
   * @param {string} message The message.
   * @param {string=} kind Tone suffix, such as `'ok'` or `'err'`.
   */
  function toast(message, kind) {
    var host = document.getElementById("toasts");
    if (!host) {
      host = h("div", { id: "toasts", class: "toasts", role: "status", "aria-live": "polite" });
      if ("showPopover" in host) host.setAttribute("popover", "manual");
      document.body.appendChild(host);
    }
    var t = h("div", { class: "toast" + (kind ? " toast-" + kind : "") }, message);
    host.appendChild(t);
    if ("showPopover" in host) {
      try {
        host.hidePopover?.();
      } catch {}
      try {
        host.showPopover();
      } catch {}
    }
    setTimeout(() => {
      t.remove();
      if (!host.childElementCount && "hidePopover" in host) {
        try {
          host.hidePopover();
        } catch {}
      }
    }, TOAST_MS);
  }

  /**
   * Checks whether a pointer event landed outside the dialog's bounding rect.
   * @param {!HTMLDialogElement} dialog Modal dialog element.
   * @param {!PointerEvent} e Pointer event.
   * @return {boolean} True when outside.
   */
  function isOutside(dialog, e) {
    var r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  }

  /**
   * Adds coordinate-based backdrop dismiss when native `closedby` is absent.
   * @param {!HTMLDialogElement} dialog Modal dialog element.
   * @param {function()} dismiss Closes the dialog.
   */
  function addBackdropFallback(dialog, dismiss) {
    if ("HTMLDialogElement" in window && "closedBy" in window.HTMLDialogElement.prototype) return;
    var downOutside = false;
    dialog.addEventListener("pointerdown", (e) => {
      downOutside = e.button === 0 && e.target === dialog && isOutside(dialog, e);
    });
    dialog.addEventListener("pointerup", (e) => {
      var closeIt = downOutside && e.target === dialog && isOutside(dialog, e);
      downOutside = false;
      if (closeIt) dismiss();
    });
    dialog.addEventListener("pointercancel", () => (downOutside = false));
  }

  /**
   * Opens a dialog modally when supported, else uses `open` + Escape listener.
   * @param {!HTMLDialogElement} dialog Dialog element.
   * @param {function()} dismiss Closes the dialog.
   * @return {?function()} Listener cleanup callback, or null.
   */
  function showDialog(dialog, dismiss) {
    if (typeof dialog.showModal === "function") {
      dialog.showModal();
      return null;
    }
    dialog.setAttribute("open", "");
    /**
     * Dismisses the fallback dialog on Escape.
     * @param {!KeyboardEvent} e Key event.
     */
    function onEscape(e) {
      if (e.key === "Escape") dismiss();
    }
    document.addEventListener("keydown", onEscape);
    return () => document.removeEventListener("keydown", onEscape);
  }

  /**
   * Draws a dialog button with shared `type="button"` default.
   * @param {string} cls CSS classes.
   * @param {string} text Button text.
   * @param {function()} onclick Click handler.
   * @param {!Object=} extra Optional extra attributes.
   * @return {!Element} Button element.
   */
  function btn(cls, text, onclick, extra) {
    return h("button", Object.assign({ type: "button", class: cls, onclick }, extra || {}), text);
  }

  /**
   * Draws the sticky dialog header with title, optional subtitle, and close button.
   * @param {!Object} o Dialog options.
   * @param {?string} titleId Title element id.
   * @param {function()} dismiss Closes the dialog.
   * @return {?Element} Header node, or null.
   */
  function dialogHead(o, titleId, dismiss) {
    if (!o.title) return null;
    var box = h(
      "div",
      { class: "dialog-head-text" },
      h("h2", { id: titleId, class: "dialog-title" }, o.title),
      o.subtitle ? h("p", { class: "dialog-sub" }, o.subtitle) : null,
    );
    var x =
      o.showClose === false
        ? null
        : btn("icon-btn sm dialog-close", "×", dismiss, { "aria-label": "Close" });
    return h("div", { class: "dialog-head" }, box, x);
  }

  /**
   * Moves initial focus inside the dialog to the requested or default target.
   * @param {!HTMLDialogElement} dialog Dialog element.
   * @param {!Element} bodyEl Scrollable body container.
   * @param {!Object} o Dialog options.
   */
  function focusDialog(dialog, bodyEl, o) {
    var req = o.initialFocus;
    var target = req
      ? typeof req === "string"
        ? dialog.querySelector(req)
        : req
      : dialog.querySelector("[autofocus]") ||
        bodyEl.querySelector(EDITABLE) ||
        dialog.querySelector(".dialog-actions button:not(:disabled)");
    if (target && document.activeElement !== target) target.focus?.();
  }

  /**
   * Builds the `<dialog>` element (header, body, footer) and backdrop fallback.
   * @param {!Object} o Dialog options.
   * @param {!Element} bodyEl Body node.
   * @param {!Element} errorEl Error node.
   * @param {function()} dismiss Closes the dialog with empty return value.
   * @return {!HTMLDialogElement} Dialog element.
   */
  function buildDialog(o, bodyEl, errorEl, dismiss) {
    var titleId = o.title ? "dialog-title-" + ++dialogSeq : o.labelledBy || null;
    var backdrop = o.backdropDismiss !== false;
    var cls = "dialog dialog--" + (o.size || "sm") + (o.className ? " " + o.className : "");
    var lead = (o.leadActions || []).filter(Boolean);
    var trail = (o.actions || []).filter(Boolean);
    var actCls = "dialog-actions" + (o.actionsClass ? " " + o.actionsClass : "");
    var leadBox = lead.length ? h("div", { class: "dialog-actions-lead" }, lead) : null;
    var foot =
      lead.length || trail.length || o.showFoot
        ? h("div", { class: "dialog-foot" }, errorEl, h("div", { class: actCls }, leadBox, trail))
        : null;
    var dialog = h(
      "dialog",
      { class: cls, closedby: backdrop ? "any" : "closerequest", "aria-labelledby": titleId },
      dialogHead(o, titleId, dismiss),
      bodyEl,
      foot,
    );
    if (backdrop) addBackdropFallback(dialog, dismiss);
    return dialog;
  }

  /**
   * Creates the public handle returned by `App.ui.dialog`.
   * @param {!HTMLDialogElement} el Mounted dialog element.
   * @param {!Element} body Scrollable body node.
   * @param {!Element} errorEl Inline alert node.
   * @param {function(string=)} close Closes the dialog.
   * @return {!Object} Dialog handle.
   */
  function makeHandle(el, body, errorEl, close) {
    return Object.assign(
      { el, body, errorEl, close },
      {
        setError: (msg) => {
          errorEl.textContent = msg ? String(msg) : "";
          errorEl.hidden = !errorEl.textContent;
        },
        isOpen: () => !!el.parentNode && (el.open || el.hasAttribute("open")),
      },
    );
  }

  /**
   * Opens a native modal `<dialog>` using the shared 3-part shell.
   * @param {!Object} opts Dialog options.
   * @return {!Object} Dialog handle (`el`, `body`, `errorEl`, `setError`, `close`, `isOpen`).
   */
  function openShell(opts) {
    var o = opts || {};
    var opener = o.restoreFocus?.nodeType ? o.restoreFocus : document.activeElement;
    var errorEl = h("p", { class: "error dialog-error", role: "alert", hidden: true });
    var bodyEl = h(
      "div",
      { class: "dialog-body" + (o.bodyClass ? " " + o.bodyClass : "") },
      o.body || null,
    );
    var [closed, unlisten, dialog] = [false, null, null];

    /**
     * Cleans up once, restores opener focus when topmost, and calls `onClose`.
     * @param {string} value Return value from closing.
     */
    function finish(value) {
      if (closed) return;
      closed = true;
      unlisten?.();
      dialog.remove();
      var restore = o.restoreFocus !== false && !document.querySelector("dialog[open]");
      if (restore && opener?.isConnected) opener.focus?.();
      o.onClose?.(value);
    }

    /**
     * Closes the native dialog with an optional return value.
     * @param {string=} value Optional return value.
     */
    function close(value) {
      var val = value === undefined ? "" : String(value);
      if ((dialog.open || dialog.hasAttribute("open")) && typeof dialog.close === "function") {
        dialog.close(val);
      } else finish(val);
    }

    var dismiss = close.bind(null, "");
    dialog = buildDialog(o, bodyEl, errorEl, dismiss);
    dialog.addEventListener("close", () => {
      var val = dialog.returnValue || "";
      dialog.returnValue = "";
      finish(val);
    });
    document.body.appendChild(dialog);
    unlisten = showDialog(dialog, dismiss);
    focusDialog(dialog, bodyEl, o);
    return makeHandle(dialog, bodyEl, errorEl, close);
  }

  /** Closes every open `<dialog class="dialog">` on the page. */
  function closeAllDialogs() {
    document.querySelectorAll("dialog.dialog[open]").forEach((d) => {
      if (typeof d.close === "function") return d.close("no");
      d.removeAttribute("open");
      d.dispatchEvent(new window.Event("close"));
    });
  }

  /**
   * Asks for a confirmation on the shared native `<dialog>` shell.
   * @param {!Object} o Dialog options (`title`, `body`, `content`, `ready`,
   *     `danger`, `confirmText`, `cancelText`).
   * @return {!Promise<boolean>} True when confirmed.
   */
  function confirmDialog(o) {
    return new Promise((resolve) => {
      var dlg;
      var no = btn("btn btn-quiet", o.cancelText || "Cancel", () => dlg.close("no"), {
        autofocus: true,
      });
      var yes = btn(
        "btn " + (o.danger ? "btn-danger" : "btn-primary"),
        o.confirmText || "OK",
        () => (!o.ready || o.ready()) && dlg.close("yes"),
        { name: "confirm-yes" },
      );
      dlg = openShell({
        title: o.title,
        size: "sm",
        showClose: false,
        body: [o.body ? h("p", null, o.body) : null, o.content || null],
        actions: [no, yes],
        initialFocus: no,
        onClose: (val) => resolve(val === "yes"),
      });
    });
  }

  Object.assign(App.ui, { toast, dialog: openShell, closeAllDialogs, confirm: confirmDialog });
})(window.App);
