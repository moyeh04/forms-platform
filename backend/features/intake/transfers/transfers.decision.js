/**
 * The answer to a transfer request: a rejection, or an approval that moves
 * the member, hands over the lead when the leader moves, and closes the
 * other requests for the same student.
 */

var TransfersDecision = (function () {
  /**
   * Finds a waiting request.
   * @param {!Array<!Object>} all Every request.
   * @param {*} id The id of the request.
   * @param {string} fromId The team a leader answers for; empty for the admin.
   * @return {!Object} The request.
   * @throws {ApiError} `transfer_gone` when it is not waiting.
   */
  function requirePending_(all, id, fromId) {
    var t = all.find((x) => x.id === String(id) && x.status === "pending");
    if (!t || (fromId && t.fromId !== fromId)) {
      ApiError.fail("transfer_gone", "This request was already answered.");
    }
    return t;
  }

  /**
   * Finds the team that asked, closing the request when it is gone.
   * @param {!Object} form The form.
   * @param {!Array<!Object>} rows The live registrations.
   * @param {!Object} t The request.
   * @return {!Object} The team.
   * @throws {ApiError} `transfer_gone` when the team no longer exists.
   */
  function requireAsker_(form, rows, t) {
    var to = rows.find((r) => r.id === t.toId);
    if (!to) {
      t.status = "closed";
      TransfersRepository.saveTransfer(form, t);
      ApiError.fail("transfer_gone", "The team that asked no longer exists.");
    }
    return to;
  }

  /**
   * Finds the holding team named by `t.fromId`, closing the transfer when that
   * team is gone or no longer holds the requested student.
   * @param {!Object} form The form.
   * @param {!Array<!Object>} rows The live registrations.
   * @param {!Object} t The request.
   * @return {!Object} The source team still holding `t.code`.
   * @throws {ApiError} `transfer_gone` when the source no longer holds them.
   */
  function requireHolder_(form, rows, t) {
    var from = rows.find((r) => r.id === t.fromId);
    if (!from || from.id === t.toId || !holds_(form, from, t)) {
      t.status = "closed";
      TransfersRepository.saveTransfer(form, t);
      ApiError.fail("transfer_gone", "That team no longer holds this student.");
    }
    return from;
  }

  /**
   * Says whether a team (leader or teammates) already holds the student.
   * @param {!Object} form The form.
   * @param {!Object} team The team registration.
   * @param {!Object} t The request.
   * @return {boolean} True when the student is already in the team.
   */
  function holds_(form, team, t) {
    return Rules.membersOf(form, team.data).some((m) => String(m.code) === t.code);
  }

  /**
   * Refuses a request when the team that asked is full.
   * @param {!Object} form The form.
   * @param {!Object} to The team that asked.
   * @param {!Array<!Object>} toList The members of the team that asked.
   * @param {!Object} t The request.
   * @throws {ApiError} `transfer_full` when there is no room.
   */
  function checkRoom_(form, to, toList, t) {
    var mf = Rules.fieldByRole(form, "members");
    var most = mf.max == null ? Rules.teamSizeRange(form).max - 1 : mf.max;
    if (!holds_(form, to, t) && toList.length >= most) {
      ApiError.fail("transfer_full", "The team that asked is full now.");
    }
  }

  /**
   * Saves a team after its members changed.
   * @param {!Object} form The form.
   * @param {!Object} r The registration.
   */
  function saveTeam_(form, r) {
    TransfersMembers.setTeamSize(form, r.data);
    ResponsesService.applyDerived(form, r);
    ResponsesRepository.saveResponse(form, r);
  }

  /**
   * Cancels a team whose lone leader is moving, only when the admin
   * explicitly confirmed cancelling that exact source team.
   * @param {!Object} form The form.
   * @param {!Array<!Object>} rows The live registrations before cancellation.
   * @param {!Object} r The registration the student leaves.
   * @param {!Object} ctx `{transfer, answer}`.
   * @return {{ref: string, email: string, changedChildren: !Array<!Object>}}
   *     Cancelled ref, former email, and modified child booking forms.
   * @throws {ApiError} `transfer_leader` or `transfer_empty_confirm`.
   */
  function cancelLoneTeam_(form, rows, r, ctx) {
    var t = ctx.transfer;
    var answer = ctx.answer;
    if (answer.by !== "admin" || r.id !== t.fromId) {
      ApiError.fail("transfer_leader", "This student leads a team alone and cannot be moved.");
    }
    if (!answer.cancelEmpty || answer.next) {
      ApiError.fail(
        "transfer_empty_confirm",
        "Nobody is left in " + r.ref + ". Confirm cancelling that team to move its leader.",
      );
    }
    var email = String(Rules.valueByRole(form, r.data, "email") || "");
    var parentKey = r.keySeal ? KeysService.unsealKey(form, r.id, r.keySeal) : "";
    if (parentKey && r.keyHash && KeysService.keyHash(form, parentKey) !== r.keyHash) {
      parentKey = "";
    }
    var sharedCode = !!r.code && rows.some((x) => x.id !== r.id && x.code === r.code);
    r.deleted = true;
    r.keyHash = "";
    r.keySeal = "";
    ResponsesRepository.saveResponse(form, r);
    TransfersService.closeTransfersOf(form, r.id, t.id);
    var changedChildren = KeyBookingSeries.cancelChildBookings(form, r, {
      parentKey: parentKey,
      sharedCode: sharedCode,
    });
    return { ref: r.ref, email: email, changedChildren: changedChildren };
  }

  /**
   * Removes the student from the verified source team `from` (`t.fromId`).
   * @param {!Object} form The form.
   * @param {!Array<!Object>} rows The live registrations.
   * @param {!Object} from The verified holding team (`t.fromId`).
   * @param {!Object} ctx `{transfer, answer}`.
   * @return {{underMin: boolean, handed: boolean, cancelled: string,
   *     cancelledEmail: string, changedChildren: !Array<!Object>}} Outcome.
   */
  function takeFromSource_(form, rows, from, ctx) {
    var t = ctx.transfer;
    var mf = Rules.fieldByRole(form, "members");
    var codeId = TransfersMembers.codeId(form);
    var min = Rules.teamSizeRange(form).min;
    var out = {
      underMin: false,
      handed: false,
      cancelled: "",
      cancelledEmail: "",
      changedChildren: [],
    };
    var mine = Rules.membersOf(form, from.data).find((m) => String(m.code) === t.code);
    if (!mine) return out;
    if (mine.leader && !TransfersMembers.listOf(form, from.data).length) {
      var gone = cancelLoneTeam_(form, rows, from, ctx);
      out.cancelled = gone.ref;
      out.cancelledEmail = gone.email;
      out.changedChildren = gone.changedChildren;
      return out;
    }
    if (mine.leader) {
      TransfersMembers.handOver(form, from.data, ctx.answer.next);
      out.handed = true;
    } else {
      from.data[mf.id] = (from.data[mf.id] || []).filter((m) => String(m[codeId]) !== t.code);
    }
    out.underMin = from.data[mf.id].length + 1 < min;
    saveTeam_(form, from);
    return out;
  }

  /**
   * Closes the other waiting requests for the same student, who has moved.
   * @param {!Object} form The form.
   * @param {!Array<!Object>} all Every request.
   * @param {!Object} t The approved request.
   */
  function closeOthers_(form, all, t) {
    all.forEach(function (x) {
      if (x.id !== t.id && x.status === "pending" && x.code === t.code) {
        x.status = "closed";
        TransfersRepository.saveTransfer(form, x);
      }
    });
  }

  /**
   * Moves the student of a request to the team that asked.
   * @param {!Object} form The form.
   * @param {!Array<!Object>} all Every request.
   * @param {!Object} t The request.
   * @param {!Object} answer The answer: `by`, `cancelEmpty`, and `next`.
   * @return {{transfer: !Object, underMin: boolean, handed: boolean,
   *     cancelled: string, cancelledEmail: string,
   *     changedChildren: !Array<!Object>}} Outcome of the move.
   */
  function approve_(form, all, t, answer) {
    var rows = ResponsesRepository.readResponses(form);
    var to = requireAsker_(form, rows, t);
    var from = requireHolder_(form, rows, t);
    var toList = TransfersMembers.listOf(form, to.data);
    checkRoom_(form, to, toList, t);
    TeamNumbers.keepTeamNumbers(form, rows);
    var moved = takeFromSource_(form, rows, from, { transfer: t, answer: answer });
    if (moved.cancelled) {
      to = requireAsker_(form, ResponsesRepository.readResponses(form), t);
      toList = TransfersMembers.listOf(form, to.data);
    }
    if (!holds_(form, to, t)) {
      to.data[Rules.fieldByRole(form, "members").id] = toList.concat([t.member]);
      saveTeam_(form, to);
    }
    t.status = "approved";
    t.decidedBy = answer.by;
    TransfersRepository.saveTransfer(form, t);
    var freshTransfers = moved.cancelled ? TransfersRepository.readTransfers(form) : all;
    closeOthers_(form, freshTransfers, t);
    return {
      transfer: t,
      underMin: moved.underMin,
      handed: moved.handed,
      cancelled: moved.cancelled,
      cancelledEmail: moved.cancelledEmail,
      changedChildren: moved.changedChildren,
    };
  }

  /**
   * Answers a request. A leader may answer only a request for a member of
   * their own team. Only the admin may move a leader who is alone, which
   * cancels that team when `cancelEmpty` is explicitly confirmed.
   * @param {!Object} form The form as it validates.
   * @param {*} id The id of the request.
   * @param {{approve: boolean, by: string, fromId: string,
   *     keyHash: (string|undefined), next: *,
   *     cancelEmpty: (boolean|undefined)}} answer Decision parameters.
   * @return {{transfer: !Object, underMin: boolean, handed: boolean,
   *     cancelled: (string|undefined), cancelledEmail: (string|undefined),
   *     changedChildren: (!Array<!Object>|undefined)}} Outcome of the answer.
   * @throws {ApiError} `bad_key`, `transfer_gone`, `transfer_full`,
   *     `transfer_empty_confirm`, or a hand-over error.
   */
  function decide(form, id, answer) {
    if (answer.by === "leader") {
      var owner = ResponsesRepository.readResponses(form).find(
        (r) => r.id === answer.fromId && answer.keyHash && r.keyHash === answer.keyHash,
      );
      if (!owner) ApiError.fail("bad_key", "That key is not right.");
    }
    var all = TransfersRepository.readTransfers(form);
    var t = requirePending_(all, id, answer.fromId);
    if (answer.approve) return approve_(form, all, t, answer);
    t.status = "rejected";
    t.decidedBy = answer.by;
    return {
      transfer: TransfersRepository.saveTransfer(form, t),
      underMin: false,
      handed: false,
      changedChildren: [],
    };
  }

  /**
   * Answers a transfer request under `Lock.withLock`, then notifies views
   * (including affected child booking sheets) and sends emails outside lock.
   * @param {!Object} form The form.
   * @param {*} id The transfer id.
   * @param {!Object} answer Decision parameters.
   * @return {!Object} Decision outcome.
   */
  function decideLocked(form, id, answer) {
    var out = Lock.withLock(() => decide(form, id, answer));
    ResponsesNotify.afterChange(form);
    var notified = Object.create(null);
    (out.changedChildren || []).forEach(function (child) {
      notified[child.id] = true;
      ResponsesNotify.afterChange(child);
    });
    if (out.transfer?.status === "approved") ResponsesNotify.afterSourceChange(form, notified);
    TransfersMail.mailDecision(form, out);
    return out;
  }

  return { decide, decideLocked };
})();
