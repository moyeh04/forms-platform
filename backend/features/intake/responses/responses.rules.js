/**
 * Whether a form takes submissions, and the limits on how many and how big.
 */

var ResponsesRules = (function () {
  /**
   * Refuses a form that does not take submissions now.
   *
   * @param {!Object} form The form.
   * @throws {ApiError} `form_<state>` when the form is not open.
   */
  function assertAcceptingSubmissions_(form) {
    var state = Rules.formState(form);
    if (state !== "open")
      ApiError.fail("form_" + state, "This form is not accepting submissions.", {
        state: state,
      });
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
    if (rules.maxSubmissions && !selfId && others.length >= rules.maxSubmissions)
      ApiError.fail("form_full", "This form is full.");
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
    others.forEach(function (r) {
      if (String(r.data[field]) === String(data[field]))
        ApiError.fail("duplicate", "This code is already registered. Use your key to edit it.", {
          field: field,
        });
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
    Rules.membersOf(form, data).forEach(function (m) {
      if (m.code) mine[m.code] = true;
    });
    others.forEach(function (r) {
      Rules.membersOf(form, r.data).forEach(function (m) {
        if (m.code && mine[m.code]) clash.push(m.code);
      });
    });
    if (clash.length)
      ApiError.fail(
        "duplicate_member",
        "Someone on this team is already registered in another team.",
        { codes: clash },
      );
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
    var parsed = Rules.parseDriveLink(trimmed);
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
    (form.fields || []).forEach(function (f) {
      if (f.type !== "drive_link" || f.enabled === false) return;
      var wanted = driveLinkKey_(data[f.id]);
      if (!wanted) return;
      others.forEach(function (r) {
        if (driveLinkKey_(r.data[f.id]) === wanted) {
          ApiError.fail("duplicate_link", "This Google Drive link is already submitted.", {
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
    var day = (form.slots?.days || []).find(function (d) {
      return d.id === pick.day;
    });
    var now = { date: Time.todayIso(), time: Time.clockNow() };
    if (day && Rules.isPastSlot(day, pick.time, now))
      ApiError.fail("slot_past", "That time is over. Pick another.", {
        slot: key,
      });
  }

  /**
   * Refuses a slot on a day that is over or with no room left.
   *
   * @param {!Object} form The form.
   * @param {!Object} data The answers.
   * @param {!Array<!Object>} others The other submissions.
   * @param {string} own The slot the booking holds now, or ''.
   * @throws {ApiError} `slot_past` or `slot_taken`.
   */
  function checkSlot_(form, data, others, own) {
    var slotField = Rules.fieldByRole(form, "slot");
    if (!slotField || !data[slotField.id]) return;
    var key = Rules.slotKey(data[slotField.id].day, data[slotField.id].time);
    checkPast_(form, key, data[slotField.id], own);
    var counts = {};
    others.forEach(function (r) {
      if (r.slot) counts[r.slot] = (counts[r.slot] || 0) + 1;
    });
    if (!Rules.slotRoom(form, counts, key))
      ApiError.fail("slot_taken", "That slot was just taken. Pick another.", {
        slot: key,
      });
  }

  /**
   * Checks a submission against the limits of its form: how many, unique
   * values, members in one team only, unique Drive links, and room in its
   * slot.
   *
   * @param {!Object} form The form.
   * @param {!Object} data The answers.
   * @param {!Array<!Object>} rows The saved submissions.
   * @param {string=} selfId The id of the submission being edited.
   * @throws {ApiError} When a limit is broken.
   */
  function checkLimits_(form, data, rows, selfId) {
    var others = rows.filter(function (r) {
      return r.id !== selfId;
    });
    var rules = form.rules || {};
    checkFull_(rules, others, selfId);
    checkUnique_(rules, data, others);
    if (rules.uniqueBy && rules.uniqueAcrossForm) checkMembers_(form, data, others);
    if (rules.uniqueLink) checkUniqueLinks_(form, data, others);
    var self = rows.find(function (r) {
      return r.id === selfId;
    });
    checkSlot_(form, data, others, self?.slot || "");
  }

  /**
   * Computes non-PII admin summary counters (`teamSizes`, `teammateCounts`,
   * `progressMarks`) in a single pass over live responses.
   *
   * @param {!Object} form The form.
   * @param {?Object} sizeField The `team_size` field, or null.
   * @param {?Object} membersField The reservation `members` field, or null.
   * @param {boolean} trackProgress True for team registration forms.
   * @return {!Object} Non-PII integer bucket maps for the form editor.
   */
  function countFormStats_(form, sizeField, membersField, trackProgress) {
    var rows = ResponsesRepository.readResponses(form);
    var out = {};
    var sizes = sizeField ? {} : null;
    var mates = membersField ? {} : null;
    var marks = trackProgress ? [] : null;
    rows.forEach(function (r) {
      if (sizes) {
        var n = parseInt(r.data[sizeField.id], 10) || 0;
        sizes[n] = (sizes[n] || 0) + 1;
      }
      if (mates) {
        var list = r.data[membersField.id];
        var m = Array.isArray(list) ? list.length : 0;
        mates[m] = (mates[m] || 0) + 1;
      }
      if (marks) marks.push(r.progress);
    });
    if (sizes) out.teamSizes = sizes;
    if (mates) out.teammateCounts = mates;
    if (marks) out.progressMarks = Rules.markCounts(marks);
    return out;
  }

  /**
   * Reads non-PII admin summary counters for `admin.forms.get`, serving from
   * revision-guarded `SheetCache` when unlocked and live Sheets inside locks.
   *
   * @param {!Object} form The form.
   * @return {!Object} Zero or more of `teamSizes`, `teammateCounts`,
   *     and `progressMarks`.
   */
  function formStats_(form) {
    var sizeField = Rules.fieldByRole(form, "team_size");
    var membersField =
      form.type === FormType.RESERVATION ? Rules.fieldByRole(form, "members") : null;
    var trackProgress = form.type === FormType.TEAM_REGISTRATION;
    if (!sizeField && !membersField && !trackProgress) return {};
    return RequestMemo.getTable(ResponsesRepository.STATS_MEMO_PREFIX + form.sheetId, function () {
      var cacheable = !Lock.isLocked() && !!form.id;
      var key = cacheable ? Constants.CACHE.SC_STATS_PREFIX + form.id : "";
      var rev = cacheable ? SheetCache.readRevision(Constants.PROPS.REV_STATS) : "";
      if (cacheable) {
        var cached = SheetCache.getVersioned(key, rev);
        if (cached) return cached;
      }
      var stats = countFormStats_(form, sizeField, membersField, trackProgress);
      if (cacheable) SheetCache.putVersioned(key, Constants.PROPS.REV_STATS, rev, stats);
      return stats;
    });
  }

  return {
    formStats: formStats_,
    assertAcceptingSubmissions: assertAcceptingSubmissions_,
    checkLimits: checkLimits_,
  };
})();
