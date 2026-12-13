/**
 * Admin key-booking operations: live parent overlay, zero-extra-RPC unbooked
 * parent teams projection, and lock-atomic `admin.bookings.bookForTeam`.
 */

var KeyBookingAdmin = (function () {
  var [R, AE] = [Rules, ApiError];
  var ROLE_KEYS_ = ["name", "code", "phone", "email", "title"];

  /**
   * Copies live parent registration values onto a booking's admin view so
   * handovers, title edits, and Drive link updates appear everywhere.
   *
   * @param {!Object} form The reservation form.
   * @param {!Object} view The booking view, updated in place.
   * @param {!Object} behind Resolved parent data from `KeyBookingService`.
   * @param {boolean} noMembers True when the reservation hides teammates.
   */
  function overlayBooking_(form, view, behind, noMembers) {
    var data = Object.assign({}, view.data);
    ROLE_KEYS_.forEach((role) => {
      if (!behind[role]) return;
      view[role] = behind[role];
      var fd = R.fieldByRole(form, role);
      if (fd) data[fd.id] = behind[role];
    });
    if (behind.level && data.level !== undefined) data.level = behind.level;
    if (behind.section && data.section !== undefined) data.section = behind.section;
    var lf =
      R.fieldByRole(form, "link") || (form.fields || []).find((f) => f.type === "drive_link");
    if (lf && (behind.parentRef || behind.link)) data[lf.id] = behind.link;
    view.link = behind.link;
    if (behind.parentRef) view.parentRef = behind.parentRef;
    view.teamMembers = behind.members;
    view.marks = R.bookingMarksView(form, behind.team, view.mark);
    if (noMembers) {
      data.members = [];
      view.members = "";
    } else if (behind.parentRef) {
      data.members = behind.teammates;
      view.members = behind.teammates.map((m) => m.name + " (" + m.code + ")").join("; ");
    }
    view.data = data;
  }

  /**
   * Formats one live unbooked parent registration with full contact details.
   *
   * @param {!Object} source Parent registration form.
   * @param {!Object} p Live parent registration row.
   * @return {!Object} Unbooked parent team summary.
   */
  function unbookedEntry_(source, p) {
    var d = p.data || {};
    var out = {
      id: p.id,
      ref: p.ref,
      number: p.number || 0,
      section: String(d.section || ""),
      level: String(d.level || ""),
      link: R.safeHttpUrl(p.link) || R.driveLinkOf(source, d) || "",
      members: R.membersOf(source, d),
    };
    ROLE_KEYS_.forEach((k) => (out[k] = String(R.valueByRole(source, d, k) || p[k] || "")));
    return out;
  }

  /**
   * Lists live parent teams that hold no active booking on the reservation,
   * reusing the memoized parent responses with zero extra Sheets RPCs.
   *
   * @param {!Object} source Parent registration form.
   * @param {!Object<string, boolean>} matchedRefs Parent refs already booked.
   * @return {!Array<!Object>} Unbooked teams in team-number or created order.
   */
  function unbookedTeams_(source, matchedRefs) {
    var tn = TeamNumbers;
    var order = R.isTeamForm(source) ? tn.byTeamNumber : Time.byCreated;
    return tn
      .numberedResponses(source)
      .filter((p) => p.ref && !matchedRefs[p.ref])
      .sort(order)
      .map((p) => unbookedEntry_(source, p));
  }

  /**
   * Unseals a parent registration's edit key when sealed and verified.
   *
   * @param {!Object} source Parent registration form.
   * @param {!Object} p Parent registration row.
   * @return {string} Plain edit key, or '' when unavailable.
   */
  function parentKeyOf_(source, p) {
    var ks = KeysService;
    var key = p.keySeal ? ks.unsealKey(source, p.id, p.keySeal) : "";
    return key && p.keyHash && ks.keyHash(source, key) === p.keyHash ? key : "";
  }

  /**
   * Checks booking limits for an admin team booking, mapping duplicate to already_booked.
   *
   * @param {!Object} form Reservation form.
   * @param {!Object} data Booking answers with `_source`.
   * @param {!Array<!Object>} live Live bookings on `form`.
   */
  function checkLimits_(form, data, live) {
    try {
      ResponsesRules.checkLimits(form, data, live, { selfId: null, keyBooking: true });
    } catch (e) {
      if (e.code === "duplicate") AE.fail("already_booked", "That team already has a booking.");
      throw e;
    }
  }

  /**
   * Creates a live-pointer (`data._source`) booking inside `Lock.withLock`.
   *
   * @param {!Object} form Reservation form.
   * @param {string} parentRef Parent registration ref.
   * @param {*} slot Requested `{day, time}` slot.
   * @return {{form: !Object, r: !Object, view: !Object, k: !Object, behind: !Object}} Saved record.
   */
  function saveTeamBooking_(form, parentRef, slot) {
    if (!parentRef) AE.fail("parent_not_found", "That team registration does not exist.");
    var [rr, rs, ks, kb] = [ResponsesRepository, ResponsesService, KeysService, KeyBookingService];
    return Lock.withLock(function () {
      var cur = TemplateFields.normalizeReservationMembers(FormsRepository.requireForm(form.id));
      var source = kb.requireKeyBookingSource(cur);
      var parent = rr.readResponses(source).find((p) => p.ref === parentRef);
      if (!parent) AE.fail("parent_not_found", "That team registration does not exist.");
      var live = rr.readResponses(cur);
      var codeFd = R.fieldByRole(cur, "code");
      var taken =
        KeyBookingSeries.hasSourceBooking(live, { form: source.id, ref: parent.ref }) ||
        live.some((b) => kb.bookingMatchesParent(b, source, parent, codeFd));
      if (taken) AE.fail("already_booked", "That team already has a booking.");
      var data = kb.bookingData(cur, source, parent, slot);
      data._source = { form: source.id, ref: parent.ref };
      checkLimits_(cur, data, live);
      var pKey = parentKeyOf_(source, parent);
      var k = pKey ? ks.bookingKey(cur, live, pKey) : ks.issueKey(cur, live);
      var id = Crypto.uuid();
      var r = rs.applyDerived(cur, {
        id: id,
        ref: rs.nextRef(cur),
        created: Time.nowIso(),
        status: SubmissionStatus.NEW,
        review: ResponsesReview.defaultReview(cur),
        data: data,
        keyHash: k.hash,
        keyExpires: ks.keyExpiry(cur),
        deleted: false,
        keySeal: ks.sealKey(cur, id, k.key),
      });
      rr.saveResponse(cur, r);
      var mf = R.fieldByRole(cur, "members");
      var behind = kb.resolvedBooking(cur, source, r, parent);
      var view = rs.adminView(r);
      overlayBooking_(cur, view, behind, !(mf && mf.enabled !== false));
      return { form: cur, r: r, view: view, k: k, behind: behind };
    });
  }

  /**
   * Books a timetable slot on behalf of an unbooked parent team using a live
   * `data._source` pointer, optionally emailing the team leader.
   *
   * @param {!Object} form Reservation form.
   * @param {!Object} req Request with `parentRef`, `slot`, and optional `sendEmail`.
   * @return {{submission: !Object, ref: string, emailed: boolean}} Created booking.
   */
  function bookForTeam_(form, req) {
    var rn = ResponsesNotify;
    var saved = saveTeamBooking_(form, String(req.parentRef || "").trim(), req.slot);
    var cur = saved.form;
    var emailed = false;
    if (req.sendEmail) {
      var mailForm = Object.assign({}, cur, {
        notifications: { confirmEmail: true, alertEmail: "" },
      });
      var mailData = Object.assign({}, saved.r.data);
      var ef = R.fieldByRole(cur, "email");
      if (ef && saved.behind.email) mailData[ef.id] = saved.behind.email;
      emailed = rn.sendConfirmation(
        mailForm,
        {
          ref: saved.r.ref,
          key: cur.editKey && cur.editKey.enabled ? saved.k.key : "",
          keyExpires: saved.r.keyExpires,
        },
        mailData,
      );
    }
    rn.afterChange(cur);
    return { submission: saved.view, ref: saved.r.ref, emailed: emailed };
  }

  return {
    overlayBooking: overlayBooking_,
    unbookedTeams: unbookedTeams_,
    bookForTeam: bookForTeam_,
  };
})();
