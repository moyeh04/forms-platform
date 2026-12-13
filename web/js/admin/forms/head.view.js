/**
 * The header and tab bar shown on every tab of a form: title, metadata tags,
 * live status dropdown, form link, Copy link button, and More menu.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var h = App.ui.h;
  var icon = App.ui.icon;
  var toast = App.ui.toast;
  var SIZE = A.ICON_SIZE;

  /** Display labels for each form tab. */
  var TAB_LABEL = {
    responses: "Responses",
    questions: "Questions",
    timetable: "Timetable",
    settings: "Setup",
  };

  /**
   * Draws the tab bar of a form with hover prefetch on inactive tabs.
   * @param {!Object} form Active form; only reservations show Timetable.
   * @param {string} active Active tab id.
   * @param {?function(string): boolean} pick Optional in-place tab switcher.
   * @param {?Array<string>} alerts Tabs requiring attention.
   * @return {!Element} Navigation bar.
   */
  A.formTabs = function (form, active, pick, alerts) {
    var linked = form.type === FormType.RESERVATION && !!form.keyBooking?.enabled;
    var ids = A.FORM_TABS.filter(
      (id) =>
        (id !== "timetable" || form.type === FormType.RESERVATION) &&
        !(linked && id === "questions"),
    );
    return h(
      "nav",
      { class: "form-tabs", "aria-label": "Parts of this form" },
      ids.map((id) => {
        var href = "#/f/" + encodeURIComponent(form.slug) + (id === "responses" ? "" : "/" + id);
        var link = h(
          "a",
          {
            href,
            name: "tab-" + id,
            "aria-current": id === active ? "page" : null,
            onclick: (e) => {
              if (pick?.(id)) e.preventDefault();
            },
          },
          TAB_LABEL[id],
          alerts && alerts.indexOf(id) !== -1
            ? h("span", { class: "tab-alert", title: "Needs your attention" }, "!")
            : null,
        );
        if (id !== active) {
          if (id === "responses") A.bindPrefetch(link, "admin.submissions", { slug: form.slug });
          else if (active === "responses")
            A.bindPrefetch(link, "admin.forms.get", { id: form.slug });
        }
        return link;
      }),
    );
  };

  /**
   * Saves a new form status, reverting the select and reporting errors on failure.
   * @param {!Object} form Active form.
   * @param {string} v Selected status.
   * @param {!HTMLSelectElement} statusSel Status select element.
   * @param {!Element} refused Inline error element.
   */
  function saveStatus(form, v, statusSel, refused) {
    var was = form.status;
    refused.hidden = true;
    statusSel.disabled = true;
    A.call("admin.forms.update", { id: form.id, base: form.updatedAt, patch: { status: v } })
      .then(
        (out) => {
          form.status = out.form.status;
          form.updatedAt = out.form.updatedAt;
          toast("Status saved: " + A.STATUS_LABEL[form.status], "ok");
        },
        (e) => {
          statusSel.value = was;
          refused.textContent = "The status is still " + A.STATUS_LABEL[was] + ". " + A.message(e);
          refused.hidden = false;
        },
      )
      .then(() => {
        statusSel.disabled = false;
        statusSel.dataset.status = form.status;
      });
  }

  /**
   * Draws the instant-save status dropdown of a form header.
   * @param {!Object} form Active form.
   * @param {!Element} refused Inline error element.
   * @return {!Element} Labelled select control.
   */
  function statusPicker(form, refused) {
    var opts = A.STATUSES.map((st) => [
      st,
      st === FormStatus.DRAFT ? "Draft (hidden)" : A.STATUS_LABEL[st],
    ]);
    var statusSel = A.select(form.status, opts, (v) => saveStatus(form, v, statusSel, refused));
    statusSel.name = "status";
    statusSel.dataset.status = form.status;
    return h(
      "label",
      { class: "status-pick" },
      h("span", { class: "tool-label" }, "Status"),
      statusSel,
    );
  }

  /**
   * Draws the two-slot header of a form across all tabs.
   * @param {!Object} form Active form.
   * @return {!Element} Page header.
   */
  A.formHead = function (form) {
    var type = A.TYPES[form.type] || { label: form.type };
    var link = A.formLink(form.slug);
    var cat = A.categoryOf ? A.categoryOf(form) : FormMetadata.category(form.category);
    var refused = h("p", { class: "error head-note", role: "alert", hidden: true });
    return h(
      "div",
      { class: "page-head" },
      h(
        "div",
        { class: "page-head-main" },
        h(
          "div",
          { class: "page-head-row" },
          h("h2", null, form.title),
          A.termTags(form),
          cat ? h("span", { class: "cat-label" }, cat) : null,
        ),
        h("span", { class: "muted-note page-head-sub" }, type.label),
      ),
      h(
        "div",
        { class: "page-head-tools" },
        statusPicker(form, refused),
        h(
          "a",
          { class: "btn btn-quiet sm", href: link, target: "_blank", rel: "noopener" },
          "Open form",
        ),
        A.copyLinkButton(form, link),
        A.formMore(form, () => {
          A.unsaved = false;
          window.location.hash = "#/";
        }),
      ),
      refused,
    );
  };

  /**
   * Draws the Copy link button for a form.
   * @param {!Object} form Active form.
   * @param {string} link Public form URL.
   * @param {!Object=} opts Optional overrides (`label`).
   * @return {!Element} Button element.
   */
  A.copyLinkButton = function (form, link, opts) {
    return App.ui.copyButton({
      value: link,
      label: opts?.label || "Copy link",
      toast: "Form link copied",
      iconName: "link",
      iconSize: SIZE.LINE,
      name: "copy-link",
      ariaLabel: "Copy the link of " + form.title,
    });
  };

  /**
   * Builds one menuitem button for the More menu.
   * @param {!Object} attrs Button attributes including `onclick`.
   * @param {string} iconName Icon name.
   * @param {string} label Menu label.
   * @return {!Element} Menu item button.
   */
  function menuItem(attrs, iconName, label) {
    return h(
      "button",
      Object.assign({ type: "button", role: "menuitem" }, attrs),
      icon(iconName, SIZE.MENU),
      label,
    );
  }

  /**
   * Builds the Rebuild sheet menu item.
   * @param {!Object} f Active form.
   * @param {!Element} more Parent `<details>` closed after rebuild.
   * @return {!Element} Menu item button.
   */
  function rebuildItem(f, more) {
    return menuItem(
      {
        name: "rebuild",
        title:
          "Write the tabs of the Google Sheet again from the saved answers. " +
          "Use it when the sheet looks out of date.",
        onclick: (e) =>
          A.busy(e.currentTarget, async () => {
            await A.call("admin.views.rebuild", { slug: f.slug });
            more.open = false;
            toast("Google Sheet views rebuilt", "ok");
          }),
      },
      "refresh",
      "Rebuild sheet",
    );
  }

  /**
   * Lists the items of a form's More menu.
   * @param {!Object} f Active form.
   * @param {!Element} more Parent `<details>` closed on pick.
   * @param {function()=} afterDelete Optional callback after form deletion.
   * @return {!Array<?Element>} Menu items.
   */
  function moreItems(f, more, afterDelete) {
    var sheet = f.sheetUrl
      ? h(
          "a",
          { role: "menuitem", href: f.sheetUrl, target: "_blank", rel: "noopener" },
          icon("task", SIZE.MENU),
          "Open Google Sheet",
        )
      : null;
    return [
      sheet,
      rebuildItem(f, more),
      menuItem(
        { name: "move-category", onclick: () => ((more.open = false), A.moveCategory(f)) },
        "edit",
        "Move to category...",
      ),
      menuItem(
        { onclick: () => ((more.open = false), A.duplicateForm(f)) },
        "copy",
        "Duplicate for a new term",
      ),
      menuItem(
        {
          class: "danger",
          name: "delete-form",
          "aria-label": "Delete " + f.title,
          onclick: () => ((more.open = false), A.deleteForm(f, afterDelete)),
        },
        "trash",
        "Delete form",
      ),
    ];
  }

  /**
   * Draws the More menu shared by form cards and the form header.
   * @param {!Object} f Active form.
   * @param {function()=} afterDelete Optional callback after deletion.
   * @return {!Element} Menu `<details>` element.
   */
  A.formMore = function (f, afterDelete) {
    var menu = h("div", { class: "more-menu", role: "menu" });
    var more = h(
      "details",
      { class: "more" },
      h(
        "summary",
        { class: "btn btn-quiet sm", "aria-label": "More actions for " + f.title },
        icon("menu", SIZE.MENU),
        "More",
      ),
      menu,
    );
    moreItems(f, more, afterDelete).forEach((item) => {
      if (item) menu.appendChild(item);
    });
    return more;
  };
})(window.App);
