/**
 * The Booking with a key panel of a reservation: teams that already
 * registered type the key from their registration instead of their
 * details.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var ui = App.ui;
  var h = ui.h;

  /** What booking with a key does, in the words of the page. */
  var HOW = [
    "Team members, leader details, project links, and keys stay linked live" +
      " to the registration form. Edits on the parent form appear here automatically.",
    "Students type their 5-digit registration key, confirm their team, and pick a slot.",
    "The same key opens, moves, or cancels the booking. A key that has expired for" +
      " editing still books.",
    "Each team books once. Uncheck above to switch this form to standalone booking.",
  ];

  /**
   * Draws the choice of the registration form whose keys book.
   *
   * @param {!Object} k The panel: `f` and `sources`.
   * @return {!Element} The field.
   */
  function sourceField(k) {
    var kb = k.f.keyBooking;
    var pick = A.select(
      kb.source,
      k.sources.map(function (s) {
        return [s.id, s.title + (s.term ? " (" + s.term + ")" : "")];
      }),
      function (v) {
        kb.source = v;
      },
    );
    pick.name = "keySource";
    return A.field(
      "Registration form",
      pick,
      "The student types the 5-digit key from that form, checks the team" +
        " shown, and picks a slot.",
    );
  }

  /**
   * Says that no form gives keys yet, so there is nothing to switch on.
   *
   * @return {!Element} The note.
   */
  function noSourceNote() {
    return h(
      "p",
      { class: "muted-note" },
      "No form gives its students a key yet. Create a team registration form first, then" +
        " come back here.",
    );
  }

  /**
   * Draws the panel's body again. Without a form that issues keys there is
   * nothing to switch on, so the switch is not shown. A source that no
   * longer gives keys is replaced by the first one that does.
   *
   * @param {!Object} k The panel: `f`, `sources` and `body`.
   */
  function paint(k) {
    var kb = k.f.keyBooking;
    ui.clear(k.body);
    if (!k.sources.length) {
      k.body.appendChild(noSourceNote());
      return;
    }
    var known = k.sources.some(function (s) {
      return s.id === kb.source;
    });
    k.body.appendChild(
      A.check(
        "Students book with the key from their registration",
        kb.enabled,
        function (v) {
          kb.enabled = v;
          if (v && !known) kb.source = k.sources[0].id;
          paint(k);
        },
        { name: "keyBooking" },
      ),
    );
    if (!kb.enabled) return;
    if (!known) {
      k.body.appendChild(
        h(
          "p",
          { class: "error", role: "alert" },
          "The registration form this used no longer gives keys. Choose another one.",
        ),
      );
      kb.source = k.sources[0].id;
    }
    k.body.appendChild(sourceField(k));
    k.body.appendChild(
      h(
        "ul",
        { class: "help plain-list" },
        HOW.map(function (line) {
          return h("li", null, line);
        }),
      ),
    );
  }

  /**
   * Gives the folded line of the panel.
   *
   * @param {!Object} k The panel.
   * @return {string} Off, or on with the form whose keys book.
   */
  function summary(k) {
    var kb = k.f.keyBooking;
    if (!kb.enabled) return "Off";
    var from = k.sources.find(function (x) {
      return x.id === kb.source;
    });
    return "On" + (from ? ", keys of " + from.title : ", no form chosen");
  }

  /** No-op summary painter for pinned notice cards. */
  function noopSummary() {}

  /**
   * Builds the action buttons of the linked-live notice card.
   *
   * @param {!Object} s Settings page state.
   * @param {?Object} src Linked parent form entry.
   * @return {!Element} Actions bar.
   */
  function linkedActions(s, src) {
    return h(
      "div",
      { class: "actions" },
      src?.slug
        ? h(
            "a",
            {
              class: "btn btn-quiet sm",
              name: "open-parent-form",
              href: "#/f/" + encodeURIComponent(src.slug) + "/settings",
            },
            "Open parent form",
          )
        : null,
      h(
        "button",
        {
          type: "button",
          class: "link-btn",
          name: "manage-link",
          onclick: () => {
            var kb = s.keyBookingPanel;
            if (!kb) return;
            if (kb.tab && s.show) s.show(kb.tab);
            kb.setOpen(true);
            kb.scrollIntoView?.({ block: "nearest" });
          },
        },
        "Change link or switch to standalone",
      ),
    );
  }

  /**
   * Draws a calm notice card shown on Timetable and Setup tabs when a
   * reservation is linked live to a parent registration form.
   *
   * @param {!Object} s Settings page state.
   * @return {?Element} Notice banner node, or null when standalone.
   */
  A.linkedBanner = function (s) {
    if (!s.isReservation || !s.f.keyBooking?.enabled) return null;
    var src = (s.res.keySources || []).find((x) => x.id === s.f.keyBooking.source) || null;
    var title = src ? src.title : "the parent registration";
    var node = h(
      "section",
      { class: "linked-banner", role: "note" },
      h(
        "div",
        { class: "linked-banner-text" },
        h("h3", null, "Linked live to ", src ? src.title : "parent form"),
        h(
          "p",
          null,
          "Team members, leader details, project links, and keys update live from " +
            title +
            ". Edit questions or team rules on the parent form.",
        ),
      ),
      linkedActions(s, src),
    );
    node.pinned = true;
    node.paintSummary = noopSummary;
    return node;
  };

  /**
   * Draws the Booking with a key panel. f.keyBooking is filled in.
   *
   * @param {!Object} s The settings page: `f`, and `res.keySources`, the
   *     forms that give keys.
   * @return {!Element} The panel.
   */
  A.keyBookingPanel = function (s) {
    s.f.keyBooking = s.f.keyBooking || { enabled: false, source: "" };
    var k = { f: s.f, sources: s.res.keySources || [], body: h("div") };
    paint(k);
    var panel = A.panel(
      "Booking with a key",
      "Link this reservation live to a registration form so teams book with their key.",
      k.body,
    );
    panel.summary = summary.bind(null, k);
    return panel;
  };
})(window.App);
