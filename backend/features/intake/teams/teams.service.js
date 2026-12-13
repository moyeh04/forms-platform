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

  return {
    teamBlocks: teamBlocks_,
    teamThing: teamThing_,
  };
})();
