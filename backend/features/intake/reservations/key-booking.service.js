/**
 * Booking a slot with the key of a registration: the source form, the
 * answers copied from the registration, and the team behind a key.
 */

var KeyBookingService = (function () {
  var [R, AE, J] = [Rules, ApiError, Json];
  var ROLE_KEYS_ = ["name", "code", "phone", "email", "title"];

  /**
   * Finds the form whose keys open a reservation, or fails.
   * @param {!Object} form The form.
   * @return {!Object} The source form.
   * @throws {ApiError} `key_booking_off` when the form is filled in by hand.
   */
  function requireKeyBookingSource_(form) {
    var source = FormsBooking.keyBookingSource(form);
    if (!source) AE.fail("key_booking_off", "This form is not booked with a key.");
    return source;
  }

  /**
   * Finds the registration a key opens (expired keys still book).
   * @param {!Object} source The registration form.
   * @param {*} key The key.
   * @return {!Object} The registration.
   */
  function registrationByKey_(source, key) {
    return KeysService.findByKey(source, key, true);
  }

  /**
   * Finds the registration question matching a booking question by id or role.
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
   * Copies shared registration answers onto a booking and validates its slot.
   * @param {!Object} form The booking form.
   * @param {!Object} source The registration form.
   * @param {!Object} row The registration.
   * @param {*} slot The slot picked.
   * @return {!Object} The answers.
   */
  function bookingData_(form, source, row, slot) {
    var data = {};
    (form.fields || []).forEach((f) => {
      if (f.enabled === false || f.role === "slot") return;
      var from = sharedField_(source, f);
      var value = from ? row.data[from.id] : undefined;
      if (value !== undefined && value !== "") data[f.id] = J.clone(value);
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
    var slotField = R.fieldByRole(form, "slot");
    var checked = R.validateField(slotField, slot, { form: form });
    if (!checked.ok) {
      var errors = {};
      errors[slotField.id] = { error: checked.error };
      AE.fail("invalid", "Some answers need fixing.", errors);
    }
    data[slotField.id] = checked.value;
    return data;
  }

  /**
   * Keeps saved answers of a booking and replaces only the slot from `typed`.
   * @param {!Object} form The booking form.
   * @param {!Object} saved The saved answers.
   * @param {!Object} typed The answers as sent.
   * @return {!Object} The answers with the new slot.
   */
  function movedBooking_(form, saved, typed) {
    return withSlot_(form, J.clone(saved), typed[R.fieldByRole(form, "slot").id]);
  }

  /**
   * Builds the public team preview shown before booking (names, no contact details).
   * @param {!Object} source The registration form.
   * @param {!Object} row The registration.
   * @return {!Object} The ref, leader, code, title, size and teammates.
   */
  function teamPreview_(source, row) {
    return {
      ref: row.ref,
      leader: String(R.valueByRole(source, row.data, "name") || ""),
      code: String(R.valueByRole(source, row.data, "code") || ""),
      title: String(R.valueByRole(source, row.data, "title") || ""),
      size: R.membersOf(source, row.data).length,
      teammates: R.teammatesOf(source, row.data).map((m) => String(m.name)),
    };
  }

  /**
   * Says whether a booking belongs to a parent registration (`_source.ref` first).
   * @param {!Object} booking The booking row.
   * @param {!Object} source The parent registration form.
   * @param {!Object} reg The parent registration row.
   * @param {?Object} codeField The booking form's code field.
   * @return {boolean} True when the booking belongs to `reg`.
   */
  function bookingMatchesParent_(booking, source, reg, codeField) {
    var d = booking.data;
    var src = d && d._source;
    if (src && src.ref) return src.ref === reg.ref && (!src.form || src.form === source.id);
    if (d && d._manual) return false;
    var regCode = String(R.valueByRole(source, reg.data, "code") || "");
    var rowCode = String((codeField ? d[codeField.id] : "") || booking.code || "");
    return !!(regCode && rowCode === regCode);
  }

  /**
   * Resolves the team preview and existing booking for a registration key.
   * @param {!Object} form The booking form.
   * @param {*} key The registration key.
   * @return {!Object} The team, whether it is booked, its slot and `canMove`.
   */
  function bookingTeam_(form, key) {
    var source = requireKeyBookingSource_(form);
    var row = registrationByKey_(source, key);
    var code = R.fieldByRole(form, "code");
    var booking = ResponsesRepository.readResponses(form).find((r) =>
      bookingMatchesParent_(r, source, row, code),
    );
    var out = { team: teamPreview_(source, row), booked: !!booking };
    if (booking) {
      out.slot = booking.data[R.fieldByRole(form, "slot").id] || null;
      out.canMove = R.editScope(form, true) === "slot";
    }
    return out;
  }

  /**
   * Returns a form's Drive link field by role or type, or null.
   * @param {?Object} form The form.
   * @return {?Object} The Drive link field, or null.
   */
  function linkFieldOf_(form) {
    if (!form) return null;
    return (
      R.fieldByRole(form, "link") ||
      (form.fields || []).find((f) => f.type === "drive_link") ||
      null
    );
  }

  /**
   * Builds the live resolved view of a booking from its parent registration.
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
    var parentLink = parent ? R.safeHttpUrl(parent.link) || R.driveLinkOf(source, pData) : "";
    var ownLink = R.safeHttpUrl(r.link) || R.driveLinkOf(form, rData);
    var link = parent ? (linkFieldOf_(source) ? parentLink : parentLink || ownLink) : ownLink;
    var out = {
      parentRef: parent ? parent.ref : (rData._source && rData._source.ref) || "",
      link: link || "",
      level: String(pData.level || rData.level || ""),
      section: String(pData.section || rData.section || ""),
      team: team,
      members: R.membersOf(team.form, team.data),
      teammates: R.teammatesOf(team.form, team.data),
    };
    ROLE_KEYS_.forEach(
      (role) =>
        (out[role] = String((parent ? R.valueByRole(source, pData, role) : "") || r[role] || "")),
    );
    return out;
  }

  /**
   * Finds the live parent registration matching a booking via `_source.ref`
   * or legacy leader code.
   * @param {!Object} r The booking row.
   * @param {?Object} source Parent registration form.
   * @param {!Object} byRef Parent rows keyed by ref.
   * @param {!Object} byCode Parent rows keyed by leader code.
   * @return {?Object} Matched live parent registration, or null.
   */
  function matchParentRow_(r, source, byRef, byCode) {
    var d = r.data;
    var src = d && d._source;
    var same = !src || !src.form || !source || src.form === source.id;
    if (src && src.ref) return same ? byRef[src.ref] || null : null;
    return d && d._manual ? null : byCode[r.code] || null;
  }

  /**
   * Builds a single-read parent index and live resolver for a reservation form.
   * @param {!Object} form The reservation form.
   * @return {{source: ?Object, matchParent: function(!Object): ?Object,
   *     resolve: function(!Object): !Object}} Index and resolver.
   */
  function bookingIndex_(form) {
    var byRef = Object.create(null);
    var byCode = Object.create(null);
    var source = FormsBooking.keyBookingSource(form);
    if (source) {
      ResponsesRepository.readResponses(source).forEach((r) => {
        if (r.ref && !byRef[r.ref]) byRef[r.ref] = r;
        var code = String(R.valueByRole(source, r.data, "code") || "");
        if (code && !byCode[code]) byCode[code] = r;
      });
    }
    /**
     * Matches one booking row against the indexed parent registrations.
     * @param {!Object} r The booking row.
     * @return {?Object} Matched live parent registration, or null.
     */
    function matchParent(r) {
      return matchParentRow_(r, source, byRef, byCode);
    }
    /**
     * Resolves live parent fields for one booking row.
     * @param {!Object} r The booking row.
     * @return {!Object} Resolved live booking view fields.
     */
    function resolve(r) {
      return resolvedBooking_(form, source, r, matchParent(r));
    }
    return { source: source, matchParent: matchParent, resolve: resolve };
  }

  /**
   * Resolves the live parent team behind each booking.
   * @param {!Object} form The reservation form.
   * @return {function(!Object): !Object} Resolver returning live fields.
   */
  function bookingTeams_(form) {
    return bookingIndex_(form).resolve;
  }

  /**
   * Overlays live parent registration fields onto a booking's public lookup.
   * @param {!Object} form The reservation form.
   * @param {!Object} r The booking response.
   * @param {!Object} submission The base `ResponsesService.publicSubmission`.
   * @return {!Object} Public submission with live parent fields overlaid.
   */
  function publicBooking_(form, r, submission) {
    var behind = bookingTeams_(form)(r);
    var data = Object.assign({}, submission.data);
    ROLE_KEYS_.forEach((role) => {
      var fd = R.fieldByRole(form, role);
      if (fd && fd.enabled !== false && behind[role]) data[fd.id] = behind[role];
    });
    ["level", "section"].forEach((k) => {
      var fd = (form.fields || []).find((f) => f.id === k);
      if (fd && fd.enabled !== false && behind[k]) data[fd.id] = behind[k];
    });
    var lf = linkFieldOf_(form);
    if (lf && lf.enabled !== false && (behind.parentRef || behind.link)) data[lf.id] = behind.link;
    var mf = R.fieldByRole(form, "members");
    if (mf && mf.enabled !== false && behind.parentRef) data[mf.id] = behind.teammates;
    return Object.assign({}, submission, { data: data });
  }

  return {
    bookingIndex: bookingIndex_,
    bookingTeams: bookingTeams_,
    bookingMatchesParent: bookingMatchesParent_,
    resolvedBooking: resolvedBooking_,
    publicBooking: publicBooking_,
    requireKeyBookingSource: requireKeyBookingSource_,
    registrationByKey: registrationByKey_,
    teamPreview: teamPreview_,
    bookingData: bookingData_,
    movedBooking: movedBooking_,
    bookingTeam: bookingTeam_,
  };
})();
