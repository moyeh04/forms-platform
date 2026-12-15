/**
 * Whether a form takes submissions, and the limits on how many and how big.
 */

var ResponsesRules = (function () {
  var [R, AE] = [Rules, ApiError];
  /**
   * Refuses a form that does not take submissions now.
   *
   * @param {!Object} form The form.
   * @throws {ApiError} `form_<state>` when the form is not open.
   */
  function assertAcceptingSubmissions_(form) {
    var state = R.formState(form);
    if (state !== "open") {
      AE.fail("form_" + state, "This form is not accepting submissions.", { state: state });
    }
  }

  /**
   * Says whether a task is locked. A task is handed in by its deadline: once
   * the form stops taking answers, a key still opens the task but can no
   * longer change or cancel it. Opening the form again lifts the lock.
   *
   * @param {!Object} form The form.
   * @return {boolean} True for a task form that is not open.
   */
  function taskLocked_(form) {
    return form.type === FormType.TASK_SUBMISSION && R.formState(form) !== "open";
  }

  /**
   * Refuses a change to a locked task.
   *
   * @param {!Object} form The form.
   * @throws {ApiError} `deadline_passed`.
   */
  function assertTaskOpen_(form) {
    if (taskLocked_(form)) {
      AE.fail("deadline_passed", "The deadline has passed, so this task can no longer be changed.");
    }
  }

  /**
   * Refuses a new submission to a full form.
   *
   * @param {!Object} rules The rules of the form.
   * @param {!Array<!Object>} others The other submissions.
   * @param {string=} selfId The id of the submission being edited.
   * @throws {ApiError} `form_full`.
   */
  function checkFull_(rules, others, selfId) {
    if (rules.maxSubmissions && !selfId && others.length >= rules.maxSubmissions) {
      AE.fail("form_full", "This form is full.");
    }
  }

  /**
   * Refuses a value of the unique field another submission has.
   *
   * @param {!Object} rules The rules of the form.
   * @param {!Object} data The answers.
   * @param {!Array<!Object>} others The other submissions.
   * @throws {ApiError} `duplicate`.
   */
  function checkUnique_(rules, data, others) {
    var field = rules.uniqueBy;
    if (!field || !data[field]) return;
    others.forEach((r) => {
      if (String(r.data[field]) === String(data[field])) {
        AE.fail("duplicate", "This code is already registered. Use your key to edit it.", {
          field: field,
        });
      }
    });
  }

  /**
   * Refuses a team with someone who is in another team of the form.
   *
   * @param {!Object} form The form.
   * @param {!Object} data The answers.
   * @param {!Array<!Object>} others The other submissions.
   * @throws {ApiError} `duplicate_member`, with the codes found twice.
   */
  function checkMembers_(form, data, others) {
    var mine = {};
    var clash = [];
    R.membersOf(form, data).forEach((m) => {
      if (m.code) mine[m.code] = true;
    });
    others.forEach((r) => {
      R.membersOf(form, r.data).forEach((m) => {
        if (m.code && mine[m.code]) clash.push(m.code);
      });
    });
    if (clash.length) {
      AE.fail("duplicate_member", "Someone on this team is already registered in another team.", {
        codes: clash,
      });
    }
  }

  /**
   * Gives the canonical key of a Google Drive link: its Drive file or folder
   * id when parsed, or the trimmed link text.
   *
   * @param {*} raw The link value.
   * @return {string} The canonical key, or an empty string when absent.
   */
  function driveLinkKey_(raw) {
    var trimmed = String(raw == null ? "" : raw).trim();
    if (!trimmed) return "";
    var parsed = R.parseDriveLink(trimmed);
    return parsed.ok ? parsed.id : trimmed;
  }

  /**
   * Refuses a Drive link whose file or folder id another live submission
   * already used in the same question.
   *
   * @param {!Object} form The form.
   * @param {!Object} data The answers.
   * @param {!Array<!Object>} others The other submissions.
   * @throws {ApiError} `duplicate_link`, with the `field` that clashed.
   */
  function checkUniqueLinks_(form, data, others) {
    (form.fields || []).forEach((f) => {
      if (f.type !== "drive_link" || f.enabled === false) return;
      var wanted = driveLinkKey_(data[f.id]);
      if (!wanted) return;
      others.forEach((r) => {
        if (driveLinkKey_(r.data[f.id]) === wanted) {
          AE.fail("duplicate_link", "This Google Drive link is already submitted.", {
            field: f.id,
          });
        }
      });
    });
  }

  /**
   * Refuses a slot whose day is over or whose time has started, unless it
   * is the slot the booking already holds, so an old booking can still be
   * edited.
   *
   * @param {!Object} form The form.
   * @param {string} key The slot picked, as `day|time`.
   * @param {!Object} pick The slot picked, as `{day, time}`.
   * @param {string} own The slot the booking holds now, or ''.
   * @throws {ApiError} `slot_past`.
   */
  function checkPast_(form, key, pick, own) {
    if (key === own) return;
    var days = (form.slots && form.slots.days) || [];
    var day = days.find((d) => d.id === pick.day);
    var now = { date: Time.todayIso(), time: Time.clockNow() };
    if (day && R.isPastSlot(day, pick.time, now)) {
      AE.fail("slot_past", "That time is over. Pick another.", { slot: key });
    }
  }

  /**
   * Refuses a slot on a day that is over, a slot the timetable no longer
   * has, or one with no room left. A booking that stays on the slot it
   * holds takes no new place, so it is not counted against the room: a
   * limit lowered below the bookings, or a slot removed from the
   * timetable, never stops a holder, or the admin, from saving that
   * booking. The answers were checked against the form read before the
   * lock, so a slot removed while the request waited is refused here.
   *
   * @param {!Object} form The form.
   * @param {!Object} data The answers.
   * @param {!Array<!Object>} others The other submissions.
   * @param {string} own The slot the booking holds now, or ''.
   * @throws {ApiError} `slot_past` or `slot_taken`.
   */
  function checkSlot_(form, data, others, own) {
    var slotField = R.fieldByRole(form, "slot");
    if (!slotField || !data[slotField.id]) return;
    var key = R.slotKey(data[slotField.id].day, data[slotField.id].time);
    checkPast_(form, key, data[slotField.id], own);
    if (key === own) return;
    if (!R.validateSlot(slotField, data[slotField.id], { form: form }).ok) {
      AE.fail("slot_past", "That time is over. Pick another.", { slot: key });
    }
    var counts = {};
    others.forEach((r) => {
      if (r.slot) counts[r.slot] = (counts[r.slot] || 0) + 1;
    });
    if (!R.slotRoom(form, counts, key)) {
      AE.fail("slot_taken", "That slot was just taken. Pick another.", { slot: key });
    }
  }

  /**
   * Checks a submission against the limits of its form: how many, unique
   * values, members in one team only, unique Drive links, and room in its
   * slot.
   *
   * @param {!Object} form The form.
   * @param {!Object} data The answers.
   * @param {!Array<!Object>} rows The saved submissions.
   * @param {(string|?Object)=} selfOrOpts Submission id being edited, or
   *     `{selfId, keyBooking}` options.
   * @throws {ApiError} When a limit is broken.
   */
  function checkLimits_(form, data, rows, selfOrOpts) {
    var opts = typeof selfOrOpts === "object" && selfOrOpts ? selfOrOpts : { selfId: selfOrOpts };
    var selfId = opts.selfId || null;
    var others = rows.filter((r) => r.id !== selfId);
    var rules = form.rules || {};
    checkFull_(rules, others, selfId);
    var uniqueOthers = opts.keyBooking
      ? others.filter((r) => {
          var d = r.data;
          return !(d && ((d._source && d._source.ref) || d._manual));
        })
      : others;
    checkUnique_(rules, data, uniqueOthers);
    if (rules.uniqueBy && rules.uniqueAcrossForm) checkMembers_(form, data, others);
    if (rules.uniqueLink) checkUniqueLinks_(form, data, others);
    var self = rows.find((r) => r.id === selfId);
    checkSlot_(form, data, others, (self && self.slot) || "");
  }

  return {
    assertAcceptingSubmissions: assertAcceptingSubmissions_,
    taskLocked: taskLocked_,
    assertTaskOpen: assertTaskOpen_,
    checkLimits: checkLimits_,
  };
})();
