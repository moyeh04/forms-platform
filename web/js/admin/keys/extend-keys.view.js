/**
 * The Extend keys dialog: gives registration keys more time, either for chosen
 * registrations or across Setup groups (all, expired, ending soon, or picked).
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var h = App.ui.h;
  var clear = App.ui.clear;

  /** The periods a key can be given. */
  var KEY_PERIODS = [
    { days: 3, label: "3 more days" },
    { days: 7, label: "1 more week" },
    { days: 14, label: "2 more weeks" },
    { days: 30, label: "1 more month" },
  ];
  /** Default extension duration selected on open. */
  var DEFAULT_DAYS = 7;
  /** Keys ending within this many days count as ending soon. */
  var SOON_DAYS = 3;

  /**
   * Says whether an active key ends soon.
   * @param {!Object} k Key record.
   * @return {boolean} True when ending within `SOON_DAYS`.
   */
  function endsSoon(k) {
    return (
      !k.expired && !!k.keyExpires && Date.parse(k.keyExpires) - Date.now() < SOON_DAYS * A.DAY_MS
    );
  }

  /**
   * Lists the keys currently targeted by the dialog.
   * @param {!Object} v Dialog state.
   * @return {!Array<!Object>} Targeted keys.
   */
  function picked(v) {
    if (v.fixed) return v.fixed;
    return v.which === "chosen"
      ? v.keys.filter((k) => v.chosen.indexOf(k.id) !== -1)
      : v.groups[v.which];
  }

  /**
   * Renders the line stating until when the extended keys will work.
   * @param {!Object} v Dialog state.
   * @param {!Array<!Object>} list Targeted keys.
   * @return {!Element} Preview sentence.
   */
  function untilLine(v, list) {
    var ends = list
      .map((k) => A.extendedEnd(k.keyExpires, v.choice))
      .sort((a, b) => (a < b ? -1 : Number(a > b)));
    var first = A.day(ends[0]);
    var last = A.day(ends[ends.length - 1]);
    var lead =
      list.length > 1
        ? A.plural(list.length, "key", "keys") + " will work until "
        : "The key will work until ";
    return h("strong", null, lead + (first === last ? first : first + " to " + last) + ".");
  }

  /**
   * Formats how many expired keys will work again.
   * @param {!Array<!Object>} list Targeted keys.
   * @return {string} Sentence, or '' when none were expired.
   */
  function revivedText(list) {
    var revived = list.filter((k) => k.expired).length;
    if (!revived) return "";
    var noun =
      list.length > 1
        ? A.plural(revived, "expired key works", "expired keys work")
        : "The expired key works";
    return " " + noun + " again.";
  }

  /**
   * Updates the live preview text and primary action enabled state.
   * @param {!Object} v Dialog state.
   */
  function paintPreview(v) {
    var list = picked(v);
    clear(v.preview);
    if (v.goBtn) {
      v.goBtn.disabled = !(list.length && v.choice);
      v.goBtn.textContent = list.length > 1 ? "Extend " + list.length + " keys" : "Extend key";
    }
    if (!list.length) {
      v.preview.append(v.which === "chosen" ? "Choose at least one team." : "No keys here.");
      return;
    }
    if (!v.choice) {
      v.preview.append("Pick the date the keys end.");
      return;
    }
    v.preview.append(untilLine(v, list), revivedText(list));
    if (v.choice.days) {
      v.preview.appendChild(
        h(
          "span",
          { class: "help" },
          "Time is added from today, or from a key's end date when that is later.",
        ),
      );
    }
  }

  /**
   * Summarizes total, working, and expired keys.
   * @param {!Object} v Dialog state.
   * @return {string} Summary text.
   */
  function summary(v) {
    var given = A.plural(v.keys.length, "key", "keys") + " given";
    var expired = v.groups.expired.length;
    return expired
      ? given + ": " + (v.keys.length - expired) + " working, " + expired + " expired."
      : given + ", all working.";
  }

  /**
   * Draws the dialog body for pre-selected registrations.
   * @param {!Object} v Dialog state.
   * @return {!Element} Body container.
   */
  function fixedBody(v) {
    var one = v.fixed.length === 1 ? v.fixed[0] : null;
    var where = one
      ? h(
          "p",
          null,
          "The key of ",
          h("span", { class: "mono" }, one.ref),
          one.expired
            ? h("span", { class: "warn-text" }, " ended on " + A.day(one.keyExpires))
            : " works until " + A.day(one.keyExpires),
          ".",
        )
      : null;
    return h(
      "div",
      { class: "l-stack extend-keys" },
      where,
      h("span", { class: "label" }, "Give it"),
      v.picker.node,
      v.preview,
    );
  }

  /**
   * Draws the dialog body where the admin chooses which keys to extend.
   * @param {!Object} v Dialog state.
   * @return {!Element} Body container.
   */
  function chooseBody(v) {
    A.paintKeyWhich(v);
    A.paintKeyList(v);
    return h(
      "div",
      { class: "l-stack extend-keys" },
      h("p", null, summary(v)),
      h("span", { class: "label" }, "Which keys"),
      v.whichBox,
      v.listBox,
      h("span", { class: "label" }, "Give them"),
      v.picker.node,
      v.preview,
    );
  }

  /**
   * Sends the key-extension request and displays feedback.
   * @param {!Object} v Dialog state.
   * @param {!Object} form Active form.
   * @param {function(!Array<!Object>)=} done Optional post-save callback.
   * @return {!Promise} Settles when saved.
   */
  async function send(v, form, done) {
    var req = { slug: form.slug };
    if (v.fixed || v.which === "chosen" || v.which === "soon") {
      req.which = "chosen";
      req.ids = picked(v).map((k) => k.id);
    } else req.which = v.which;
    if (v.choice.until) req.until = v.choice.until;
    else req.days = v.choice.days;
    var r = await A.call("admin.keys.extend", req);
    App.ui.toast(r.changed === 1 ? "Key extended" : r.changed + " keys extended", "ok");
    if (done) done(r.keys);
  }

  /**
   * Initializes the Extend keys dialog state and controls.
   * @param {!Array<!Object>} keys All keys of the form.
   * @param {?Array<string>} ids Optional fixed registration ids.
   * @return {!Object} Dialog state.
   */
  function makeDialog(keys, ids) {
    var groups = { all: keys, expired: keys.filter((k) => k.expired), soon: keys.filter(endsSoon) };
    var v = {
      keys,
      groups,
      fixed: ids ? keys.filter((k) => ids.indexOf(k.id) !== -1) : null,
      which: groups.expired.length ? "expired" : "all",
      chosen: [],
      search: "",
      choice: { days: DEFAULT_DAYS },
      whichBox: h("div", { class: "toggle-chips", role: "group", "aria-label": "Which keys" }),
      listBox: h("div", { class: "key-choose" }),
      rowsBox: h("div", { class: "key-rows", role: "group", "aria-label": "Teams" }),
      preview: h("p", { class: "extend-preview", role: "status" }),
    };
    v.searchInput = h("input", {
      class: "input",
      type: "search",
      name: "key-search",
      placeholder: "Find a team by reference, name or title",
      "aria-label": "Find a team",
      oninput: function (e) {
        v.search = e.target.value.trim().toLowerCase();
        A.paintKeyRows(v);
      },
    });
    v.changed = paintPreview.bind(null, v);
    v.picker = A.untilPicker({
      name: "extend",
      periods: KEY_PERIODS,
      start: v.choice,
      onchange: function (c) {
        v.choice = c;
        paintPreview(v);
      },
    });
    return v;
  }

  /**
   * Opens the Extend keys dialog.
   * @param {!Object} form Active form.
   * @param {!Object=} opts Optional `{ids, keys, done}`.
   * @return {!Promise<!Object>} Dialog handle.
   */
  A.extendKeys = async function (form, opts) {
    var o = opts || {};
    var keys = Array.isArray(o.keys)
      ? o.keys
      : (await A.call("admin.keys.list", { slug: form.slug })).keys;
    var v = makeDialog(keys, o.ids);
    var body = v.fixed ? fixedBody(v) : chooseBody(v);
    var dialog = A.modal(v.fixed ? "Extend the edit key" : "Extend edit keys", body, [
      { text: "Cancel", kind: "quiet" },
      {
        text: "Extend",
        kind: "primary",
        name: "extend-go",
        onclick: send.bind(null, v, form, o.done),
      },
    ]);
    v.goBtn = dialog.el.querySelector('[name="extend-go"]');
    paintPreview(v);
    return dialog;
  };
})(window.App);
