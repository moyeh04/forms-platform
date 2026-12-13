/**
 * Booking a slot with the key of a registration: the source form, the
 * answers copied from the registration, and the team behind a key.
 */

var KeyBookingService = (function () {
  /**
   * Finds the form whose keys open a reservation, or fails.
   * @param {!Object} form The form.
   * @return {!Object} The source form.
   * @throws {ApiError} `key_booking_off` when the form is filled in by hand.
   */
  function requireKeyBookingSource_(form) {
    var source = FormsBooking.keyBookingSource(form);
    if (!source) ApiError.fail("key_booking_off", "This form is not booked with a key.");
    return source;
  }

  /**
   * Finds the registration a key opens. A registration key stays valid for
   * booking after it has expired for editing.
   * @param {!Object} source The registration form.
   * @param {*} key The key.
   * @return {!Object} The registration.
   */
  function registrationByKey_(source, key) {
    return KeysService.findByKey(source, key, true);
  }

  /**
   * Finds the question of the registration form matching a booking question
   * by id+type or role+type.
   * @param {!Object} source The registration form.
   * @param {!Object} f The booking question.
   * @return {?Object} The question, or null.
   */
  function sharedField_(source, f) {
    var fields = source.fields || [];
    var byId = fields.find((s) => s.id === f.id && s.type === f.type);
    var byRole = f.role ? fields.find((s) => s.role === f.role && s.type === f.type) : null;
    return byId || byRole || null;
  }

  /**
   * Makes the answers of a booking: every question the two forms share is
   * copied from the registration. Only the slot is new.
   * @param {!Object} form The booking form.
   * @param {!Object} source The registration form.
   * @param {!Object} row The registration.
   * @param {*} slot The slot the student picked.
   * @return {!Object} The answers.
   */
  function bookingData_(form, source, row, slot) {
    var data = {};
    (form.fields || []).forEach(function (f) {
      if (f.enabled === false || f.role === "slot") return;
      var from = sharedField_(source, f);
      var value = from ? row.data[from.id] : undefined;
      if (value !== undefined && value !== "") data[f.id] = Json.clone(value);
    });
    return withSlot_(form, data, slot);
  }

  /**
   * Adds the slot the student picked, checked against the timetable.
   * @param {!Object} form The booking form.
   * @param {!Object} data The answers, changed in place.
   * @param {*} slot The slot.
   * @return {!Object} The same answers.
   * @throws {ApiError} `invalid` when the slot is not right.
   */
  function withSlot_(form, data, slot) {
    var slotField = Rules.fieldByRole(form, "slot");
    var checked = Rules.validateField(slotField, slot, { form: form });
    var errors = {};
    if (!checked.ok) {
      errors[slotField.id] = { error: checked.error };
      ApiError.fail("invalid", "Some answers need fixing.", errors);
    }
    data[slotField.id] = checked.value;
    return data;
  }

  /**
   * Gives the saved answers of a booking with the slot from `typed`;
   * anything else that was typed is ignored.
   * @param {!Object} form The booking form.
   * @param {!Object} saved The saved answers.
   * @param {!Object} typed The answers as sent.
   * @return {!Object} The answers with the new slot.
   */
  function movedBooking_(form, saved, typed) {
    return withSlot_(form, Json.clone(saved), typed[Rules.fieldByRole(form, "slot").id]);
  }

  /**
   * Gives what the student sees before booking, to confirm the key is
   * theirs: names, no contact details.
   * @param {!Object} source The registration form.
   * @param {!Object} row The registration.
   * @return {!Object} The ref, leader, code, title, size and teammates.
   */
  function teamPreview_(source, row) {
    var members = Rules.membersOf(source, row.data);
    return {
      ref: row.ref,
      leader: String(Rules.valueByRole(source, row.data, "name") || ""),
      code: String(Rules.valueByRole(source, row.data, "code") || ""),
      title: String(Rules.valueByRole(source, row.data, "title") || ""),
      size: members.length,
      teammates: Rules.teammatesOf(source, row.data).map((m) => String(m.name)),
    };
  }

  /**
   * Says whether a booking belongs to a parent registration, matching first
   * by stored `data._source.ref` and falling back to leader code on legacy rows.
   * @param {!Object} booking The booking row.
   * @param {!Object} source The parent registration form.
   * @param {!Object} reg The parent registration row.
   * @param {?Object} codeField The booking form's code field.
   * @return {boolean} True when the booking belongs to `reg`.
   */
  function bookingMatchesParent_(booking, source, reg, codeField) {
    var src = booking.data?._source;
    if (src?.ref) {
      return src.ref === reg.ref && (!src.form || src.form === source.id);
    }
    if (booking.data?._manual) return false;
    var regCode = String(Rules.valueByRole(source, reg.data, "code") || "");
    var rowCode = String((codeField ? booking.data[codeField.id] : "") || booking.code || "");
    return !!(regCode && rowCode === regCode);
  }

  /**
   * Says what the student sees after typing a registration key: the team,
   * and its booking when it has one (matched by `_source.ref`, surviving
   * leader handovers).
   * @param {!Object} form The booking form.
   * @param {*} key The registration key.
   * @return {!Object} The team, whether it is booked, and its slot and
   *     whether it may move.
   */
  function bookingTeam_(form, key) {
    var source = requireKeyBookingSource_(form);
    var row = registrationByKey_(source, key);
    var code = Rules.fieldByRole(form, "code");
    var booking = ResponsesRepository.readResponses(form).find(function (r) {
      return bookingMatchesParent_(r, source, row, code);
    });
    var out = { team: teamPreview_(source, row), booked: !!booking };
    // The team's own time, so the page can show it beside the way to change it.
    if (booking) {
      out.slot = booking.data[Rules.fieldByRole(form, "slot").id] || null;
      out.canMove = Rules.editScope(form, true) === "slot";
    }
    return out;
  }

  /**
   * Reads one role field from the live parent registration, falling back to
   * the booking row's own stored value.
   * @param {?Object} source The parent registration form, or null.
   * @param {?Object} parent The matched parent registration, or null.
   * @param {!Object} r The booking row.
   * @param {string} role Role key (`name`, `code`, `phone`, `email`, `title`).
   * @return {string} The resolved text value.
   */
  function pickRole_(source, parent, r, role) {
    var live = parent ? Rules.valueByRole(source, parent.data, role) : "";
    return String(live || r[role] || "");
  }

  /**
   * Says whether a form defines a Drive link field by role or type.
   * @param {?Object} form The form.
   * @return {?Object} The Drive link field, or null.
   */
  function linkFieldOf_(form) {
    if (!form) return null;
    return (
      Rules.fieldByRole(form, "link") ||
      (form.fields || []).find((f) => f.type === "drive_link") ||
      null
    );
  }

  /**
   * Builds the live resolved view of a booking from its parent registration
   * (when present) and its own answers as fallback.
   * @param {!Object} form The reservation form.
   * @param {?Object} source The parent registration form, or null.
   * @param {!Object} r The booking row.
   * @param {?Object} parent The matched live parent registration, or null.
   * @return {!Object} Live leader, contact, project, link, and team members.
   */
  function resolvedBooking_(form, source, r, parent) {
    var pData = parent ? parent.data : {};
    var rData = r.data || {};
    var team = parent ? { form: source, data: pData } : { form: form, data: rData };
    var parentLink = parent
      ? Rules.safeHttpUrl(parent.link) || Rules.driveLinkOf(source, pData)
      : "";
    var ownLink = Rules.safeHttpUrl(r.link) || Rules.driveLinkOf(form, rData);
    var link = parent ? (linkFieldOf_(source) ? parentLink : parentLink || ownLink) : ownLink;
    var out = {
      parentRef: parent ? parent.ref : (rData._source && rData._source.ref) || "",
      link: link || "",
      level: String(pData.level || rData.level || ""),
      section: String(pData.section || rData.section || ""),
      team: team,
      members: Rules.membersOf(team.form, team.data),
      teammates: Rules.teammatesOf(team.form, team.data),
    };
    ["name", "code", "phone", "email", "title"].forEach((role) => {
      out[role] = pickRole_(source, parent, r, role);
    });
    return out;
  }

  /**
   * Resolves the live parent team behind each booking via `data._source.ref`
   * (falling back to leader code only on legacy non-manual rows).
   * @param {!Object} form The reservation form.
   * @return {function(!Object): !Object} Resolver returning live fields,
   *     Drive link, parentRef, team, members, and teammates.
   */
  function bookingTeams_(form) {
    var byRef = Object.create(null);
    var byCode = Object.create(null);
    var source = FormsBooking.keyBookingSource(form);
    if (source) {
      ResponsesRepository.readResponses(source).forEach(function (r) {
        if (r.ref && !byRef[r.ref]) byRef[r.ref] = r;
        var code = String(Rules.valueByRole(source, r.data, "code") || "");
        if (code && !byCode[code]) byCode[code] = r;
      });
    }
    return function (r) {
      var src = r.data?._source;
      var same = !src?.form || !source || src.form === source.id;
      var parent = src?.ref
        ? same
          ? byRef[src.ref]
          : null
        : r.data?._manual
          ? null
          : byCode[r.code];
      return resolvedBooking_(form, source, r, parent || null);
    };
  }

  /**
   * Overlays live parent registration fields onto a booking's public lookup
   * payload so students see current leader, title, link, and teammates.
   * @param {!Object} form The reservation form.
   * @param {!Object} r The booking response.
   * @param {!Object} submission The base `ResponsesService.publicSubmission`.
   * @return {!Object} Public submission with live parent fields overlaid.
   */
  function publicBooking_(form, r, submission) {
    var behind = bookingTeams_(form)(r);
    var data = Object.assign({}, submission.data);
    ["name", "code", "phone", "email", "title"].forEach(function (role) {
      var fd = Rules.fieldByRole(form, role);
      if (fd && fd.enabled !== false && behind[role]) data[fd.id] = behind[role];
    });
    ["level", "section"].forEach(function (k) {
      var fd = (form.fields || []).find((f) => f.id === k);
      if (fd && fd.enabled !== false && behind[k]) data[fd.id] = behind[k];
    });
    var lf = linkFieldOf_(form);
    if (lf && lf.enabled !== false && (behind.parentRef || behind.link)) data[lf.id] = behind.link;
    var mf = Rules.fieldByRole(form, "members");
    if (mf && mf.enabled !== false && behind.parentRef) data[mf.id] = behind.teammates;
    return Object.assign({}, submission, { data: data });
  }

  return {
    bookingTeams: bookingTeams_,
    publicBooking: publicBooking_,
    requireKeyBookingSource: requireKeyBookingSource_,
    registrationByKey: registrationByKey_,
    teamPreview: teamPreview_,
    bookingData: bookingData_,
    movedBooking: movedBooking_,
    bookingTeam: bookingTeam_,
  };
})();
