/**
 * The forms list: each form as a card, grouped by custom category (when any
 * exist) or status, with category filter pills and bookings listed under
 * their parent registration.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var h = App.ui.h;
  var icon = App.ui.icon;
  var SIZE = A.ICON_SIZE;

  var current = null;
  var viewState = { category: "all", groupBy: "auto" };

  /**
   * Draws the action buttons on a form card with hover prefetching.
   * @param {!Object} f The form.
   * @param {string} page The base hash path of the form.
   * @param {string} link The public form URL.
   * @return {!Element} The action bar.
   */
  function cardActions(f, page, link) {
    var resp = A.bindPrefetch(
      h("a", { class: "btn btn-primary sm", href: page }, "Responses"),
      "admin.submissions",
      { slug: f.slug },
    );
    var setup = A.bindPrefetch(
      h("a", { class: "btn btn-quiet sm", href: page + "/settings" }, "Setup"),
      "admin.forms.get",
      { id: f.slug },
    );
    var open = h(
      "a",
      { class: "btn btn-quiet sm", href: link, target: "_blank", rel: "noopener" },
      "Open form",
    );
    var copy = A.copyLinkButton(f, link, { label: "Copy" });
    return h("div", { class: "actions card-actions" }, resp, setup, open, copy, A.formMore(f));
  }

  /**
   * Draws the card of a form.
   * @param {!Object} f The form.
   * @param {!Array<!Object>} kids The bookings opened with its keys.
   * @return {!Element} The card.
   */
  function formCard(f, kids) {
    var type = A.TYPES[f.type] || { label: f.type, icon: "task" };
    var link = A.formLink(f.slug);
    var page = "#/f/" + encodeURIComponent(f.slug);
    var cat = A.categoryOf(f);
    var titleLink = A.bindPrefetch(
      h("a", { class: "card-title-link", href: page }, f.title),
      "admin.submissions",
      { slug: f.slug },
    );
    var top = h(
      "div",
      { class: "card-top" },
      h("span", { class: "card-icon" }, icon(type.icon, SIZE.CARD)),
      h("div", null, h("h4", null, titleLink), h("div", { class: "card-tags" }, A.termTags(f))),
    );
    var meta = h(
      "div",
      { class: "actions card-meta-row" },
      A.badge(A.STATUS_LABEL[f.status] || f.status, f.status),
      h("span", { class: "muted-note" }, type.label),
      cat ? h("span", { class: "cat-label", dataset: { category: cat } }, cat) : null,
      f.type === FormType.RESERVATION ? A.daysNote(f) : null,
    );
    var cls = "card" + (kids.length ? " has-series" : "");
    return h(
      "article",
      { class: cls, dataset: { slug: f.slug } },
      top,
      meta,
      cardActions(f, page, link),
      A.series(f, kids),
    );
  }

  /**
   * Draws the head of the list, with the button to make a form.
   * @return {!Element} The head.
   */
  function listHead() {
    var add = h(
      "a",
      { class: "btn btn-primary", href: "#/new" },
      icon("plus", SIZE.BUTTON),
      "New form",
    );
    return h("div", { class: "page-head" }, h("h2", null, "Forms"), add);
  }

  /**
   * Draws one grouped section of cards (by category or by status).
   * @param {string} title Group heading text.
   * @param {!Object} dataset Section `data-*` attributes.
   * @param {!Array<!Object>} group Cards in this section.
   * @param {function(!Object): !Array<!Object>} childrenOf Child bookings lookup.
   * @return {!Element} Group section element.
   */
  function cardGroup(title, dataset, group, childrenOf) {
    var count = h("span", { class: "group-count" }, String(group.length));
    var head = h("h3", { class: "group-title" }, title, count);
    var cards = group.map((f) => formCard(f, childrenOf(f)));
    return h(
      "section",
      { class: "form-group", dataset },
      head,
      h("div", { class: "cards" }, cards),
    );
  }

  /**
   * Draws the category filter pill bar and `Group by: Category | Status` toggle.
   * @param {!Element} mount Page mount element.
   * @param {!Array<!Object>} forms Full forms list.
   * @param {!Array<!Object>} buckets Category buckets.
   * @param {string} activeGroup Effective grouping (`category` or `status`).
   * @return {!Element} Controls bar element.
   */
  function controlsBar(mount, forms, buckets, activeGroup) {
    var total = 0;
    buckets.forEach((b) => (total += b.cards.length));
    var items = [
      { value: "all", label: "All (" + total + ")", name: "cat-all", dataset: { category: "all" } },
    ].concat(
      buckets.map((b) => ({
        value: b.key,
        label: b.label + " (" + b.cards.length + ")",
        name: "cat-filter",
        dataset: { category: b.key },
      })),
    );
    var pillBar = App.ui.segmented({
      cls: "cat-pills",
      btnCls: "toggle-chip sm",
      label: "Filter by category",
      value: viewState.category,
      items,
      onPick: (k) => ((viewState.category = k), paintForms(mount, forms)),
    });
    var seg = App.ui.segmented({
      label: "Group forms by",
      namePrefix: "group-",
      value: activeGroup,
      items: [
        ["category", "Category"],
        ["status", "Status"],
      ],
      onPick: (v) => ((viewState.groupBy = v), paintForms(mount, forms)),
    });
    var lbl = h("span", { class: "tool-label" }, "Group by");
    return h(
      "div",
      { class: "forms-controls" },
      pillBar,
      h("div", { class: "group-switch" }, lbl, seg),
    );
  }

  /**
   * Returns the parent form id of a linked booking when that parent is listed.
   * @param {!Object} f The form.
   * @param {!Array<string>} ids All listed form ids.
   * @return {string} Parent form id, or '' for a top-level card.
   */
  function parentIdOf(f, ids) {
    var src = A.bookedBy(f);
    return src && ids.indexOf(src) !== -1 ? src : "";
  }

  /**
   * Lists child bookings nested beneath a parent registration card.
   * @param {!Array<!Object>} forms Full forms list.
   * @param {!Array<string>} ids All listed form ids.
   * @param {!Object} f Parent form card.
   * @return {!Array<!Object>} Child booking forms.
   */
  function kidsOf(forms, ids, f) {
    return forms.filter((k) => parentIdOf(k, ids) === f.id);
  }

  /**
   * Renders the forms list into `mount` from the in-memory `forms` array.
   * @param {!Element} mount Where the list is drawn.
   * @param {!Array<!Object>} forms The sorted forms.
   */
  function paintForms(mount, forms) {
    App.ui.clear(mount);
    mount.appendChild(listHead());
    if (!forms.length) {
      var msg = "No forms yet. Create the first one and choose what it collects.";
      mount.appendChild(App.ui.empty(msg));
      return;
    }
    var ids = forms.map((f) => f.id);
    var childLookup = kidsOf.bind(null, forms, ids);
    var cards = forms.filter((f) => !parentIdOf(f, ids));
    var buckets = A.categoryBuckets(cards);
    var hasCats = buckets.some((b) => !!b.key);
    if (!hasCats || !buckets.some((b) => b.key === viewState.category)) viewState.category = "all";
    var group = hasCats && viewState.groupBy !== "status" ? "category" : "status";
    if (hasCats) mount.appendChild(controlsBar(mount, forms, buckets, group));
    var visible =
      viewState.category === "all"
        ? cards
        : cards.filter((f) => A.categoryOf(f) === viewState.category);
    if (group === "category") {
      A.categoryBuckets(visible).forEach((b) => {
        mount.appendChild(
          cardGroup(b.label, { category: b.key || "general" }, b.cards, childLookup),
        );
      });
      return;
    }
    A.STATUSES.forEach((st) => {
      var list = visible.filter(
        (f) => (A.STATUSES.includes(f.status) ? f.status : FormStatus.DRAFT) === st,
      );
      if (list.length)
        mount.appendChild(cardGroup(A.STATUS_LABEL[st], { status: st }, list, childLookup));
    });
  }

  /**
   * Patches `current.forms` in place and repaints the Forms list when mounted.
   * @param {function(!Array<!Object>): !Array<!Object>} transform List transform.
   * @return {boolean} True when patched in place.
   */
  function patchList(transform) {
    if (!current || !current.mount.isConnected) return false;
    current.forms = transform(current.forms);
    A.rememberCategories(current.forms);
    paintForms(current.mount, current.forms);
    return true;
  }

  /**
   * Removes a deleted form from the mounted Forms list in place.
   * @param {string} id The deleted form id.
   * @return {boolean} True when patched in place.
   */
  A.removeListedForm = (id) => patchList((list) => list.filter((f) => f.id !== id));

  /**
   * Updates one form on the mounted Forms list in place and re-groups cleanly.
   * @param {!Object} updated Saved form from `admin.forms.update`.
   * @return {boolean} True when patched in place.
   */
  A.updateListedForm = (updated) =>
    patchList((list) => list.map((f) => (f.id === updated.id ? updated : f)));

  /**
   * Sorts forms newest-first.
   * @param {!Array<!Object>} list Forms array.
   * @return {!Array<!Object>} Sorted copy.
   */
  function sortForms(list) {
    return list.slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }

  /**
   * Draws the forms list: grouped by category (or status when uncategorized).
   * @param {!Element} mount Where the page is drawn.
   */
  A.views.forms = async function (mount) {
    var snap = "";
    var res = await A.call("admin.forms.list", undefined, {
      onFresh: function (fresh) {
        if (!mount.isConnected || !current || current.mount !== mount) return;
        if (document.querySelector("dialog[open]") || mount.querySelector("details.more[open]"))
          return;
        var nextSnap = JSON.stringify(fresh.forms);
        if (nextSnap === snap) return;
        snap = nextSnap;
        current.forms = sortForms(fresh.forms);
        A.rememberCategories(current.forms);
        paintForms(mount, current.forms);
      },
    });
    if (!mount.isConnected) return;
    snap = JSON.stringify(res.forms);
    var forms = sortForms(res.forms);
    A.rememberCategories(forms);
    current = { mount, forms };
    paintForms(mount, forms);
  };
})(window.App);
