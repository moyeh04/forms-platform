/**
 * The dashboard's dialogs built on the unified native `<dialog>` shell:
 * `A.modal` for general dialogs, `A.copyToast` for clipboard feedback, and
 * `A.reveal` for one-time keys and links.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var ui = App.ui;
  var h = ui.h;

  /**
   * Copies text to the clipboard and shows a toast with the right status tone.
   *
   * @param {string} value Text to copy.
   * @param {string=} okMessage Toast text on success; `'Copied'` by default.
   * @return {!Promise<boolean>} True when the clipboard accepted the text.
   */
  A.copyToast = async function (value, okMessage) {
    var copied = await ui.copyText(value);
    ui.toast(copied ? okMessage || "Copied" : "Could not copy", copied ? "ok" : "err");
    return copied;
  };

  /**
   * Draws a copyable one-time value box: large code display for keys, or
   * wrapped code box for links.
   *
   * @param {string} value The link or key.
   * @param {boolean=} big True for a key display.
   * @param {string=} name Optional `name` attribute for tests.
   * @return {!Element} The display node.
   */
  A.revealBox = function (value, big, name) {
    if (big) return h("div", { class: "key-reveal", name: name || null }, value);
    return h("div", { class: "link-box", name: name || null }, h("code", null, value));
  };

  /**
   * Makes one footer button of `A.modal`. A button with no action closes the
   * dialog; one with an action closes once it settles unless it returns false.
   *
   * @param {!Object} b Button descriptor (`text`, `kind`, `name`, `onclick`).
   * @param {function(): !Object} getDlg Returns the mounted dialog handle.
   * @return {!Element} The button element.
   */
  function modalButton(b, getDlg) {
    return h(
      "button",
      {
        type: "button",
        class: "btn btn-" + (b.kind || "quiet"),
        name: b.name || null,
        autofocus: !!b.autofocus,
        onclick: function (e) {
          var dlg = getDlg();
          if (!b.onclick) return dlg.close();
          dlg.setError("");
          A.busy(e.currentTarget, async function () {
            try {
              if ((await b.onclick(dlg.close, dlg)) !== false) dlg.close();
            } catch (err) {
              if (dlg.isOpen()) dlg.setError(A.message(err));
              else A.fail(err);
            }
          });
        },
      },
      b.text,
    );
  }

  /**
   * Opens a native modal dialog over the page. Buttons with `lead: true` sit
   * at inline-start; remaining buttons sit at inline-end in canonical order.
   *
   * @param {string} title Its title.
   * @param {*} body What it shows.
   * @param {!Array<!Object>=} buttons Its buttons; one Close when absent.
   * @param {!Object=} opts Optional shell overrides (`size`, `subtitle`, `className`).
   * @return {!Object} Dialog handle (`close`, `el`, `body`, `errorEl`, `setError`, `isOpen`).
   */
  A.modal = function (title, body, buttons, opts) {
    var dlg = null;
    /**
     * Returns the open dialog handle once mounted.
     *
     * @return {!Object} Dialog handle.
     */
    function getDlg() {
      return dlg;
    }
    var list = buttons || [{ text: "Close", kind: "quiet" }];
    var lead = list
      .filter(function (b) {
        return !!b.lead;
      })
      .map(function (b) {
        return modalButton(b, getDlg);
      });
    var trail = list
      .filter(function (b) {
        return !b.lead;
      })
      .map(function (b) {
        return modalButton(b, getDlg);
      });
    dlg = ui.dialog(
      Object.assign({ size: "md" }, opts || {}, {
        title: title,
        body: body,
        leadActions: lead,
        actions: trail,
      }),
    );
    return dlg;
  };

  /**
   * Shows a link or a key that is shown only once, with canonical button
   * ordering (`Done` then `Copy`).
   *
   * @param {string} title The title.
   * @param {string} note What it is.
   * @param {string} value The link or the key.
   * @param {boolean=} big True to show it large, as a key.
   * @return {!Object} Dialog handle.
   */
  A.reveal = function (title, note, value, big) {
    var body = h("div", null, h("p", null, note), A.revealBox(value, big));

    /**
     * Copies the value and keeps the dialog open.
     *
     * @return {!Promise<boolean>} False, so the dialog stays.
     */
    async function copy() {
      await A.copyToast(value);
      return false;
    }

    return A.modal(
      title,
      body,
      [
        { text: "Done", kind: "quiet" },
        { text: "Copy", kind: "primary", onclick: copy },
      ],
      { size: "sm" },
    );
  };
})(window.App);
