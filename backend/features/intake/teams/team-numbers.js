/**
 * The teams of a team or task form, numbered, each with its members (leader
 * first). The sheet view, the printed list, the dashboard, the instructor
 * page and the download all read the numbers from here, so they always
 * agree.
 *
 * A team keeps its number for good: it is stored in the `number` column of
 * its row, also after the team is cancelled, so the teams after it do not
 * move up. Teams registered before the column existed get the numbers they
 * had, in the order they registered.
 */

var TeamNumbers = (function () {
  /**
   * Gives each live row without a number the next one, in the order they
   * registered.
   *
   * @param {!Array<!Object>} rows The responses of the form.
   * @param {number=} baseTop The highest stored number across all rows.
   * @return {!Array<!Object>} The rows it numbered.
   */
  function numberTeams_(rows, baseTop) {
    var top = baseTop || 0;
    rows.forEach(function (r) {
      top = Math.max(top, r.number || 0);
    });
    return rows
      .filter(function (r) {
        return !r.deleted && !r.number;
      })
      .sort(SheetViewsBuilder.byCreated)
      .map(function (r) {
        r.number = ++top;
        return r;
      });
  }

  /**
   * Reads the responses of a form with their team numbers, whether or not
   * the numbers are stored yet.
   *
   * @param {!Object} form The form.
   * @param {boolean=} includeDeleted True to keep cancelled teams.
   * @return {!Array<!Object>} The responses.
   */
  function numberedResponses_(form, includeDeleted) {
    var rows = ResponsesRepository.readResponses(form, includeDeleted);
    if (TeamsService.isTeamForm(form)) {
      var top = includeDeleted ? 0 : ResponsesRepository.maxTeamNumber(form);
      numberTeams_(rows, top);
    }
    return rows;
  }

  /**
   * Numbers the rows that have none and stores the numbers of those already
   * in the sheet, in one write of the column. Call it inside Lock.withLock
   * before a team is added or cancelled.
   *
   * @param {!Object} form The form.
   * @param {!Array<!Object>} rows Its live responses, as read from the sheet.
   */
  function keepTeamNumbers_(form, rows) {
    if (!TeamsService.isTeamForm(form)) return;
    var top = ResponsesRepository.maxTeamNumber(form);
    var stored = numberTeams_(rows, top).filter(function (r) {
      return r._row;
    });
    if (!stored.length) return;
    var sh = ResponsesRepository.responsesSheet(form);
    Table.ensureHeaders(sh, ResponsesRepository.RESPONSE_COLS);
    var column = sh.getRange(
      2,
      ResponsesRepository.RESPONSE_COLS.indexOf("number") + 1,
      sh.getLastRow() - 1,
      1,
    );
    var values = column.getValues();
    stored.forEach(function (r) {
      values[r._row - 2][0] = String(r.number);
    });
    column.setNumberFormat("@").setValues(values);
    ResponsesRepository.clearCache(form);
  }

  /**
   * Orders two teams by their number.
   *
   * @param {!Object} a A team.
   * @param {!Object} b Another team.
   * @return {number} Below zero when `a` comes first.
   */
  function byTeamNumber_(a, b) {
    return a.number - b.number;
  }

  return {
    numberedResponses: numberedResponses_,
    byTeamNumber: byTeamNumber_,
    keepTeamNumbers: keepTeamNumbers_,
  };
})();
