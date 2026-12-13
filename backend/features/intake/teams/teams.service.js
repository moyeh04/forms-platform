/** Which forms gather teams, and the teams as blocks of members. */

var TeamsService = (function () {
  /**
   * Lists the teams of a form in number order, each with its members.
   *
   * @param {!Object} form The form.
   * @return {!Array<!Object>} One block for each live team.
   */
  function teamBlocks_(form) {
    return TeamNumbers.numberedResponses(form)
      .sort(TeamNumbers.byTeamNumber)
      .map(function (r) {
        return {
          number: r.number,
          ref: r.ref,
          title: r.title,
          link: r.link,
          created: r.created,
          response: r,
          members: Rules.membersOf(form, r.data),
        };
      });
  }

  /**
   * Names what the fourth column of a team list holds.
   *
   * @param {!Object} form The form.
   * @return {string} "Task" or "Project".
   */
  function teamThing_(form) {
    return form.type === FormType.TASK_SUBMISSION ? "Task" : "Project";
  }

  /**
   * Records or clears a small-team size exception on one live submission and
   * notifies sheet views after lock release.
   *
   * @param {!Object} form The form.
   * @param {*} submissionId The submission id.
   * @param {boolean} accepted True to accept the small team, false to undo.
   * @param {string} actor Who approved (`"admin"` or client link name).
   * @return {{sizeAccepted: ?{by: string, at: string}}} Updated acceptance state.
   * @throws {ApiError} `submission_not_found`.
   */
  function acceptSmallTeam_(form, submissionId, accepted, actor) {
    var id = String(submissionId || "");
    var sizeAccepted = Lock.withLock(() => {
      var r = ResponsesRepository.readResponses(form).find((x) => x.id === id);
      if (!r) ApiError.fail("submission_not_found", "That submission does not exist.");
      r.data = r.data || {};
      if (accepted) {
        var alert = Rules.sizeAlertOf(Rules.sizeAlerts(form), Rules.membersOf(form, r.data).length);
        if (!alert) ApiError.fail("invalid", "This team does not have a small-team alert.");
        r.data._sizeAccepted = { by: String(actor || "admin"), at: Time.nowIso() };
      } else {
        delete r.data._sizeAccepted;
      }
      ResponsesRepository.saveResponse(form, r);
      return Rules.readSizeAccepted(r.data);
    });
    ResponsesNotify.afterChange(form);
    return { sizeAccepted: sizeAccepted };
  }

  return {
    teamBlocks: teamBlocks_,
    teamThing: teamThing_,
    acceptSmallTeam: acceptSmallTeam_,
  };
})();
