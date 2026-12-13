/**
 * The dialog that makes a private link or edits one: its name, the forms
 * it shows, the columns it hides, whether it may review and sees the
 * warnings about small teams, and what it may do with the progress of
 * teams. A new link also chooses its key and its end.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var ui = App.ui;
  var h = ui.h;
  var toast = ui.toast;

  /**
   * Reads the settings of a link into the state of the dialog.
   *
   * @param {?Object} client The link, or null for a new one.
   * @return {!Object} The state.
   */
  function stateOf(client) {
    if (!client) {
      return {
        name: "",
        all: false,
        forms: [],
        hidden: [],
        canReview: false,
        canConfigureMarks: false,
        canAcceptSmallTeams: false,
        showSizeAlerts: true,
        progress: ProgressAccess.SEE,
        withKey: true,
        end: { none: true },
      };
    }
    return {
      name: client.name,
      all: client.forms.indexOf("*") !== -1,
      forms: client.forms.filter(function (s) {
        return s !== "*";
      }),
      hidden: client.hiddenColumns.slice(),
      canReview: !!client.canReview,
      canConfigureMarks: !!client.canConfigureMarks,
      canAcceptSmallTeams: !!client.canAcceptSmallTeams,
      showSizeAlerts: client.showSizeAlerts,
      progress: client.progress || ProgressAccess.SEE,
      withKey: true,
      end: { none: true },
    };
  }

  /**
   * Adds a value to a list, or takes it out.
   *
   * @param {!Array<string>} list The list.
   * @param {string} value The value.
   * @param {boolean} on True to add it.
   * @return {!Array<string>} The new list.
   */
  function toggled(list, value, on) {
    var out = list.filter(function (x) {
      return x !== value;
    });
    if (on) out.push(value);
    return out;
  }

  /**
   * Draws one form checkbox row inside the private link dialog.
   *
   * @param {!Object} st The state.
   * @param {!Object} f Form metadata record.
   * @return {!Element} Checkbox label element.
   */
  function formCheck(st, f) {
    var caption = FormMetadata.caption(f);
    return A.check(
      f.title + (caption ? " (" + caption + ")" : ""),
      st.forms.indexOf(f.id) !== -1,
      function (v) {
        st.forms = toggled(st.forms, f.id, v);
      },
    );
  }

  /**
   * Draws the forms a link can show, grouped by category when two or more
   * categories exist.
   *
   * @param {!Object} st The state.
   * @param {!Array<!Object>} forms Every form.
   * @return {!Element} The field.
   */
  function formsField(st, forms) {
    var buckets = ui.categoryBuckets(forms);
    var list =
      buckets.length >= 2
        ? buckets.map((b) =>
            h(
              "div",
              { class: "client-form-group", dataset: { category: b.key || "general" } },
              h("div", { class: "client-form-group-title" }, b.label),
              b.cards.map((f) => formCheck(st, f)),
            ),
          )
        : forms.map((f) => formCheck(st, f));
    return h(
      "div",
      { class: "field-row" },
      h("span", { class: "label" }, "Forms they can see"),
      A.check("All forms, including ones I create later", st.all, function (v) {
        st.all = v;
      }),
      h("div", null, list),
    );
  }

  /**
   * Draws what only a new link chooses: whether it asks for a key, and its
   * end. Later the key is added, changed or removed from the list, and the
   * end is moved there, where it is shown.
   *
   * @param {!Object} st The state.
   * @return {!Array<!Element>} The fields.
   */
  function newLinkFields(st) {
    return [
      A.toggle(
        "Also ask for a six-digit access key (recommended)",
        st.withKey,
        function (v) {
          st.withKey = v;
        },
        { name: "withKey" },
      ),
      h(
        "div",
        { class: "field-row" },
        h("span", { class: "label" }, "The link works"),
        A.linkEndPicker(st.end, function (v) {
          st.end = v;
        }),
      ),
    ];
  }

  /**
   * Draws the body of the dialog.
   *
   * @param {!Object} st The state.
   * @param {?Object} client The link, or null for a new one.
   * @param {!Array<!Object>} forms Every form.
   * @return {!Element} The body.
   */
  function dialogBody(st, client, forms) {
    return h(
      "div",
      null,
      A.field(
        "Name",
        A.text(
          st.name,
          function (v) {
            st.name = v;
          },
          { name: "clientName", placeholder: "Course instructor - Section 1" },
        ),
        "Only you see this.",
      ),
      formsField(st, forms),
      A.clientSwitchboard(st),
      A.progressField(st),
      A.clientColumnsField(st),
      client ? null : newLinkFields(st),
    );
  }

  /**
   * Says why the dialog cannot be saved.
   *
   * @param {!Object} st The state.
   * @param {?Object} client The link, or null for a new one.
   * @return {string} The reason, or ''.
   */
  function problemOf(st, client) {
    if (!st.name.trim()) return "Give this person or group a name.";
    if (!st.all && !st.forms.length) return "Choose at least one form.";
    if (!client && !st.end) return "Pick the date the link ends.";
    return "";
  }

  /**
   * Saves the link: the changes of one that exists, or a new one, whose
   * link and key are shown once.
   *
   * @param {!Object} st The state.
   * @param {?Object} client The link, or null for a new one.
   * @param {{dlg: ?Object}} ref Holder for the open dialog handle.
   * @return {!Promise<boolean|undefined>} False to keep the dialog open.
   */
  async function save(st, client, ref) {
    var problem = problemOf(st, client);
    if (problem) {
      if (ref.dlg) ref.dlg.setError(problem);
      return false;
    }
    var settings = {
      name: st.name,
      forms: st.all ? ["*"] : st.forms,
      hiddenColumns: st.hidden,
      canReview: st.canReview,
      canConfigureMarks: st.canConfigureMarks,
      canAcceptSmallTeams: st.canAcceptSmallTeams,
      showSizeAlerts: st.showSizeAlerts,
      progress: st.progress,
    };
    var r;
    if (client) {
      r = await A.call("admin.clients.update", { id: client.id, patch: settings });
      toast("Saved", "ok");
    } else {
      r = await A.call(
        "admin.clients.create",
        Object.assign(settings, {
          withKey: st.withKey,
          expires: A.linkEnd(st.end),
        }),
      );
      A.applyClient(r.client);
      if (ref.dlg) ref.dlg.close();
      A.revealAccess("Link for " + r.client.name, r.token, r.accessKey);
      return false;
    }
    A.applyClient(r.client);
  }

  /**
   * Opens the dialog of a private link.
   *
   * @param {?Object} client The link to edit, or null to make one.
   * @param {!Array<!Object>} forms Every form.
   */
  A.clientDialog = function (client, forms) {
    var st = stateOf(client);
    var body = dialogBody(st, client, forms);
    var ref = { dlg: null };
    ref.dlg = A.modal(
      client ? "Edit " + client.name : "New private link",
      body,
      [
        { text: "Cancel", kind: "quiet" },
        {
          text: client ? "Save" : "Create link",
          kind: "primary",
          onclick: save.bind(null, st, client, ref),
        },
      ],
      { size: "md" },
    );
    /** Clears any inline validation error as the admin edits fields. */
    function clearError() {
      ref.dlg.setError("");
    }
    ["input", "change", "click"].forEach((ev) => body.addEventListener(ev, clearError));
  };
})(window.App);
