/**
 * The questions of a form and the pages that hold them, as the Questions
 * tab changes them, shared by its parts as `A.questions`. Nothing here
 * draws: the views call these and draw the list again.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var Q = {};
  A.questions = Q;

  /** Questions the form cannot work without: they are always asked. */
  var LOCKED_ROLES = ["name", "code", "team_size", "members", "slot"];
  /** Questions fixed to their page (member forms follow size; booking stands alone). */
  var FIXED_ROLES = ["team_size", "members", "slot"];
  /** A new id: a prefix and eight letters or digits. */
  var ID = { RADIX: 36, FROM: 2, TO: 10 };

  /** Display labels for question types. */
  Q.TYPE_NAMES = {
    text: "Short answer",
    textarea: "Long answer",
    select: "One choice from a list",
    english_text: "English text",
    email: "Email address",
    phone: "Phone number",
    code: "Student code",
    drive_link: "Drive link",
    team_size: "Team size",
    members: "Team members",
    slot: "Time slot",
  };

  /** Select options for newly added questions. */
  Q.KINDS = ["text", "textarea", "select"].map((k) => [k, Q.TYPE_NAMES[k]]);

  /**
   * Makes a new question or page id.
   * @param {string} prefix `'q_'` for a question, `'p_'` for a page.
   * @return {string} Generated id.
   */
  function newId(prefix) {
    return prefix + Math.random().toString(ID.RADIX).slice(ID.FROM, ID.TO);
  }

  /**
   * Tells whether a question is always asked.
   * @param {!Object} fd Question object.
   * @return {boolean} True when Show/Required switches are hidden.
   */
  Q.isLocked = (fd) => LOCKED_ROLES.indexOf(fd.role) !== -1;

  /**
   * Names the kind of answer a question takes.
   * @param {!Object} fd Question object.
   * @return {string} Type label.
   */
  Q.typeName = (fd) => Q.TYPE_NAMES[fd.type] || fd.type.replace(/_/g, " ");

  /**
   * Tells whether a question has a description in either language.
   * @param {!Object} fd Question object.
   * @return {boolean} True when non-empty.
   */
  Q.hasHelp = (fd) => !!(fd.help?.en || "").trim() || !!(fd.help?.ar || "").trim();

  /**
   * Names a page or returns a placeholder.
   * @param {!Object} st Page object.
   * @return {string} Page title.
   */
  Q.pageName = (st) => st.title?.en || st.title?.ar || "Page with no title";

  /**
   * Finds the page holding a question.
   * @param {!Object} f Form object.
   * @param {!Object} fd Question object.
   * @return {?Object} Page, or null.
   */
  Q.pageOf = (f, fd) =>
    (f.steps || []).find((st) => (st.fields || []).indexOf(fd.id) !== -1) || null;

  /**
   * Tells whether a question can move to another page.
   * @param {!Object} f Form object.
   * @param {!Object} fd Question object.
   * @return {boolean} True when movable.
   */
  Q.isMovable = (f, fd) =>
    FIXED_ROLES.indexOf(fd.role) === -1 && (f.steps || []).length > 1 && !!Q.pageOf(f, fd);

  /**
   * Moves a question to the end of another page.
   * @param {!Object} f Form object, modified in place.
   * @param {!Object} fd Question object.
   * @param {string} id Target page id.
   */
  Q.moveToPage = function (f, fd, id) {
    var from = Q.pageOf(f, fd);
    if (from) from.fields = from.fields.filter((x) => x !== fd.id);
    var to = f.steps.find((st) => st.id === id);
    to.fields = (to.fields || []).concat([fd.id]);
  };

  /**
   * Moves a question up (`-1`) or down (`1`) on its page.
   * @param {!Object} f Form object, modified in place.
   * @param {!Object} fd Question object.
   * @param {number} by Step offset.
   * @return {boolean} False when already at that boundary.
   */
  Q.shift = function (f, fd, by) {
    var list = Q.pageOf(f, fd).fields;
    var at = list.indexOf(fd.id);
    var to = at + by;
    if (to < 0 || to >= list.length) return false;
    list.splice(at, 1);
    list.splice(to, 0, fd.id);
    return true;
  };

  /**
   * Adds an empty short-answer question to the end of a page.
   * @param {!Object} f Form object, modified in place.
   * @param {!Object} st Target page.
   * @return {string} New question id.
   */
  Q.addQuestion = function (f, st) {
    var id = newId("q_");
    f.fields.push({
      id,
      type: "text",
      custom: true,
      label: { en: "", ar: "" },
      required: false,
      enabled: true,
    });
    st.fields = (st.fields || []).concat([id]);
    return id;
  };

  /**
   * Removes a question from the form and every page.
   * @param {!Object} f Form object, modified in place.
   * @param {!Object} fd Question object.
   */
  Q.removeQuestion = function (f, fd) {
    f.fields = f.fields.filter((x) => x !== fd);
    (f.steps || []).forEach((st) => {
      st.fields = (st.fields || []).filter((x) => x !== fd.id);
    });
  };

  /**
   * Adds an empty page at the end of the form.
   * @param {!Object} f Form object, modified in place.
   * @return {!Object} New page object.
   */
  Q.addPage = function (f) {
    var st = { id: newId("p_"), custom: true, title: { en: "", ar: "" }, fields: [] };
    f.steps = (f.steps || []).concat([st]);
    return st;
  };

  /**
   * Parses choices written as `"Yes"` or `"Yes | نعم"` per line.
   * @param {string} text Raw choice lines.
   * @return {!Array<!Object>} Choice option objects.
   */
  Q.readChoices = function (text) {
    return String(text || "")
      .split("\n")
      .map((line) => {
        var parts = line.split("|").map((x) => x.trim());
        return parts[0]
          ? { value: parts[0], label: { en: parts[0], ar: parts[1] || parts[0] } }
          : null;
      })
      .filter(Boolean);
  };

  /**
   * Serializes choice options back into editable lines.
   * @param {?Array<!Object>} options Choice options.
   * @return {string} Joined lines.
   */
  Q.choicesText = function (options) {
    return (options || [])
      .map((o) =>
        o.label.ar && o.label.ar !== o.label.en ? o.label.en + " | " + o.label.ar : o.label.en,
      )
      .join("\n");
  };

  /**
   * Lists the questions displayed in the Questions tab.
   * @param {!Object} s Settings page state (`f`, `isReservation`).
   * @return {!Array<!Object>} Visible questions.
   */
  Q.listed = (s) => (s.f.fields || []).filter((fd) => !(s.isReservation && fd.role === "members"));

  /**
   * Builds the collapsed summary text of the Questions panel.
   * @param {!Object} s Settings page state.
   * @return {string} Shown and hidden counts.
   */
  Q.summary = function (s) {
    var all = Q.listed(s);
    var hidden = all.filter((fd) => fd.enabled === false).length;
    return all.length - hidden + " shown" + (hidden ? ", " + hidden + " hidden" : "");
  };

  /**
   * Tells whether a bilingual text object is empty in both languages.
   * @param {!Object} t Bilingual `{en, ar}` object.
   * @return {boolean} True when both sides are blank.
   */
  function blank(t) {
    return !(t.en || "").trim() && !(t.ar || "").trim();
  }

  /**
   * Returns the first validation issue in questions that blocks saving.
   * @param {!Object} f Form object.
   * @return {string} Error message, or ''.
   */
  Q.problem = function (f) {
    if ((f.steps || []).some((st) => blank(st.title))) {
      return "Give every page a title, or remove the page.";
    }
    var added = (f.fields || []).filter((fd) => fd.custom);
    if (added.some((fd) => blank(fd.label))) {
      return "Write the question for every question you added, or remove it.";
    }
    var few = added.find((fd) => fd.type === "select" && (fd.options || []).length < 2);
    return few ? '"' + (few.label.en || few.label.ar) + '" needs at least two choices.' : "";
  };
})(window.App);
