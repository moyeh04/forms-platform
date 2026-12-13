/**
 * Adaptive Mark Entry dialog controller (`marks` lazy chunk): `.dialog--lg`
 * shell wiring, keyboard navigation, keyed save, and `marks_changed` conflict
 * recovery with per-field server diff hints.
 */
(function (App) {
  "use strict";

  var ui = App.ui;
  var h = ui.h;

  /**
   * Reads the latest server score for one field handle out of a marks view.
   * @param {!Object} view Server marks view.
   * @param {!Object} f Field handle (`cid`, `mKey`).
   * @return {?number} Score value, or null.
   */
  function serverScore(view, f) {
    if (!f.mKey) {
      return view.team && Object.prototype.hasOwnProperty.call(view.team, f.cid)
        ? (view.team[f.cid] ?? null)
        : null;
    }
    var mem = (view.members || []).find((m, i) => App.marksFields.memberKey(m, i) === f.mKey);
    return mem?.values && Object.prototype.hasOwnProperty.call(mem.values, f.cid)
      ? (mem.values[f.cid] ?? null)
      : null;
  }

  /**
   * Clears conflict banner and per-field server diff hints.
   * @param {!Object} state Dialog state.
   */
  function clearConflict(state) {
    state.latest = null;
    state.conflictEl.hidden = true;
    state.allFields.forEach((f) => ((f.diffEl.hidden = true), (f.diffEl.textContent = "")));
    if (state.saveBtn) state.saveBtn.disabled = false;
  }

  /**
   * Reveals the conflict banner and highlights fields whose server value differs.
   * @param {!Object} state Dialog state.
   * @param {!Object} latest Latest marks view from the server.
   */
  function showConflict(state, latest) {
    state.latest = latest;
    state.dlg.setError("");
    state.conflictEl.hidden = false;
    state.allFields.forEach((f) => {
      var cur = App.marksFields.parseMark(f.input.value, f.max);
      var srv = serverScore(latest, f);
      var same = (cur.empty && srv === null) || (!cur.empty && cur.ok && cur.val === srv);
      f.diffEl.hidden = same;
      f.diffEl.textContent = same
        ? ""
        : "Saved by another session: " + (srv === null ? "empty" : srv);
    });
    if (state.saveBtn) state.saveBtn.disabled = true;
    state.dlg.body.scrollTop = 0;
    state.conflictEl.focus();
  }

  /**
   * Loads `latest` marks values into all dialog inputs and clears conflict state.
   * @param {!Object} state Dialog state.
   * @param {!Object} o Original `open` options.
   */
  function loadLatest(state, o) {
    var F = App.marksFields;
    if (!state.latest) return;
    var latest = state.latest;
    state.view = latest;
    state.baseAt = latest.updatedAt || "";
    state.allFields.forEach((f) => {
      var val = serverScore(latest, f);
      f.input.value = val === null ? "" : String(val);
      F.setFieldError(f, "");
    });
    clearConflict(state);
    F.paintLive(state);
    o.saved(latest);
    state.allFields[0]?.input.focus();
  }

  /**
   * Validates and submits marks, handling `marks_changed` conflicts inline.
   * @param {!Object} o Original `open` options.
   * @param {!Object} state Dialog state.
   * @param {string=} overrideBaseAt Optional latest timestamp for Overwrite.
   */
  function sendMarks(o, state, overrideBaseAt) {
    var base = overrideBaseAt !== undefined ? overrideBaseAt : state.baseAt;
    var change = App.marksFields.collectChange(state, base);
    if (!change) return;
    if (overrideBaseAt !== undefined) {
      state.baseAt = overrideBaseAt;
      clearConflict(state);
    }
    state.dlg.setError("");
    state.saveBtn.disabled = true;
    o.save(change)
      .then((view) => {
        o.saved(view);
        state.dlg.close("saved");
      })
      .catch((e) => {
        if (e?.code === "marks_changed" && e.details?.marks) {
          showConflict(state, e.details.marks);
          return;
        }
        state.dlg.setError(e?.message || "Not saved.");
        state.saveBtn.disabled = false;
      });
  }

  /**
   * Wires spreadsheet Enter advance and Ctrl/Cmd+Enter save inside the dialog.
   * @param {!Object} o Original `open` options.
   * @param {!Object} state Dialog state.
   */
  function wireKeys(o, state) {
    state.dlg.el.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !state.saveBtn.disabled) {
        e.preventDefault();
        sendMarks(o, state);
      } else if (e.key === "Enter" && e.target?.classList?.contains("mark-input")) {
        e.preventDefault();
        var idx = state.allFields.findIndex((f) => f.input === e.target);
        if (idx >= 0 && idx + 1 < state.allFields.length) state.allFields[idx + 1].input.focus();
      }
    });
  }

  /**
   * Builds initial dialog state and conflict callbacks for `open`.
   * @param {!Object} o Options passed to `open`.
   * @return {!Object} Dialog state.
   */
  function makeState(o) {
    var criteria = o.view?.criteria || [];
    var state = {
      view: o.view,
      canEdit: !!o.canEdit,
      baseAt: o.view?.updatedAt || "",
      teamC: criteria.filter((c) => c.scope === MarkScope.TEAM),
      indC: criteria.filter((c) => c.scope === MarkScope.INDIVIDUAL),
      teamFields: Object.create(null),
      memberFields: Object.create(null),
      memberTotals: Object.create(null),
      allFields: [],
      teamSubEl: null,
      conflictEl: null,
      saveBtn: null,
      latest: null,
      dlg: null,
    };
    state.conflictEl = App.marksBody.buildConflict(
      () => loadLatest(state, o),
      () => sendMarks(o, state, state.latest?.updatedAt || ""),
    );
    return state;
  }

  /**
   * Validates an edited field inline and updates live totals.
   * @param {!Object} state Dialog state.
   * @param {!Object} field Field handle.
   */
  function handleFieldInput(state, field) {
    var F = App.marksFields;
    var res = F.parseMark(field.input.value, field.max);
    F.setFieldError(field, res.ok ? "" : res.msg);
    if (state.dlg) state.dlg.setError("");
    F.paintLive(state);
  }

  /**
   * Opens the adaptive Mark Entry dialog on the unified native `<dialog>` shell.
   * @param {!Object} o `title`, optional `subtitle`, `view`, `canEdit`,
   *     `save(change)`, and `saved(view)`.
   */
  function open(o) {
    var B = App.marksBody;
    var state = makeState(o);
    var onInput = handleFieldInput.bind(null, state);
    var closeBtn = h(
      "button",
      { type: "button", class: "btn btn-quiet", name: "marks-close" },
      state.canEdit ? "Cancel" : "Close",
    );
    state.saveBtn = state.canEdit
      ? h("button", { type: "button", class: "btn btn-primary", name: "marks-save" }, "Save marks")
      : null;
    var body = [
      state.conflictEl,
      B.buildTeamSection(state, onInput),
      B.buildMembersSection(state, onInput),
    ];
    App.marksFields.paintLive(state);
    var first = state.canEdit
      ? (state.allFields.find((f) => !f.input.value.trim()) || state.allFields[0])?.input ||
        closeBtn
      : closeBtn;
    state.dlg = ui.dialog({
      title: o.title,
      subtitle: o.subtitle || "",
      size: "lg",
      className: "marks-dialog",
      body: body.filter(Boolean),
      actions: [closeBtn, state.saveBtn].filter(Boolean),
      initialFocus: first,
    });
    closeBtn.addEventListener("click", () => state.dlg.close());
    if (state.saveBtn) state.saveBtn.addEventListener("click", () => sendMarks(o, state));
    if (state.canEdit) wireKeys(o, state);
  }

  App.marksDialog = { open };
})(window.App);
