/**
 * The screen a browser meets when the shared lock refuses its PIN: a
 * welcome that opens like the dashboard, then the message set from the
 * sheet, a picture and the time left. It shows no form and no answer,
 * since the lock means the PIN was never given.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var ui = App.ui;
  var h = ui.h;

  /** The picture, loaded only when the lock screen opens. */
  var IMAGE_SRC = "assets/img/locked-image.webp";

  /** The intrinsic width of the lock picture, in pixels. */
  var IMAGE_WIDTH_PX = 960;

  /** The intrinsic height of the lock picture, in pixels. */
  var IMAGE_HEIGHT_PX = 640;

  /** How the message stands out in the browser console. */
  var CONSOLE_STYLE = "font-weight: bold; font-size: 1.25em;";

  /** Whether the picture has been preloaded for this session. */
  var imagePreloaded = false;

  A.lockEnd = ui.lockEnd;
  A.countdown = ui.countdown;
  A.withClock = ui.withClock;

  /** Starts loading the picture once, when the lock screen opens. */
  function preloadImage() {
    if (imagePreloaded || typeof window.Image !== "function") return;
    imagePreloaded = true;
    new window.Image().src = IMAGE_SRC;
  }

  /**
   * Draws the picture, the message and the time left.
   *
   * @param {!Error} error The `locked` error.
   * @param {function()} close Closes the screen.
   * @return {{lines: !Array<!Element>, time: !Element,
   *     sorry: !Array<!Element>}} The lines to show, the time to count
   *     down and the two buttons.
   */
  function messageLines(error, close) {
    var title = h("h2", { class: "sr-only", id: "locked-title" }, "Dashboard locked");
    var img = h("img", {
      class: "locked-image t-stagger-line",
      alt: "",
      src: IMAGE_SRC,
      width: IMAGE_WIDTH_PX,
      height: IMAGE_HEIGHT_PX,
      decoding: "async",
      onerror: function (e) {
        e.currentTarget.hidden = true;
      },
    });
    var time = h("p", {
      class: "locked-time t-stagger-line t-stagger-line--2",
    });
    var said = error.message.split(/\n\s*\n/).map(function (part) {
      var cls = "locked-message t-stagger-line t-stagger-line--2";
      return h("p", { class: cls }, part.trim());
    });
    var sorry = ["Sorry", "Sorry"].map(function (label, i) {
      var cls = i ? "btn btn-quiet" : "btn btn-primary";
      return h("button", { type: "button", class: cls, onclick: close }, label);
    });
    var actions = h("div", { class: "dialog-actions t-stagger-line locked-late" }, sorry);
    return { lines: [title, img].concat(said, [time, actions]), time, sorry };
  }

  /**
   * Puts new lines in the modal and reveals them one after another.
   *
   * @param {!Element} body The modal's body.
   * @param {!Array<!Element>} lines The lines.
   */
  function show(body, lines) {
    body.classList.remove("is-shown");
    body.replaceChildren.apply(body, lines);
    void body.offsetWidth;
    body.classList.add("is-shown");
  }

  /**
   * Replaces the welcome with the picture, the message and the time left.
   *
   * @param {!Error} error The `locked` error.
   * @param {!Element} body The modal's body.
   * @param {function()} close Closes the screen.
   */
  function reveal(error, body, close) {
    var parts = messageLines(error, close);
    show(body, parts.lines);
    A.countdown(parts.time, A.lockEnd(error), function (t) {
      return "Time left " + t;
    });
    parts.sorry[0].focus();
  }

  /**
   * Opens the lock screen over the PIN screen and logs its message to the
   * console. Either button, or Escape, closes it and returns to the PIN.
   *
   * @param {!Error} error The `locked` error, its message set from the
   *     sheet and its details carrying the seconds left.
   * @param {!HTMLInputElement} back The PIN field to return to.
   */
  A.lockedView = function (error, back) {
    var closing = false;
    var dlg = App.ui.dialog({
      size: "md",
      className: "locked t-modal",
      labelledBy: "locked-title",
      bodyClass: "t-stagger",
      backdropDismiss: false,
      showClose: false,
      restoreFocus: false,
      onClose: function () {
        back.focus();
        back.select();
      },
    });
    var closeMs = parseFloat(getComputedStyle(dlg.el).getPropertyValue("--modal-close-dur")) || 0;

    /** Closes the screen once its closing motion has played. */
    function close() {
      if (closing) return;
      closing = true;
      dlg.el.classList.remove("is-open");
      dlg.el.classList.add("is-closing");
      if (closeMs) {
        setTimeout(function () {
          dlg.close();
        }, closeMs);
      } else dlg.close();
    }

    var go = h(
      "button",
      {
        type: "button",
        class: "btn btn-primary",
        onclick: reveal.bind(null, error, dlg.body, close),
      },
      "Continue to the dashboard",
    );
    console.log("%c" + error.message, CONSOLE_STYLE);
    preloadImage();
    show(dlg.body, [
      h("h2", { class: "dialog-title t-stagger-line", id: "locked-title" }, "Welcome, funny kid"),
      h("div", { class: "dialog-actions t-stagger-line locked-late" }, go),
    ]);
    void dlg.el.offsetWidth;
    dlg.el.classList.add("is-open");
    go.focus();
  };
})(window.App);
