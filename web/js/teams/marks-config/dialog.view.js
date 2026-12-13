/**
 * Viewer Configure Marks dialog (`marks` lazy chunk): wraps the shared
 * `App.marksCriteria` builder in `App.ui.dialog` so authorized client links
 * can add, rename, reorder, remove, and resize mark criteria cleanly.
 */
(function (App) {
  "use strict";

  var ui = App.ui;
  var h = ui.h;

  /**
   * Clones a marks configuration with `enabled: true` forced for client editing.
   * @param {?Object} raw Incoming marks config from `viewer.data`.
   * @return {{enabled: boolean, criteria: !Array<!Object>}} Fresh editable copy.
   */
  function cloneMarks(raw) {
    var list = Array.isArray(raw?.criteria)
      ? raw.criteria.map((c) => Object.assign({}, c))
      : Rules.marksConfig({ type: FormType.RESERVATION }).criteria;
    return { enabled: true, criteria: list };
  }

  /**
   * Validates and saves edited mark criteria via `opts.save`, handling `stale`.
   * @param {!Object} ctx Dialog state (`opts`, `marks`, `builder`, `dlg`, buttons).
   */
  function submitConfig(ctx) {
    var problem = ctx.builder.problem();
    if (problem) {
      ctx.dlg.setError(problem);
      return;
    }
    ctx.dlg.setError("");
    ctx.saveBtn.disabled = true;
    ctx.opts
      .save({ enabled: true, criteria: ctx.marks.criteria }, ctx.opts.base || "")
      .then(function (res) {
        ctx.dlg.close("saved");
        ctx.opts.onSaved(res);
      })
      .catch(function (e) {
        ctx.dlg.setError(e?.message || "Could not save mark criteria.");
        if (e?.code === "stale" && ctx.opts.onReload) {
          ctx.reloadBtn.hidden = false;
          ctx.saveBtn.disabled = true;
        } else {
          ctx.saveBtn.disabled = false;
        }
      });
  }

  /**
   * Opens the Configure Marks dialog for an authorized viewer link.
   * @param {{title: string, subtitle: (string|undefined), marks: ?Object,
   *     usage: ?Object, base: string,
   *     save: function(!Object, string): !Promise<!Object>,
   *     onSaved: function(!Object),
   *     onReload: (function()|undefined)}} opts Dialog options.
   */
  function open(opts) {
    var marks = cloneMarks(opts.marks);
    var ctx = { opts: opts, marks: marks, dlg: null };
    ctx.builder = App.marksCriteria.create({
      marks: marks,
      saved: cloneMarks(opts.marks),
      usage: opts.usage,
      onUpdate: function () {
        if (ctx.dlg) ctx.dlg.setError("");
      },
    });
    var cancelBtn = h(
      "button",
      { type: "button", class: "btn btn-quiet", name: "marks-config-cancel" },
      "Cancel",
    );
    ctx.reloadBtn = h(
      "button",
      { type: "button", class: "btn btn-quiet", name: "marks-config-reload", hidden: true },
      "Reload latest",
    );
    ctx.saveBtn = h(
      "button",
      { type: "button", class: "btn btn-primary", name: "marks-config-save" },
      "Save criteria",
    );
    ctx.dlg = ui.dialog({
      title: opts.title || "Configure marks",
      subtitle: opts.subtitle || "",
      size: "lg",
      className: "marks-config-dialog",
      body: [
        h(
          "p",
          { class: "help" },
          "Edit team and individual criteria and maximum marks. Saved marks stay in the sheet.",
        ),
        ctx.builder.body,
        ctx.builder.impact,
      ],
      leadActions: [ctx.reloadBtn],
      actions: [cancelBtn, ctx.saveBtn],
    });
    cancelBtn.addEventListener("click", () => ctx.dlg.close());
    ctx.reloadBtn.addEventListener("click", () => {
      ctx.dlg.close("reload");
      opts.onReload?.();
    });
    ctx.saveBtn.addEventListener("click", submitConfig.bind(null, ctx));
  }

  App.marksConfigDialog = { open };
})(window.App);
