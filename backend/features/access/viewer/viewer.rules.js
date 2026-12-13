/** What a private link may see: the forms, the kind of view and the columns. */

var ViewerRules = (function () {
  /** The columns of each kind of view, as `[id, label]`, in page order. */
  var VIEW_COLUMNS_ = {
    reservation: [
      ["time", "Time"],
      ["name", "Team leader"],
      ["code", "Code"],
      ["phone", "Phone"],
      ["email", "Email"],
      ["title", "Project"],
      ["level", "Level"],
      ["section", "Section"],
      ["members", "Teammates"],
      ["mark", "Mark"],
    ],
    team: [
      ["name", "Name"],
      ["section", "Section"],
      ["code", "Code"],
      ["phone", "Phone"],
      ["title", "Project or task"],
      ["link", "Link"],
    ],
    whatsapp: [
      ["name", "Name"],
      ["code", "Code"],
      ["phone", "Phone"],
      ["level", "Level"],
      ["group", "Group"],
      ["section", "Section"],
      ["link", "Timetable"],
      ["review", "Review"],
    ],
  };

  /**
   * Names the kind of view a form gets on the instructor page.
   *
   * @param {!Object} form The form.
   * @return {string} `reservation`, `whatsapp` or `team`.
   */
  function viewKind_(form) {
    return form.type === FormType.RESERVATION
      ? "reservation"
      : form.type === FormType.WHATSAPP_REGISTRATION
        ? "whatsapp"
        : "team";
  }

  /**
   * Makes what the instructor page shows about a form.
   *
   * @param {!Object} form The form.
   * @return {!Object} Its slug, title, type and public details.
   */
  function viewFormMetadata_(form) {
    var metadata = {
      slug: form.slug,
      title: form.title,
      type: form.type,
      category: FormMetadata.category(form.category),
    };
    Object.assign(metadata, FormMetadata.public(form));
    return metadata;
  }

  /**
   * Lists the columns of a form's view that a link may see.
   *
   * @param {!Object} client The private link.
   * @param {!Object} form The form.
   * @return {!Array<{id: string, label: string}>} The columns.
   */
  function visibleColumns_(client, form) {
    var hidden = client.hiddenColumns;
    var mf = Rules.fieldByRole(form, "members");
    var hasEnabledMembers = !!mf && mf.enabled !== false;
    var hideMembers = hidden.indexOf("members") !== -1 || hidden.indexOf("name") !== -1;
    var showMarks = Rules.marksOn(form);
    return VIEW_COLUMNS_[viewKind_(form)]
      .filter(function (c) {
        if (c[0] === "members") return hasEnabledMembers && !hideMembers;
        if (c[0] === "mark") return showMarks && hidden.indexOf("mark") === -1;
        return hidden.indexOf(c[0]) === -1;
      })
      .map(function (c) {
        return { id: c[0], label: c[1] };
      });
  }

  /**
   * Resolves the requested reservation mode, handling `"auto"` by picking
   * `"today"` when today matches a scheduled day (including overnight spillover
   * from yesterday) and `"all"` otherwise.
   *
   * @param {!Object} req The request body.
   * @param {string} kind The view kind (`reservation`, `team` or `whatsapp`).
   * @param {!Object} form The form.
   * @param {string} today Today's date as `yyyy-MM-dd`.
   * @return {string} One of `today`, `day` or `all`.
   */
  function resolveMode_(req, kind, form, today) {
    if (req.mode === "today" || req.mode === "day") return req.mode;
    if (req.mode === "auto" && kind === "reservation") {
      var slots = form.slots || {};
      var hasToday = (slots.days || []).some(function (d) {
        if (d.date === today) return true;
        if (!d.date || Rules.shiftDate(d.date, 1) !== today) return false;
        return (d.times || []).some(function (tm) {
          return Rules.isOvernightSlot(d, tm);
        });
      });
      return hasToday ? "today" : "all";
    }
    return "all";
  }

  /**
   * Deletes the hidden keys of a row.
   *
   * @param {!Object} obj The row, changed in place.
   * @param {!Array<string>} hidden The keys to delete.
   * @return {!Object} The same row.
   */
  function stripHidden_(obj, hidden) {
    hidden.forEach(function (k) {
      delete obj[k];
    });
    return obj;
  }

  return {
    resolveMode: resolveMode_,
    viewFormMetadata: viewFormMetadata_,
    viewKind: viewKind_,
    visibleColumns: visibleColumns_,
    stripHidden: stripHidden_,
  };
})();
