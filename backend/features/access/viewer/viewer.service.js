/**
 * The rows a private link reads: bookings, teams and WhatsApp registrations.
 */

var ViewerService = (function () {
  /** Where a booking on a day the form no longer lists sorts: after all. */
  var UNKNOWN_DAY_ = 999;

  /** The sort weight of one day, larger than the number of times a day has. */
  var DAY_WEIGHT_ = 1000;

  /**
   * Lists the forms a link may see: its own, neither draft nor archived.
   * @param {!Object} client The private link.
   * @return {!Array<!Object>} The forms.
   */
  function viewerForms_(client) {
    return FormsService.listForms().filter(
      (f) =>
        f.status !== FormStatus.DRAFT &&
        f.status !== FormStatus.ARCHIVED &&
        ClientsAccess.clientAllows(client, f),
    );
  }

  /**
   * Reads a form the private link may see.
   * @param {!Object} client The private link.
   * @param {*} slug The slug of the form.
   * @return {!Object} The form.
   * @throws {ApiError} `forbidden`.
   */
  function requireClientForm_(client, slug) {
    var form = FormsService.requireForm(String(slug || ""));
    if (
      !ClientsAccess.clientAllows(client, form) ||
      form.status === FormStatus.DRAFT ||
      form.status === FormStatus.ARCHIVED
    )
      ApiError.fail("forbidden", "You do not have access to this form.");
    return form;
  }

  /**
   * Says whether a reservation form collects a scalar field by role or id.
   * @param {!Object} form The form.
   * @param {string} key Role or field id (`name`, `phone`, `level`, etc.).
   * @return {boolean} True when the field exists and is enabled.
   */
  function fieldEnabled_(form, key) {
    var fd =
      Rules.fieldByRole(form, key) ||
      (form.fields || []).find(function (f) {
        return f.id === key;
      });
    return !!fd && fd.enabled !== false;
  }

  /**
   * Makes the timing and sorting shell of one booking row.
   *
   * @param {!Object} form The form.
   * @param {!Object} r The response.
   * @param {!Array<!Object>} days The days of the form.
   * @return {!Object} The row shell, with `_order` for sorting.
   */
  function reservationRow_(form, r, days) {
    var p = SlotsRules.slotParts(form, r.slot);
    var di = days.indexOf(p.day);
    var day = p.day || { label: p.dayId, date: "", times: [] };
    var ti = p.day ? day.times.indexOf(p.time) : 0;
    var overnight = !!(p.day && Rules.isOvernightSlot(p.day, p.time));
    var effectiveDate = overnight && day.date ? Rules.shiftDate(day.date, 1) : day.date;
    return {
      _order: (di < 0 ? UNKNOWN_DAY_ : di) * DAY_WEIGHT_ + (ti < 0 ? UNKNOWN_DAY_ : ti),
      id: r.id,
      dayId: p.dayId,
      dayLabel: day.label,
      date: day.date,
      effectiveDate: effectiveDate,
      overnight: overnight,
      time: p.time,
    };
  }

  /**
   * Applies live parent registration values and marks onto one viewer booking row.
   * @param {!Object} form The reservation form.
   * @param {!Object} client The private link.
   * @param {{r: !Object, row: !Object}} it The booking and initial row.
   * @param {{teamOf: function(!Object): !Object, includeMembers: boolean,
   *     canReadParent: boolean}} opts Options.
   * @return {!Object} The stripped viewer row.
   */
  function finalizeBookingRow_(form, client, it, opts) {
    var row = it.row;
    var behind = opts.teamOf(it.r);
    var marks = Rules.bookingMarksView(form, behind.team, it.r.mark);
    var hidden = client.hiddenColumns;
    ["name", "code", "phone", "email", "title", "level", "section"].forEach(function (k) {
      row[k] = opts.canReadParent || fieldEnabled_(form, k) ? behind[k] : "";
    });
    row.titleLink =
      opts.canReadParent || fieldEnabled_(form, "title") || fieldEnabled_(form, "link")
        ? behind.link
        : "";
    if (opts.includeMembers) {
      row.members = behind.teammates
        .map((m) => m.name)
        .filter(Boolean)
        .join(", ");
    }
    row.mark = BookingMarksService.linkView(marks, hidden);
    delete row._order;
    if (hidden.indexOf("title") !== -1 || hidden.indexOf("link") !== -1) delete row.titleLink;
    return ViewerRules.stripHidden(row, hidden);
  }

  /**
   * Lists the bookings of a reservation form in day and time order, filtering
   * by mode before resolving parent registrations and marks.
   * @param {!Object} form The form.
   * @param {!Object} client The private link, whose hidden columns are left out.
   * @param {string} mode `today`, `day` or `all`.
   * @param {string} dayId The day to keep when the mode is `day`.
   * @return {!Array<!Object>} The rows.
   */
  function reservationRows_(form, client, mode, dayId) {
    var days = form.slots?.days || [];
    var today = Time.todayIso();
    var hidden = client.hiddenColumns;
    var membersField = Rules.fieldByRole(form, "members");
    var hideMembers = hidden.indexOf("members") !== -1 || hidden.indexOf("name") !== -1;
    var includeMembers = !!membersField && membersField.enabled !== false && !hideMembers;
    var items = ResponsesRepository.readResponses(form)
      .filter((r) => r.slot)
      .map((r) => ({ r: r, row: reservationRow_(form, r, days) }));
    if (mode === "today") {
      items = items.filter(
        (it) =>
          (it.row.date && it.row.date === today) ||
          (it.row.effectiveDate && it.row.effectiveDate === today),
      );
    }
    if (mode === "day") items = items.filter((it) => it.row.dayId === dayId);
    if (!items.length) return [];
    var source = FormsBooking.keyBookingSource(form);
    var opts = {
      teamOf: KeyBookingService.bookingTeams(form),
      includeMembers: includeMembers,
      canReadParent: !!(
        source &&
        source.status !== FormStatus.DRAFT &&
        source.status !== FormStatus.ARCHIVED &&
        ClientsAccess.clientAllows(client, source)
      ),
    };
    items.sort((a, b) => a.row._order - b.row._order);
    return items.map((it) => finalizeBookingRow_(form, client, it, opts));
  }

  /**
   * Lists the warnings about small teams that an instructor sees.
   * @param {!Object} form The form.
   * @param {!Object} client The private link.
   * @return {!Array<!Object>} Active levels, or empty when hidden.
   */
  function viewerSizeAlerts_(form, client) {
    return client.showSizeAlerts ? Rules.sizeAlertLevels(Rules.sizeAlerts(form)) : [];
  }

  /**
   * Lists the teams of a form in number order, each with its members and the
   * columns the link may see.
   * @param {!Object} form The form.
   * @param {!Object} client The private link.
   * @return {!Array<!Object>} One group for each team.
   */
  function teamGroups_(form, client) {
    var alerts = Rules.sizeAlerts(form);
    return TeamNumbers.numberedResponses(form)
      .sort(TeamNumbers.byTeamNumber)
      .map(function (r) {
        var g = {
          id: r.id,
          ref: r.ref,
          number: r.number,
          status: r.status,
          title: r.title,
          link: Rules.safeHttpUrl(r.link),
          members: Rules.membersOf(form, r.data),
        };
        var alert = client.showSizeAlerts ? Rules.sizeAlertOf(alerts, g.members.length) : "";
        if (alert) g.alert = alert;
        if (seesProgress_(form, client)) {
          g.progress = Rules.linkProgress(form, r.progress);
        }
        var hidden = client.hiddenColumns;
        if (hidden.indexOf("title") !== -1) delete g.title;
        if (hidden.indexOf("link") !== -1) delete g.link;
        g.members = g.members.map(function (m) {
          return ViewerRules.stripHidden(
            {
              name: m.name,
              section: m.section,
              code: m.code,
              phone: m.phone,
              leader: m.leader,
            },
            ["name", "section", "code", "phone"].filter(function (k) {
              return hidden.indexOf(k) !== -1;
            }),
          );
        });
        return g;
      });
  }

  /**
   * Whether a link sees the progress of the teams of a form.
   * @param {!Object} form The form.
   * @param {!Object} client The private link.
   * @return {boolean} True when milestones exist and are visible.
   */
  function seesProgress_(form, client) {
    return Rules.progressOn(form) && client.progress !== ProgressAccess.HIDDEN;
  }

  /**
   * Gives the milestones and progress access for a link, or empty.
   * @param {!Object} form The form.
   * @param {!Object} client The private link.
   * @return {!Object} `milestones` and `progressAccess`, or empty.
   */
  function progressOf_(form, client) {
    if (!seesProgress_(form, client)) return {};
    return {
      milestones: Rules.milestonesOf(form),
      progressAccess: client.progress,
    };
  }

  /**
   * Lists the registrations of a WhatsApp form, oldest first.
   * @param {!Object} form The form.
   * @param {!Object} client The private link.
   * @return {!Array<!Object>} The rows, without the hidden columns.
   */
  function whatsappRows_(form, client) {
    return ResponsesRepository.readResponses(form)
      .sort(Time.byCreated)
      .map((r) =>
        ViewerRules.stripHidden(
          {
            id: r.id,
            name: r.name,
            code: r.code,
            phone: r.phone,
            level: r.data.level || "",
            group: r.data.group || "",
            section: r.data.section || "",
            link: Rules.safeHttpUrl(r.link),
            review: r.review,
            status: r.status,
          },
          client.hiddenColumns,
        ),
      );
  }

  /**
   * Sets the status of one review step of a submission and notifies views.
   * @param {!Object} form The form.
   * @param {string} submissionId The id of the submission.
   * @param {string} stepId The review step.
   * @param {string} status Its new status.
   * @throws {ApiError} `submission_not_found`.
   */
  function reviewSubmission_(form, submissionId, stepId, status) {
    Lock.withLock(function () {
      var r = ResponsesRepository.readResponses(form).find((x) => x.id === submissionId);
      if (!r) ApiError.fail("submission_not_found", "That submission does not exist.");
      ResponsesReview.setReviewStep(form, r, stepId, status);
      ResponsesRepository.saveResponse(form, r);
    });
    ResponsesNotify.afterChange(form);
  }

  return {
    viewerForms: viewerForms_,
    requireClientForm: requireClientForm_,
    reviewSubmission: reviewSubmission_,
    reservationRows: reservationRows_,
    teamGroups: teamGroups_,
    progressOf: progressOf_,
    viewerSizeAlerts: viewerSizeAlerts_,
    whatsappRows: whatsappRows_,
  };
})();
