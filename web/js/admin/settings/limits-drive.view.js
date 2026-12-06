/**
 * The Google Drive link rules inside the Limits and checks panel: accepting
 * only Google Slides on task forms, requiring a unique Drive link per
 * submission, and enforcing the Drive folder naming rule.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var h = App.ui.h;

  /** The Google Drive link check modes. */
  var DRIVE_CHECKS = [
    ["strict", "Must open and be shared with anyone who has the link"],
    ["off", "Do not check"],
  ];

  /** The kinds a task link takes, with and without the Slides-only switch. */
  var TASK_LINK_KINDS = ["file", "slides"];
  var SLIDES_ONLY = ["slides"];

  /**
   * Tells whether a form has an enabled Google Drive link question.
   *
   * @param {!Object} f The form.
   * @return {boolean} True when at least one Drive link question is shown.
   */
  function hasDriveLink(f) {
    return (f.fields || []).some(function (x) {
      return x.type === "drive_link" && x.enabled !== false;
    });
  }

  /**
   * Tells whether a form asks for an enabled Drive link that can be a folder.
   *
   * @param {!Object} f The form.
   * @return {boolean} True when it does.
   */
  function hasFolder(f) {
    return (f.fields || []).some(function (x) {
      return (
        x.type === "drive_link" &&
        x.enabled !== false &&
        (!x.kinds || x.kinds.indexOf("folder") !== -1)
      );
    });
  }

  /**
   * Draws whether the link of a task takes only a Google Slides link. The
   * switch sets the kinds of the link question, which the form page and the
   * server already check.
   *
   * @param {!Object} f The form; the kinds of its link are changed in place.
   * @return {?Element} The switch, or null when the form has no task link.
   */
  function slidesOnlyRow(f) {
    if (f.type !== FormType.TASK_SUBMISSION) return null;
    var link = (f.fields || []).find(function (x) {
      return x.type === "drive_link" && x.role === "link";
    });
    if (!link) return null;
    var on = !!link.kinds && link.kinds.length === 1 && link.kinds[0] === "slides";
    return h(
      "div",
      { hidden: link.enabled === false },
      A.check(
        "Accept only Google Slides links (no PDF, no other file, no folder)",
        on,
        function (v) {
          link.kinds = (v ? SLIDES_ONLY : TASK_LINK_KINDS).slice();
        },
        { name: "slidesOnly" },
      ),
      h(
        "p",
        { class: "help" },
        "Students must paste a docs.google.com/presentation link. A Drive" +
          " file link, even to a slide deck, is refused.",
      ),
    );
  }

  /**
   * Draws the Google Drive link check mode dropdown, hidden while no Drive
   * link question is shown.
   *
   * @param {!Object} f The form; f.rules.driveCheck is changed in place.
   * @return {!Element} The field container.
   */
  function driveCheckField(f) {
    var rules = f.rules;
    var field = A.field(
      "Google Drive links",
      A.select(rules.driveCheck || "strict", DRIVE_CHECKS, function (v) {
        rules.driveCheck = v;
      }),
    );
    field.hidden = !hasDriveLink(f);
    return field;
  }

  /**
   * Draws whether every submission must use a different Google Drive
   * file or folder link.
   *
   * @param {!Object} f The form; f.rules.uniqueLink is changed in place.
   * @return {!Element} The switch and its help line.
   */
  function uniqueLinkRow(f) {
    var rules = f.rules;
    return h(
      "div",
      { hidden: !hasDriveLink(f) },
      A.check(
        "Each submission must have a different Google Drive link",
        rules.uniqueLink === true,
        function (v) {
          rules.uniqueLink = v;
        },
        { name: "uniqueLink" },
      ),
      h(
        "p",
        { class: "help" },
        "Refuses a Drive link another submission already used, even in a" +
          " different URL format. Cancelled submissions release their link.",
      ),
    );
  }

  /**
   * Draws the rule for Drive folder names.
   *
   * @param {!Object} f The form; f.rules.folderName is changed in place.
   * @return {!Element} The box.
   */
  function folderBox(f) {
    var folder = f.rules.folderName;
    return h(
      "div",
      { class: "subpanel", hidden: !hasFolder(f) },
      h("h3", null, "Drive folder name"),
      h(
        "p",
        { class: "help" },
        "When the Drive check is on, the folder name is read and must look" +
          " like Team_Leader_Name_Project_Name_Subject_Name, for example" +
          " Ahmed_Mohamed_Library_System_Software_Engineering: no spaces," +
          " parts joined by underscores, ending with the subject name." +
          " Students see the rule with an example.",
      ),
      A.check(
        "Folder names must follow Team_Leader_Name_Project_Name_Subject_Name",
        folder.enabled,
        function (v) {
          folder.enabled = v;
        },
      ),
      A.field(
        "Subject name at the end",
        A.text(
          folder.subject || "",
          function (v) {
            folder.subject = Rules.folderPart(v);
          },
          {
            name: "folderSubject",
            dir: "ltr",
            placeholder: "Software_Engineering",
          },
        ),
        "The subject name, not the code. Spaces become underscores. Leave" +
          " empty to accept any subject name.",
      ),
    );
  }

  /**
   * Draws the Drive-specific controls of Limits and checks and returns a
   * refresh hook that hides controls whose Drive link question was turned off.
   *
   * @param {!Object} s The settings page: `f`, `hasDrive`.
   * @return {{check: ?Element, slides: ?Element, uniqueLink: ?Element,
   *     folder: ?Element, refresh: function()}} The nodes and refresh hook.
   */
  function driveLimitControls(s) {
    var f = s.f;
    var check = s.hasDrive ? driveCheckField(f) : null;
    var slides = slidesOnlyRow(f);
    var uniqueLink = s.hasDrive ? uniqueLinkRow(f) : null;
    var hasAnyFolder = (f.fields || []).some(function (x) {
      return x.type === "drive_link" && (!x.kinds || x.kinds.indexOf("folder") !== -1);
    });
    var folder = hasAnyFolder ? folderBox(f) : null;
    /** Hides any Drive control whose question was turned off in Questions. */
    function refresh() {
      var shown = hasDriveLink(f);
      if (check) check.hidden = !shown;
      if (slides) {
        var link = (f.fields || []).find(function (x) {
          return x.type === "drive_link" && x.role === "link";
        });
        slides.hidden = !link || link.enabled === false;
      }
      if (uniqueLink) uniqueLink.hidden = !shown;
      if (folder) folder.hidden = !hasFolder(f);
    }

    return {
      check: check,
      slides: slides,
      uniqueLink: uniqueLink,
      folder: folder,
      refresh: refresh,
    };
  }

  A.hasDriveLink = hasDriveLink;
  A.driveLimitControls = driveLimitControls;
})(window.App);
