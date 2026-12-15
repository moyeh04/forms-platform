/**
 * Submissions: checking the answers, saving a new one, changing and
 * cancelling one, and what the student sees of it.
 */

var SubmissionsService = (function () {
  var [R, AE] = [Rules, ApiError];
  /**
   * Says whether a task is locked. A task is handed in by its deadline: once
   * the form stops taking answers, a key still opens the task but can no
   * longer change or cancel it. Opening the form again lifts the lock.
   * @param {!Object} form The form.
   * @return {boolean} True for a task form that is not open.
   */
  function taskLocked_(form) {
    return form.type === FormType.TASK_SUBMISSION && R.formState(form) !== "open";
  }

  /**
   * Refuses a change to a locked task.
   * @param {!Object} form The form.
   * @throws {ApiError} `deadline_passed`.
   */
  function assertTaskOpen_(form) {
    if (taskLocked_(form)) {
      AE.fail("deadline_passed", "The deadline has passed, so this task can no longer be changed.");
    }
  }

  /**
   * Gives what a key may change. A booking that may be cancelled may also
   * move to another time, since cancelling and booking again does the same.
   * A booking made with a team's key holds that team's answers, so only its
   * slot ever changes.
   * @param {!Object} form The form.
   * @return {string} `all`, `slot`, or an empty string for nothing.
   */
  function editScope_(form) {
    return R.editScope(form, !!FormsBooking.keyBookingSource(form));
  }

  /**
   * Validates answers and their Drive links.
   * @param {!Object} vform The form as it validates.
   * @param {?Object} answers The answers as sent.
   * @return {!Object} The cleaned answers.
   * @throws {ApiError} `invalid` with the error of each answer.
   */
  function checkedAnswers_(vform, answers) {
    var v = R.validateSubmission(vform, answers || {});
    if (!v.ok) AE.fail("invalid", "Some answers need fixing.", v.errors);
    DriveLinks.checkDriveFields(vform, v.data);
    return v.data;
  }

  /**
   * Makes the answers of a booking made with a registration key: they come
   * from the registration the key opens, and the student only picks the slot.
   * @param {!Object} vform The booking form as it validates.
   * @param {!Object} source The registration form the key belongs to.
   * @param {*} sourceKey The registration key.
   * @param {?Object} answers The answers as sent, for the slot.
   * @return {!Object} The answers, with `_source` naming the registration.
   */
  function keyBookingAnswers_(vform, source, sourceKey, answers) {
    var kb = KeyBookingService;
    var registration = kb.registrationByKey(source, sourceKey);
    var slotField = R.fieldByRole(vform, "slot");
    var data = kb.bookingData(vform, source, registration, answers && answers[slotField.id]);
    data._source = { form: source.id, ref: registration.ref };
    return data;
  }

  /**
   * Checks the limits of a new submission. A key booking that repeats a
   * team is told the team has a booking already.
   * @param {!Object} vform The form as it validates.
   * @param {!Object} data The answers.
   * @param {!Array<!Object>} live The live submissions.
   * @param {boolean} keyBooking True for a booking made with a key.
   * @throws {ApiError} When a limit is broken.
   */
  function checkNewLimits_(vform, data, live, keyBooking) {
    var msg = "Your team already has a booking. Open it with your key to change its time.";
    if (keyBooking && KeyBookingSeries.hasSourceBooking(live, data._source)) {
      AE.fail("already_booked", msg);
    }
    try {
      ResponsesRules.checkLimits(vform, data, live, { selfId: null, keyBooking: keyBooking });
    } catch (e) {
      if (keyBooking && e.code === "duplicate") AE.fail("already_booked", msg);
      throw e;
    }
  }

  /**
   * Makes a new submission with its key.
   * @param {!Object} form The form.
   * @param {!Object} vform The form as it validates.
   * @param {!Object} data The answers.
   * @param {{key: string, hash: string}} k The key and its hash.
   * @return {!Object} The submission, not saved yet.
   */
  function newResponse_(form, vform, data, k) {
    var [rs, ks] = [ResponsesService, KeysService];
    var id = Crypto.uuid();
    return rs.applyDerived(vform, {
      id: id,
      ref: rs.nextRef(form),
      created: Time.nowIso(),
      status: SubmissionStatus.NEW,
      review: ResponsesReview.defaultReview(form),
      data: data,
      keyHash: k.hash,
      keyExpires: ks.keyExpiry(form),
      deleted: false,
      keySeal: ks.sealKey(form, id, k.key),
    });
  }

  /**
   * Saves a new submission under the lock. Members that another team holds
   * are asked for, not saved with this team.
   *
   * @param {!Object} form The form.
   * @param {!Object} vform The form as it validates.
   * @param {!Object} rawData The answers.
   * @param {{source: ?Object, sourceKey: *, transfer: *}} how The form a
   *     key booking comes from, its key, and the members asked for.
   * @return {!Object} The id, ref, key, key end and asked transfers.
   */
  function addSubmission_(form, vform, rawData, how) {
    var [rr, ks, ts] = [ResponsesRepository, KeysService, TransfersService];
    return Lock.withLock(function () {
      var f = FormsPublic.formsInLock(form, vform);
      var data = how.source
        ? keyBookingAnswers_(f.vform, how.source, how.sourceKey, rawData)
        : f.form.type === FormType.RESERVATION
          ? Object.assign({}, rawData, { _manual: true })
          : rawData;
      var live = rr.readResponses(f.form);
      var wants = how.source
        ? []
        : ts.takeOutTransfers(f.vform, data, live, { selfId: null, asked: how.transfer });
      checkNewLimits_(f.vform, data, live, !!how.source);
      var k = how.source ? ks.bookingKey(f.vform, live, how.sourceKey) : ks.issueKey(f.vform, live);
      var r = newResponse_(f.form, f.vform, data, k);
      live.push(r);
      TeamNumbers.keepTeamNumbers(f.form, live);
      rr.saveResponse(f.form, r);
      return {
        id: r.id,
        ref: r.ref,
        key: f.form.editKey.enabled ? k.key : "",
        keyExpires: r.keyExpires,
        savedData: data,
        asked: ts.recordTransfers(f.form, r, wants),
      };
    });
  }

  /**
   * Saves new answers to a submission a student opened with a key.
   *
   * @param {!Object} form The form.
   * @param {!Object} vform The form as it validates.
   * @param {string} id The id of the submission.
   * @param {{data: !Object, transfer: *, keyHash: (string|undefined)}} change
   *     The new answers, the members asked for, and the verified key hash.
   * @return {!Array<!Object>} The transfers it asked for.
   * @throws {ApiError} `bad_key` when the submission or key is gone.
   */
  function editSubmission_(form, vform, id, change) {
    var [rr, ts] = [ResponsesRepository, TransfersService];
    var data = Object.assign({}, change.data);
    return Lock.withLock(function () {
      var f = FormsPublic.formsInLock(form, vform);
      var live = rr.readResponses(f.form);
      var current = live.find((r) => r.id === id);
      if (!current || !change.keyHash || current.keyHash !== change.keyHash) {
        AE.fail("bad_key", "That key is not right.");
      }
      var cd = current.data;
      if (cd && cd._source && !data._source) data._source = cd._source;
      if (cd && cd._manual && !data._source) data._manual = true;
      var wants = ts.takeOutTransfers(f.vform, data, live, {
        selfId: current.id,
        asked: change.transfer,
      });
      if (
        cd &&
        cd._sizeAccepted &&
        R.membersOf(f.vform, data).length >= R.membersOf(f.vform, cd).length
      ) {
        data._sizeAccepted = cd._sizeAccepted;
      } else {
        delete data._sizeAccepted;
      }
      var keyBooking = !!(
        (data._source && data._source.ref) ||
        FormsBooking.keyBookingSource(f.form)
      );
      ResponsesRules.checkLimits(f.vform, data, live, {
        selfId: current.id,
        keyBooking: keyBooking,
      });
      current.data = data;
      ResponsesService.applyDerived(f.vform, current);
      rr.saveResponse(f.form, current);
      ts.closeUnheldFrom(f.form, current);
      return ts.recordTransfers(f.form, current, wants);
    });
  }

  /**
   * Finishes a save that asked for members of other teams: emails their
   * leaders, and adds the saved answers, which no longer hold those members.
   *
   * @param {!Object} form The form.
   * @param {!Object} result The answer of the save, with `asked`.
   * @param {!Object} data The saved answers.
   * @return {!Object} The answer, without `asked`, with the transfers.
   */
  function transferResult_(form, result, data) {
    var asked = result.asked || [];
    delete result.asked;
    if (!asked.length) return result;
    asked.forEach(function (t) {
      TransfersMail.mailTransfer(form, t, "asked");
    });
    var contact = TransfersView.leaderContacts(form);
    result.data = data;
    result.transfers = asked.map(function (t) {
      return Object.assign(
        { code: t.code, name: t.member.name || "", team: t.fromRef },
        contact(t.fromId),
      );
    });
    return result;
  }

  /**
   * Cancels a live registration inside `Lock.withLock` and cascades to any
   * child key-bookings, returning modified child forms to notify after unlock.
   *
   * @param {!Object} form The form.
   * @param {string} id The id of the registration.
   * @param {string=} keyHash Optional verified key hash to re-check in lock.
   * @param {string=} skipTransferId Optional transfer id left open to approve.
   * @return {?{row: !Object, changedChildren: !Array<!Object>}} Result or null.
   */
  function cancelResponse_(form, id, keyHash, skipTransferId) {
    var [rr, ks] = [ResponsesRepository, KeysService];
    var rows = rr.readResponses(form);
    var r = rows.find((x) => x.id === id);
    if (!r || (keyHash !== undefined && (!keyHash || r.keyHash !== keyHash))) return null;
    var parentKey = r.keySeal ? ks.unsealKey(form, r.id, r.keySeal) : "";
    if (parentKey && r.keyHash && ks.keyHash(form, parentKey) !== r.keyHash) parentKey = "";
    var sharedCode = !!r.code && rows.some((x) => x.id !== r.id && x.code === r.code);
    TeamNumbers.keepTeamNumbers(form, rows);
    r.deleted = true;
    r.keyHash = "";
    r.keySeal = "";
    rr.saveResponse(form, r);
    TransfersService.closeTransfersOf(form, r.id, skipTransferId);
    var changedChildren = KeyBookingSeries.cancelChildBookings(form, r, {
      parentKey: parentKey,
      sharedCode: sharedCode,
    });
    return { row: r, changedChildren: changedChildren };
  }

  /**
   * Cancels a live registration under the lock.
   *
   * @param {!Object} form The form.
   * @param {string} id The id of the registration.
   * @param {string=} keyHash Optional verified key hash to re-check in lock.
   * @return {?{row: !Object, changedChildren: !Array<!Object>}} Cancelled info.
   */
  function cancelSubmission_(form, id, keyHash) {
    return Lock.withLock(function () {
      return cancelResponse_(form, id, keyHash);
    });
  }

  return {
    taskLocked: taskLocked_,
    assertTaskOpen: assertTaskOpen_,
    editScope: editScope_,
    checkedAnswers: checkedAnswers_,
    keyBookingAnswers: keyBookingAnswers_,
    addSubmission: addSubmission_,
    editSubmission: editSubmission_,
    transferResult: transferResult_,
    cancelResponse: cancelResponse_,
    cancelSubmission: cancelSubmission_,
  };
})();
