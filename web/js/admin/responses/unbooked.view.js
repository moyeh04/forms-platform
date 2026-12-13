/**
 * Unbooked parent teams for a linked key-booked reservation: full live team
 * contact details, search filtering, and one-click "Book slot" trigger.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var R = A.responses;
  var Rules = window.Rules;
  var ui = App.ui;
  var h = ui.h;
  var icon = ui.icon;

  /** The size of the link icon beside a project title. */
  var LINK_ICON = 15;
  /** The size of the copy icon beside a phone number. */
  var COPY_ICON = 14;

  /**
   * Filters unbooked parent teams using the shared Arabic/Latin search rules.
   *
   * @param {!Array<!Object>} list Unbooked parent team entries.
   * @param {string} query Raw search input.
   * @return {!Array<!Object>} Matching unbooked teams.
   */
  R.filterUnbooked = function (list, query) {
    var q = Rules.normalizeSearch(String(query || "").trim());
    if (!q) return list;
    return list.filter((t) => {
      var mates = (t.members || []).map((m) => [m.name, m.code, m.phone].join(" ")).join(" ");
      var hay = Rules.normalizeSearch(
        [
          t.number ? "team " + t.number : "",
          t.ref,
          t.name,
          t.code,
          t.phone,
          t.email,
          t.section,
          t.title,
          mates,
        ].join(" "),
      );
      return hay.indexOf(q) !== -1;
    });
  };

  /**
   * Draws the project title with clickable Drive link when present.
   *
   * @param {!Object} t Unbooked team entry.
   * @return {!Element} Title block.
   */
  function projectBlock(t) {
    var href = ui.safeHref(t.link);
    var title = t.title || "-";
    return h(
      "div",
      { class: "block-side block-title" },
      h("span", { class: "kicker" }, "Project"),
      href
        ? h(
            "a",
            { href: href, target: "_blank", rel: "noopener noreferrer" },
            title,
            icon("link", LINK_ICON),
          )
        : h("span", null, title),
    );
  }

  /**
   * Draws the leader's phone as a tappable link with a compact copy button.
   *
   * @param {string} phone Leader phone number.
   * @return {!Element} Phone cell content.
   */
  function phoneItem(phone) {
    if (!phone) return h("span", { class: "muted-note" }, "-");
    return h(
      "span",
      { class: "unbooked-phone" },
      h("a", { class: "mono tel", href: "tel:" + phone }, phone),
      h(
        "button",
        {
          type: "button",
          class: "btn btn-quiet sm copy-inline",
          name: "copy-phone",
          "aria-label": "Copy phone " + phone,
          onclick: () => void A.copyToast(phone, "Phone copied"),
        },
        icon("copy", COPY_ICON),
        "Copy",
      ),
    );
  }

  /**
   * Draws one label/value detail item inside an unbooked team card.
   *
   * @param {string} label Item label.
   * @param {*} value Rendered value.
   * @param {string=} cls Optional extra CSS class.
   * @return {!Element} Detail item.
   */
  function detailItem(label, value, cls) {
    return h(
      "div",
      { class: "unbooked-item" + (cls ? " " + cls : "") },
      h("span", { class: "kicker" }, label),
      h("div", { class: "unbooked-val" }, value),
    );
  }

  /**
   * Draws the non-leader teammates list with isolated `<bdi>` names.
   *
   * @param {!Array<!Object>} mates Non-leader member entries.
   * @return {!Element} Teammates block.
   */
  function teammatesNode(mates) {
    return h(
      "div",
      { class: "unbooked-mates" },
      mates.map((m, idx) =>
        h(
          "span",
          { class: "unbooked-mate" },
          idx ? ", " : "",
          ui.bdi(m.name),
          m.code ? h("span", { class: "mono muted-note" }, " (" + m.code + ")") : null,
        ),
      ),
    );
  }

  /**
   * Draws one unbooked parent team card with full contact details and Book slot.
   *
   * @param {!Object} form Linked reservation form.
   * @param {!Object} t Unbooked team entry.
   * @param {number} i Position in list for alternating bands.
   * @param {!Object} page Responses page state.
   * @return {!Element} Team card article.
   */
  function unbookedCard(form, t, i, page) {
    var members = t.members || [];
    var mates = members.filter((m) => !m.leader);
    var badge = t.number ? "Team " + t.number : t.ref;
    var countText = members.length <= 1 ? "Solo" : members.length + " members";
    return h(
      "article",
      {
        class: "block unbooked-card " + (i % 2 ? "tint-b" : "tint-a"),
        dataset: { ref: t.ref },
      },
      h(
        "header",
        { class: "block-head" },
        h("span", { class: "team-no" }, badge),
        projectBlock(t),
        h("span", { class: "block-meta" }, h("span", { class: "mono" }, t.ref), " · ", countText),
        h(
          "div",
          { class: "actions block-actions" },
          h(
            "button",
            {
              type: "button",
              class: "btn btn-primary sm",
              name: "book-for-team",
              onclick: () => R.bookForTeam(form, t, page),
            },
            "Book slot",
          ),
        ),
      ),
      h(
        "div",
        { class: "unbooked-grid" },
        detailItem("Team leader", ui.bdi(t.name), "is-name"),
        detailItem("Code", h("span", { class: "mono" }, t.code || "-")),
        detailItem("Phone", phoneItem(t.phone)),
        t.email ? detailItem("Email", h("span", { class: "unbooked-email" }, t.email)) : null,
        t.section ? detailItem("Section", h("span", { class: "mono" }, t.section)) : null,
        mates.length ? detailItem("Teammates", teammatesNode(mates), "is-wide") : null,
      ),
    );
  }

  /**
   * Draws the Booked | Not booked segmented toggle for linked reservations.
   * @param {!Object} p Responses page state.
   * @return {!Element} Segmented control element.
   */
  R.bookingSwitch = function (p) {
    var items = [
      ["booked", "Booked (" + p.all.length + ")"],
      ["unbooked", "Not booked (" + p.unbooked.length + ")"],
    ];
    return h(
      "div",
      { class: "seg-control", role: "group", "aria-label": "Booking list view" },
      items.map((x) =>
        h(
          "button",
          {
            type: "button",
            class: "seg-btn",
            name: "booking-view-" + x[0],
            "aria-pressed": p.state.bookingTab === x[0] ? "true" : "false",
            onclick: () => {
              if (p.state.bookingTab === x[0]) return;
              p.state.bookingTab = x[0];
              R.syncBookingToolbar(p);
              p.paint();
            },
          },
          x[1],
        ),
      ),
    );
  };

  /**
   * Updates Booked/Not booked labels and status filter visibility in place.
   * @param {!Object} p Responses page state.
   */
  R.syncBookingToolbar = function (p) {
    if (!p.toolbar || !p.parentForm) return;
    var isUnbooked = p.state.bookingTab === "unbooked";
    var bBtn = p.toolbar.querySelector('[name="booking-view-booked"]');
    var uBtn = p.toolbar.querySelector('[name="booking-view-unbooked"]');
    if (bBtn) {
      bBtn.textContent = "Booked (" + p.all.length + ")";
      bBtn.setAttribute("aria-pressed", isUnbooked ? "false" : "true");
    }
    if (uBtn) {
      uBtn.textContent = "Not booked (" + (p.unbooked || []).length + ")";
      uBtn.setAttribute("aria-pressed", isUnbooked ? "true" : "false");
    }
    var statusSel = p.toolbar.querySelector(".toolbar-select");
    if (statusSel) statusSel.hidden = isUnbooked;
  };

  /**
   * Patches Booked and Not booked lists in place after `admin.bookings.bookForTeam`.
   * @param {!Object} p Responses page state.
   * @param {function(!Object, boolean)} repaintMeta Metadata repaint helper.
   * @param {!Object} sub Newly created booking submission.
   * @param {string} parentRef Booked parent team ref.
   */
  R.applyBooked = function (p, repaintMeta, sub, parentRef) {
    var wasEmpty = !p.all.length;
    p.all = p.all.concat([sub]);
    if (Array.isArray(p.unbooked)) p.unbooked = p.unbooked.filter((u) => u.ref !== parentRef);
    p.rawRes.submissions = p.all;
    if (p.unbooked) p.rawRes.unbooked = p.unbooked;
    p.snap = R.responseSnap(p.rawRes);
    R.indexAll(p.form, p.all);
    repaintMeta(p, wasEmpty);
    p.paint();
  };

  /**
   * Renders the Not booked list for a linked key-booked reservation.
   *
   * @param {!Object} form Linked reservation form.
   * @param {!Array<!Object>} teams Filtered unbooked teams.
   * @param {!Object} page Responses page state.
   * @return {!Element} List container or empty state.
   */
  R.unbooked = function (form, teams, page) {
    if (!teams.length) {
      var msg = page.unbooked?.length
        ? "Nothing matches that search."
        : "Every registered team has booked a slot.";
      return h("div", { class: "empty" }, msg);
    }
    return h(
      "div",
      { class: "team-list unbooked-list" },
      teams.map((t, i) => unbookedCard(form, t, i, page)),
    );
  };
})(window.App);
