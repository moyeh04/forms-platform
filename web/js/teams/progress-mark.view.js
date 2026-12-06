/**
 * The mark of one team on one milestone, drawn the same way on the
 * dashboard and on the instructor page: the box that opens from a cell,
 * with the three states (a pick saves at once) and the two notes (Save note
 * appears only after a change), and the queue that saves the marks of one
 * cell one after the other. Each page passes its own `save`.
 */
(function (App) {
  "use strict";

  var ui = App.ui;
  var h = ui.h;
  App.progress = App.progress || {};
  var P = App.progress;

  /** The note fields of a mark: its key, the change field and the label. */
  var NOTES = [
    ["t", "teamNote", "Note for the team"],
    ["p", "privateNote", "Private note"],
  ];

  /**
   * Saves a change to one cell after prior queued changes. Updates the cell
   * optimistically and reconciles with the server response in place.
   *
   * @param {!Object} b The board: `save`, `queue`, `patch()` / `paint()`.
   * @param {!Object} team The team: `id` and `progress`, changed in place.
   * @param {string} id The milestone.
   * @param {!Object} change `state`, `teamNote` or `privateNote`.
   * @return {!Promise<string>} '' once saved, or the reason it was not.
   */
  P.change = function (b, team, id, change) {
    var key = team.id + " " + id;
    var before = Object.assign({}, team.progress);
    team.progress = Rules.applyMark(team.progress, id, change, {
      at: Rules.markOf(team.progress, id).at,
      by: "",
    });
    (b.patch || b.paint)(team, id);

    /**
     * Sends the change once earlier queued changes finish.
     *
     * @return {!Promise<string>} '' once saved, or the reason it was not.
     */
    function run() {
      return b
        .save(team, id, change, Rules.markOf(before, id).at)
        .then(function (progress) {
          team.progress = progress;
          return "";
        })
        .catch(function (e) {
          team.progress = e?.details?.progress || before;
          return e?.message || "Not saved.";
        })
        .then(function (why) {
          (b.patch || b.paint)(team, id);
          return why;
        });
    }

    b.queue[key] = (b.queue[key] || Promise.resolve()).then(run);
    return b.queue[key];
  };

  /**
   * Draws the three states as one radio group; a pick saves at once.
   *
   * @param {!Object} m The box.
   * @return {!Element} The group.
   */
  function stateGroup(m) {
    var now = Rules.markOf(m.team.progress, m.id).s;
    return h(
      "div",
      { class: "progress-states", role: "radiogroup", "aria-label": "State" },
      P.STATES.map(function (x) {
        return h(
          "button",
          {
            type: "button",
            role: "radio",
            class: "toggle-chip state-" + x[0],
            name: "state-" + x[0],
            "aria-checked": now === x[0] ? "true" : "false",
            disabled: !m.b.canMark,
            onclick: function () {
              P.change(m.b, m.team, m.id, { state: x[0] }).then(m.said);
              m.paint();
            },
          },
          x[1],
        );
      }),
    );
  }

  /**
   * Draws a note field with Save note shown while dirty, registering a sync
   * callback on `m.noteSyncs` that never wipes unsaved textarea edits.
   *
   * @param {!Object} m The box.
   * @param {!Array<string>} n The note: its key, change field and label.
   * @return {!Element} The field.
   */
  function noteField(m, n) {
    var saved = Rules.markOf(m.team.progress, m.id)[n[0]];
    var saving = 0;
    var save = h(
      "button",
      { type: "button", class: "btn btn-quiet sm", name: "save-" + n[1] },
      "Save note",
    );
    var area = h("textarea", {
      class: "textarea",
      rows: "3",
      name: n[1],
      maxlength: String(Rules.PROGRESS_NOTE_MAX),
      dir: "auto",
      oninput: function () {
        save.hidden = area.value.trim() === saved;
      },
    });
    area.value = saved;
    save.hidden = true;
    save.addEventListener("click", function () {
      var sent = area.value;
      var change = {};
      change[n[1]] = sent;
      saving += 1;
      save.disabled = true;
      P.change(m.b, m.team, m.id, change).then(function (why) {
        saving -= 1;
        save.disabled = false;
        if (!why) {
          saved = Rules.markOf(m.team.progress, m.id)[n[0]];
          if (area.value === sent) area.value = saved;
        }
        save.hidden = area.value.trim() === saved;
        m.said(why);
      });
    });
    m.noteSyncs.push(function (mark, confirmed) {
      if (!confirmed || saving > 0) return;
      var next = mark[n[0]];
      var dirty = area.value.trim() !== saved;
      saved = next;
      if (!dirty) area.value = next;
      save.hidden = area.value.trim() === saved;
    });
    return h("label", { class: "field-row" }, h("span", { class: "label" }, n[2]), area, save);
  }

  /**
   * Draws a saved note as text, for a link that cannot mark.
   *
   * @param {!Object} m The box.
   * @param {!Array<string>} n The note.
   * @return {?Element} The note, or null when it is empty.
   */
  function noteText(m, n) {
    var text = Rules.markOf(m.team.progress, m.id)[n[0]];
    if (!text) return null;
    return h(
      "div",
      { class: "field-row" },
      h("span", { class: "label" }, n[2]),
      h("p", { class: "progress-note", dir: "auto" }, text),
    );
  }

  /**
   * Updates state chips, timestamp, and confirmed note baselines in place
   * without destroying the box DOM or wiping unsaved textareas.
   *
   * @param {!Object} m The box.
   * @param {boolean=} confirmed True when reflecting a confirmed server update.
   */
  function syncBox(m, confirmed) {
    var mark = Rules.markOf(m.team.progress, m.id);
    m.states.querySelectorAll('[role="radio"]').forEach(function (btn) {
      btn.setAttribute("aria-checked", btn.name === "state-" + mark.s ? "true" : "false");
    });
    m.stamp.textContent = mark.at ? P.word(mark.s) + " on " + P.day(mark.at) : "";
    m.stamp.hidden = !mark.at;
    m.noteSyncs.forEach(function (fn) {
      fn(mark, !!confirmed);
    });
  }

  /**
   * Builds the static controls inside the mark box once on open.
   * @param {!Object} m The box.
   */
  function buildBox(m) {
    m.states = stateGroup(m);
    m.stamp = h("p", { class: "muted-note", hidden: true });
    m.noteSyncs = [];
    m.body.append(m.states, m.stamp);
    NOTES.forEach(function (n) {
      var node = m.b.canMark ? noteField(m, n) : noteText(m, n);
      if (node) m.body.appendChild(node);
    });
    m.body.appendChild(m.why);
    syncBox(m, true);
  }

  /**
   * Shows the reason a save was refused, or clears it, and syncs the box.
   * @param {!Object} m The box.
   * @param {string} why The reason, or ''.
   */
  function said(m, why) {
    m.why.textContent = why;
    m.why.hidden = !why;
    if (m.body.isConnected) syncBox(m, true);
  }

  /**
   * Draws the box of one team on one milestone, with its Done button.
   *
   * @param {string} title The team and the milestone.
   * @param {!Element} body What the box holds.
   * @param {function()} close Closes the box.
   * @return {!Element} The dialog.
   */
  function markDialog(title, body, close) {
    return h(
      "div",
      { class: "dialog mark-box", role: "dialog", "aria-modal": "true", "aria-label": title },
      h("h2", { class: "dialog-title" }, title),
      body,
      h(
        "div",
        { class: "dialog-actions" },
        h(
          "button",
          { type: "button", class: "btn btn-primary", name: "mark-done", onclick: close },
          "Done",
        ),
      ),
    );
  }

  /**
   * Opens the box of one team on one milestone. Escape, a click outside
   * it or Done closes it.
   *
   * @param {!Object} b The board.
   * @param {!Object} team The team.
   * @param {!Object} milestone The milestone.
   */
  P.open = function (b, team, milestone) {
    var m = {
      b: b,
      team: team,
      id: milestone.id,
      body: h("div"),
      why: h("p", { class: "error", role: "alert", hidden: true }),
    };
    m.paint = syncBox.bind(null, m, false);
    m.said = said.bind(null, m);
    var title = "Team " + team.number + " · " + milestone.label.en;
    var overlay;
    /** Closes the box. */
    function close() {
      document.removeEventListener("keydown", onKey);
      overlay.remove();
    }

    /**
     * Closes the box on Escape.
     *
     * @param {!KeyboardEvent} e The key pressed.
     */
    function onKey(e) {
      if (e.key === "Escape") close();
    }

    overlay = h(
      "div",
      {
        class: "overlay",
        onclick: function (e) {
          if (e.target === overlay) close();
        },
      },
      markDialog(title, m.body, close),
    );
    buildBox(m);
    document.body.appendChild(overlay);
    document.addEventListener("keydown", onKey);
    var first = overlay.querySelector('[aria-checked="true"]');
    if (first?.focus) first.focus();
  };
})(window.App);
