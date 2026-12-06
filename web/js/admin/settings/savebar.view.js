/**
 * The save bar of the settings page. It exists only while there is
 * something to save. Only what changed is sent, with the time of the copy
 * the page shows, so a save never undoes someone else's.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var h = App.ui.h;
  var toast = App.ui.toast;

  var UNSAVED = "You have changes that are not saved.";

  /** Debounce delay for settings dirty checks while typing, in milliseconds. */
  var DIRTY_DEBOUNCE_MS = 150;

  /**
   * Shows what the save bar says. The reason a save was refused stays
   * there until the next change.
   *
   * @param {!Element} note The note of the bar.
   * @param {string} text What it says.
   * @param {boolean=} refused True when a save was refused.
   */
  function say(note, text, refused) {
    note.textContent = text;
    note.classList.toggle("is-error", !!refused);
    note.setAttribute("role", refused ? "alert" : "status");
  }

  /**
   * Picks the parts of the patch that differ from the saved copy.
   *
   * @param {!Object} now The patch.
   * @param {!Object} was The saved copy.
   * @return {!Object} The changed parts.
   */
  function changed(now, was) {
    var patch = {};
    Object.keys(now).forEach(function (k) {
      if (JSON.stringify(now[k]) !== JSON.stringify(was[k])) patch[k] = now[k];
    });
    return patch;
  }

  /**
   * Saves the settings, or shows what stops the save in its panel. Applies
   * `out.form` in place when the slug did not change.
   *
   * @param {!Object} s The settings page.
   * @param {!Element} note The note of the bar.
   * @return {!Promise} Settles when it is saved or refused.
   */
  async function save(s, note) {
    var stop = A.settingsProblem(s);
    if (stop) {
      s.show(stop.panel.tab);
      stop.panel.setOpen(true);
      say(note, stop.text, true);
      return;
    }
    var patch = changed(A.settingsPatch(s), JSON.parse(s.saved));
    var out;
    try {
      out = await A.call("admin.forms.update", {
        id: s.f.id,
        base: s.f.updatedAt,
        patch: patch,
      });
    } catch (e) {
      if (e?.code === "stale") s.stale = true;
      say(note, A.message(e), true);
      return;
    }
    A.unsaved = false;
    toast("Settings saved", "ok");
    if (out.form.slug !== s.slug) {
      window.location.hash = "#/f/" + encodeURIComponent(out.form.slug) + "/settings";
    } else if (s.applySaved) {
      s.applySaved(out.form);
    } else {
      A.render();
    }
  }

  /**
   * Builds the DOM of the save bar and wires Discard and Save actions.
   *
   * @param {!Object} s The settings page.
   * @param {!Element} note The status note element.
   * @param {function()} cancelTimer Cancels any pending debounce timer.
   * @return {!Element} The bar element.
   */
  function buildBar(s, note, cancelTimer) {
    var saveBtn = h(
      "button",
      { type: "button", class: "btn btn-primary", name: "save" },
      "Save settings",
    );
    saveBtn.addEventListener("click", function () {
      cancelTimer();
      A.busy(saveBtn, function () {
        return save(s, note);
      });
    });
    return h(
      "div",
      { class: "savebar", hidden: true },
      note,
      h(
        "button",
        {
          type: "button",
          class: "btn btn-quiet",
          name: "discard",
          onclick: function () {
            cancelTimer();
            A.unsaved = false;
            if (s.discard && !s.stale) s.discard();
            else A.render();
          },
        },
        "Discard",
      ),
      saveBtn,
    );
  }

  /**
   * Draws the save bar with immediate `refresh` and debounced `schedule`.
   *
   * @param {!Object} s The settings page.
   * @return {{node: !Element, refresh: function(?Event=),
   *     schedule: function(?Event=)}} The bar and refresh callbacks.
   */
  A.saveBar = function (s) {
    var note = h("span", { class: "savebar-note", role: "status" }, UNSAVED);
    var timer = null;

    /** Clears any pending debounced dirty check. */
    function cancelTimer() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    }

    s.saved = JSON.stringify(A.settingsPatch(s));
    var bar = buildBar(s, note, cancelTimer);

    /**
     * Takes in a change of the page immediately.
     *
     * @param {?Event=} e The event; one inside the bar keeps its note.
     */
    function refresh(e) {
      cancelTimer();
      if (!(e && bar.contains(e.target))) say(note, UNSAVED);
      s.sections.forEach(function (n) {
        if (n.refresh) n.refresh();
        n.paintSummary();
      });
      A.unsaved = JSON.stringify(A.settingsPatch(s)) !== s.saved;
      bar.hidden = !A.unsaved;
    }

    /**
     * Debounces dirty checks during rapid typing (`input` events).
     *
     * @param {?Event=} e The input event.
     */
    function schedule(e) {
      cancelTimer();
      timer = setTimeout(function () {
        timer = null;
        if (bar.isConnected) refresh(e);
      }, DIRTY_DEBOUNCE_MS);
    }

    return { node: bar, refresh: refresh, schedule: schedule };
  };
})(window.App);
