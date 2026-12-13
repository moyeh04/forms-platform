/**
 * The answer to a transfer request: a rejection, or an approval that moves
 * the member, hands over the lead when the leader moves, and closes the
 * other requests for the same student.
 */

var TransfersDecision = (function () {
  /**
   * Finds a waiting request.
   *
   * @param {!Array<!Object>} all Every request.
   * @param {*} id The id of the request.
   * @param {string} fromId The team a leader answers for; empty for the
   *     admin, who may answer any request.
   * @return {!Object} The request.
   * @throws {ApiError} `transfer_gone` when it is not waiting.
   */
  function requirePending_(all, id, fromId) {
    var t = all.find(function (x) {
      return x.id === String(id) && x.status === "pending";
    });
    if (!t || (fromId && t.fromId !== fromId)) {
      ApiError.fail("transfer_gone", "This request was already answered.");
    }
    return t;
  }

  /**
   * Finds the team that asked, closing the request when it is gone.
   *
   * @param {!Object} form The form.
   * @param {!Array<!Object>} rows The live registrations.
   * @param {!Object} t The request.
   * @return {!Object} The team.
   * @throws {ApiError} `transfer_gone` when the team no longer exists.
   */
  function requireAsker_(form, rows, t) {
    var to = rows.find(function (r) {
      return r.id === t.toId;
    });
    if (!to) {
      t.status = "closed";
      TransfersRepository.saveTransfer(form, t);
      ApiError.fail("transfer_gone", "The team that asked no longer exists.");
    }
    return to;
  }

  /**
   * Says whether a team (leader or teammates) already holds the student of a
   * request.
   *
   * @param {!Object} form The form.
   * @param {!Object} team The team registration.
   * @param {!Object} t The request.
   * @return {boolean} True when the student is already in the team.
   */
  function holds_(form, team, t) {
    return Rules.membersOf(form, team.data).some(function (m) {
      return String(m.code) === t.code;
    });
  }

  /**
   * Refuses a request when the team that asked is full.
   *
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
   *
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
   *
   * @param {!Object} form The form.
   * @param {!Object} r The registration the student leaves.
   * @param {!Object} t The transfer request.
   * @param {!Object} answer The answer, with `by`, `cancelEmpty`, and `next`.
   * @return {{ref: string, email: string}} Cancelled ref and former email.
   * @throws {ApiError} `transfer_leader` or `transfer_empty_confirm`.
   */
  function cancelLoneTeam_(form, r, t, answer) {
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
    r.deleted = true;
    r.keyHash = "";
    r.keySeal = "";
    ResponsesRepository.saveResponse(form, r);
    TransfersService.closeTransfersOf(form, r.id, t.id);
    KeyBookingSeries.cancelChildBookings(form, r);
    return { ref: r.ref, email: email };
  }

  /**
   * Takes the student out of every team but the one that asked. A team the
   * admin empties by moving its only member is cancelled only on explicit
   * confirmation.
   *
   * @param {!Object} form The form.
   * @param {!Array<!Object>} rows The live registrations.
   * @param {!Object} t The request.
   * @param {!Object} answer The answer, with `by`, `cancelEmpty`, and `next`.
   * @return {{underMin: boolean, handed: boolean, cancelled: string,
   *     cancelledEmail: string}} Outcome flags and cancelled team info.
   */
  function takeFromOthers_(form, rows, t, answer) {
    var mf = Rules.fieldByRole(form, "members");
    var codeId = TransfersMembers.codeId(form);
    var min = Rules.teamSizeRange(form).min;
    var out = { underMin: false, handed: false, cancelled: "", cancelledEmail: "" };
    rows.forEach(function (r) {
      if (r.id === t.toId) return;
      var mine = Rules.membersOf(form, r.data).find((m) => m.code === t.code);
      if (!mine) return;
      if (mine.leader && !TransfersMembers.listOf(form, r.data).length) {
        var gone = cancelLoneTeam_(form, r, t, answer);
        out.cancelled = gone.ref;
        out.cancelledEmail = gone.email;
        return;
      }
      if (mine.leader) {
        TransfersMembers.handOver(form, r.data, answer.next);
        out.handed = true;
      } else {
        r.data[mf.id] = (r.data[mf.id] || []).filter((m) => String(m[codeId]) !== t.code);
      }
      TransfersMembers.setTeamSize(form, r.data);
      out.underMin = out.underMin || r.data[mf.id].length + 1 < min;
      ResponsesService.applyDerived(form, r);
      ResponsesRepository.saveResponse(form, r);
    });
    return out;
  }

  /**
   * Closes the other waiting requests for the same student, who has moved.
   *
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
   *
   * @param {!Object} form The form.
   * @param {!Array<!Object>} all Every request.
   * @param {!Object} t The request.
   * @param {!Object} answer The answer: `by`, `cancelEmpty`, and `next`.
   * @return {{transfer: !Object, underMin: boolean, handed: boolean,
   *     cancelled: string, cancelledEmail: string}} Outcome of the move.
   */
  function approve_(form, all, t, answer) {
    var rows = ResponsesRepository.readResponses(form);
    var to = requireAsker_(form, rows, t);
    var toList = TransfersMembers.listOf(form, to.data);
    checkRoom_(form, to, toList, t);
    TeamNumbers.keepTeamNumbers(form, rows);
    var moved = takeFromOthers_(form, rows, t, answer);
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
    };
  }

  /**
   * Answers a request. A leader may answer only a request for a member of
   * their own team. Only the admin may move a leader who is alone, which
   * cancels that team.
   *
   * @param {!Object} form The form as it validates.
   * @param {*} id The id of the request.
   * @param {{approve: boolean, by: string, fromId: string,
   *     keyHash: (string|undefined), next: *}} answer Whether it is approved;
   *     `leader` or `admin`; the team a leader answers for, empty for the
   *     admin; the verified key hash for leader decisions; and
   *     `{leader, email}`, who leads the team after a leader that moves.
   * @return {{transfer: !Object, underMin: boolean, handed: boolean}} The
   *     request, whether a team is under its smallest size, and whether a
   *     leader moved.
   * @throws {ApiError} `bad_key`, `transfer_gone`, `transfer_full` or a
   *     hand-over error.
   */
  function decide(form, id, answer) {
    if (answer.by === "leader") {
      var owner = ResponsesRepository.readResponses(form).find(function (r) {
        return r.id === answer.fromId && answer.keyHash && r.keyHash === answer.keyHash;
      });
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
    };
  }

  /**
   * Answers a transfer request under `Lock.withLock`, then notifies views
   * and sends transfer decision emails outside the lock.
   *
   * @param {!Object} form The form.
   * @param {*} id The transfer id.
   * @param {!Object} answer Decision parameters.
   * @return {!Object} Decision outcome.
   */
  function decideLocked(form, id, answer) {
    var out = Lock.withLock(function () {
      return decide(form, id, answer);
    });
    ResponsesNotify.afterChange(form);
    TransfersMail.mailDecision(form, out);
    return out;
  }

  return { decide, decideLocked };
})();
