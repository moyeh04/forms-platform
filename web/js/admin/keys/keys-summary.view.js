/**
 * The keys line of a form's Setup: how many keys are given and how many
 * have ended, with the Extend keys button. Deferred until the Edit key panel
 * expands, and reuses returned key state instead of refetching.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var h = App.ui.h;

  /**
   * Writes how many keys are given and how many have ended.
   *
   * @param {!Array<!Object>} keys The keys.
   * @return {!Element} The line.
   */
  function countLine(keys) {
    var expired = keys.filter(function (k) {
      return k.expired;
    }).length;
    var given = h("strong", null, A.plural(keys.length, "key", "keys") + " given");
    if (!expired) return h("p", null, given, ", all working.");
    return h(
      "p",
      null,
      given,
      ": " + (keys.length - expired) + " working, ",
      h("span", { class: "warn-text" }, expired + " expired"),
      ".",
    );
  }

  /**
   * Makes the Extend keys button wired to cached keys and an update callback.
   *
   * @param {!Object} form The form.
   * @param {function(): ?Array<!Object>} getKeys Returns cached keys.
   * @param {function(?Array<!Object>)} onDone Called with returned keys.
   * @return {!Element} The button.
   */
  function extendButton(form, getKeys, onDone) {
    return h(
      "button",
      {
        type: "button",
        class: "btn btn-quiet",
        name: "extend-keys",
        onclick: function (e) {
          A.busy(e.currentTarget, function () {
            return A.extendKeys(form, { keys: getKeys(), done: onDone });
          });
        },
      },
      App.ui.icon("calendar", A.ICON_SIZE.LINE),
      "Extend keys",
    );
  }

  /**
   * Draws the keys line of a form. Does not fetch `admin.keys.list` until
   * `box.ensureLoaded()` is called when the Edit key section expands.
   *
   * @param {!Object} form The form.
   * @return {!Element} The line, with an `ensureLoaded()` loader hook.
   */
  A.keysSummary = function (form) {
    var box = h("div", { class: "keys-summary", hidden: true });
    var loaded = false;
    var currentKeys = null;

    /**
     * Renders the summary line from `keys` and caches them for reuse.
     *
     * @param {!Array<!Object>} keys The keys.
     */
    function paint(keys) {
      currentKeys = keys;
      App.ui.clear(box);
      box.hidden = !keys.length;
      if (!keys.length) return;
      box.append(
        countLine(keys),
        extendButton(
          form,
          function () {
            return currentKeys;
          },
          function (updated) {
            if (Array.isArray(updated)) paint(updated);
            else void load();
          },
        ),
      );
    }

    /** Reads the keys once from the server and draws the line. */
    async function load() {
      try {
        paint((await A.call("admin.keys.list", { slug: form.slug })).keys);
      } catch {
        loaded = false;
      }
    }

    /** Loads the keys on demand the first time the panel opens. */
    box.ensureLoaded = function () {
      if (loaded) return;
      loaded = true;
      void load();
    };
    return box;
  };
})(window.App);
