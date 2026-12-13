/**
 * The rules of the forms list about bookings and custom categories: which
 * forms give keys, which form a booking belongs to, and shared category
 * normalization, memory, and combobox field widgets.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var h = App.ui.h;

  /** Display label for forms without a custom category. */
  A.UNCATEGORIZED = "General";

  /** Session-cached non-empty categories seen on listed or loaded forms. */
  var seenCategories = [];

  /**
   * Says whether a form gives its students a key, so bookings can be
   * opened with it.
   *
   * @param {!Object} f The form.
   * @return {boolean} True when it does.
   */
  A.issuesKeys = function (f) {
    return f.type !== FormType.RESERVATION && !!f.editKey?.enabled;
  };

  /**
   * Says whether a form has teams: the first booking is offered on a team
   * or a task form.
   *
   * @param {!Object} f The form.
   * @return {boolean} True when it has.
   */
  A.hasTeams = function (f) {
    return f.type === FormType.TEAM_REGISTRATION || f.type === FormType.TASK_SUBMISSION;
  };

  /**
   * Gives the form whose keys open a booking.
   *
   * @param {!Object} f The form.
   * @return {string} The id of that form, or '' when it is not such a booking.
   */
  A.bookedBy = function (f) {
    return f.type === FormType.RESERVATION && f.keyBooking?.enabled ? f.keyBooking.source : "";
  };

  /**
   * Reads a form's normalized category string, or '' when uncategorized.
   *
   * @param {?Object} f The form.
   * @return {string} Normalized category, or ''.
   */
  A.categoryOf = function (f) {
    return FormMetadata.category(f?.category);
  };

  /**
   * Formats a category for display, showing `General` when blank.
   *
   * @param {string} cat Normalized category string.
   * @return {string} Display label.
   */
  A.categoryLabel = function (cat) {
    return cat || A.UNCATEGORIZED;
  };

  /**
   * Updates the session list of known categories from an array of forms.
   *
   * @param {!Array<!Object>} forms Forms from `admin.forms.list`.
   * @return {!Array<string>} Sorted unique non-empty categories.
   */
  A.rememberCategories = function (forms) {
    var set = Object.create(null);
    (forms || []).forEach((f) => {
      var c = A.categoryOf(f);
      if (c) set[c] = true;
    });
    seenCategories = Object.keys(set).sort((a, b) => a.localeCompare(b));
    return seenCategories;
  };

  /**
   * Returns sorted unique known categories, merged with any extra list.
   *
   * @param {?Array<string>=} extra Optional extra category names.
   * @return {!Array<string>} Sorted unique category names.
   */
  A.knownCategories = function (extra) {
    var set = Object.create(null);
    seenCategories.concat(extra || []).forEach((c) => {
      var clean = FormMetadata.category(c);
      if (clean) set[clean] = true;
    });
    return Object.keys(set).sort((a, b) => a.localeCompare(b));
  };

  /**
   * Builds category buckets (`key`, `label`, `cards`) sorted alphabetically
   * with uncategorized (`""`) last.
   *
   * @param {!Array<!Object>} cards Top-level form cards.
   * @return {!Array<{key: string, label: string, cards: !Array<!Object>}>}
   *     Category buckets.
   */
  A.categoryBuckets = function (cards) {
    var map = Object.create(null);
    cards.forEach((f) => {
      var key = A.categoryOf(f);
      if (!map[key]) map[key] = [];
      map[key].push(f);
    });
    return Object.keys(map)
      .sort((a, b) => (!a ? 1 : !b ? -1 : a.localeCompare(b)))
      .map((key) => ({ key: key, label: A.categoryLabel(key), cards: map[key] }));
  };

  /**
   * Draws the optional Category field with a datalist combobox of existing
   * categories so admins can pick one or type a new name.
   *
   * @param {string} value Initial category text.
   * @param {function(string)} onchange Called on input with raw text.
   * @param {?Array<string>=} extra Optional known categories from the server.
   * @return {!Element} Field wrapper with `<input list>` and `<datalist>`.
   */
  A.categoryField = function (value, onchange, extra) {
    var cats = A.knownCategories(extra);
    var listId = "form-categories";
    var input = A.text(value || "", onchange, {
      name: "category",
      list: listId,
      maxlength: String(FormMetadata.MAX_CATEGORY_LENGTH),
      placeholder: "e.g. Database, Software Eng",
      autocomplete: "off",
    });
    var datalist = h(
      "datalist",
      { id: listId },
      cats.map((c) => h("option", { value: c })),
    );
    return h(
      "div",
      { class: "category-field" },
      A.field("Category", input, "Optional. Group related forms together on the dashboard."),
      datalist,
    );
  };
})(window.App);
