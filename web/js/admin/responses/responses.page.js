/**
 * Admin responses. Every team, day, or registration is its own block with a
 * tint and a heavy border, matching the Google Sheet. Search filtering updates
 * only the list container while keeping stats, cached needs-attention warnings,
 * and WhatsApp matching state intact.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var R = A.responses;
  var Rules = window.Rules;
  var ui = App.ui;
  var h = ui.h;

  /**
   * Draws one number of the stats line.
   * @param {number} n The number.
   * @param {string} label What it counts.
   * @param {!Object=} attrs More attributes.
   * @return {!Element} The stat.
   */
  function stat(n, label, attrs) {
    return h("span", Object.assign({ class: "stat" }, attrs), h("b", null, String(n)), label);
  }

  /**
   * Draws the stats line: total, people, and each status in use.
   * @param {!Object} p The page.
   */
  function paintStats(p) {
    ui.clear(p.stats);
    p.stats.append(
      stat(p.all.length, "Total"),
      stat(Rules.countPeople(p.form, p.all), "People", {
        title: "Leaders and members. A student code is counted once.",
        dataset: { stat: "people" },
      }),
    );
    A.SUB_STATUSES.forEach(function (st) {
      var n = p.all.filter(function (s) {
        return s.status === st;
      }).length;
      if (n) p.stats.appendChild(stat(n, A.SUB_LABEL[st]));
    });
  }

  /**
   * Draws a tab of a form with WhatsApp matching.
   * @param {!Object} p The page.
   * @param {string} tab matching or list.
   * @param {string} text Label text.
   * @return {!Element} The tab button.
   */
  function tabButton(p, tab, text) {
    var on = p.state.tab === tab;
    return h(
      "button",
      {
        type: "button",
        class: "btn sm " + (on ? "btn-primary" : "btn-quiet"),
        role: "tab",
        "aria-selected": on ? "true" : "false",
        name: "tab-" + tab,
        onclick: function () {
          p.state.tab = tab;
          paintTabs(p);
        },
      },
      text,
    );
  }

  /**
   * Draws the progress board of the teams shown.
   * @param {!Object} p The page.
   * @param {!Array<!Object>} rows Teams shown.
   * @return {!Element} The board.
   */
  function progressBoard(p, rows) {
    return App.progress.board({
      milestones: Rules.milestonesOf(p.form),
      teams: rows.slice().sort(function (a, b) {
        return a.number - b.number;
      }),
      canMark: true,
      view: p.boardView,
      save: function (team, id, change, baseAt) {
        var req = { slug: p.form.slug, submissionId: team.id, milestone: id, baseAt: baseAt };
        return A.call("admin.progress.mark", Object.assign(req, change)).then(function (out) {
          return out.progress;
        });
      },
    });
  }

  /**
   * Draws the filtered submissions for the form's type.
   * @param {!Object} p The page.
   * @return {!Element} The list or empty state.
   */
  function list(p) {
    var rows = p.filtered();
    if (!rows.length) {
      var msg = p.all.length
        ? "Nothing matches that search."
        : "No submissions yet. Share the form link to start collecting.";
      return h("div", { class: "empty" }, msg);
    }
    if (p.form.type === FormType.RESERVATION) return R.bookings(p.form, rows, p);
    if (p.form.type === FormType.WHATSAPP_REGISTRATION) return R.registrations(p.form, rows, p);
    if (p.state.view === "progress" && Rules.progressOn(p.form)) return progressBoard(p, rows);
    return R.teams(p.form, rows, p);
  }

  /**
   * Redraws only the filtered list without rebuilding needs-you warnings.
   * @param {!Object} p The page.
   */
  function paintList(p) {
    if (R.hasMatching(p.form) && p.state.tab === "matching") return;
    ui.clear(p.listBox);
    p.listBox.appendChild(list(p));
  }

  /**
   * Switches between cached WhatsApp matching and the registrations list.
   * @param {!Object} p The page.
   */
  function paintTabs(p) {
    if (!R.hasMatching(p.form)) {
      p.stats.hidden = p.needsBox.hidden = p.listBox.hidden = false;
      paintList(p);
      return;
    }
    ui.clear(p.tabsBox);
    p.tabsBox.appendChild(
      h(
        "div",
        { class: "actions", style: { marginBottom: "14px" }, role: "tablist" },
        tabButton(p, "matching", "Match WhatsApp requests"),
        tabButton(p, "list", "All registrations"),
      ),
    );
    var isMatch = p.state.tab === "matching";
    p.stats.hidden = p.needsBox.hidden = p.listBox.hidden = isMatch;
    p.matchBox.hidden = !isMatch;
    if (isMatch) void R.matching(p.form, p.matchBox, p);
    else paintList(p);
  }

  /**
   * Updates stats, warnings, and toolbar after a list count or content change.
   * @param {!Object} p The page.
   * @param {boolean} wasEmpty Whether `p.all` was empty before the update.
   */
  function repaintAllMeta(p, wasEmpty) {
    if (wasEmpty !== (p.all.length === 0) && p.toolbar?.isConnected) {
      p.toolbar.replaceWith(R.toolbar(p));
    }
    paintStats(p);
    R.paintNeeds(p);
  }

  /**
   * Invalidates cached WhatsApp matching state after an edit in All registrations.
   * @param {!Object} p The page.
   */
  function invalidateMatching(p) {
    p.matchState = null;
    ui.clear(p.matchBox);
  }

  /**
   * Updates stats and filtered rows in place after a status change.
   * @param {!Object} p The page.
   */
  function onStatusChange(p) {
    if (p.matchState) invalidateMatching(p);
    paintStats(p);
    if (p.state.status !== "all") paintList(p);
  }

  /**
   * Syncs fresh submissions loaded by WhatsApp matching back into `p.all`.
   * @param {!Object} p The page.
   * @param {!Array<!Object>} subs Updated submission rows.
   */
  function syncSubmissions(p, subs) {
    if (!Array.isArray(subs)) return;
    var wasEmpty = p.all.length === 0;
    p.all = subs;
    R.indexAll(p.form, p.all);
    repaintAllMeta(p, wasEmpty);
    if (p.state.tab !== "matching") paintList(p);
  }

  /**
   * Removes a deleted submission in place without a full reload.
   * @param {!Object} p The page.
   * @param {!Object} s The deleted submission.
   */
  function onDelete(p, s) {
    var wasEmpty = p.all.length === 0;
    p.all = p.all.filter(function (x) {
      return x.id !== s.id;
    });
    p.transfers = p.transfers.filter(function (t) {
      return t.from !== s.ref && t.to !== s.ref;
    });
    invalidateMatching(p);
    repaintAllMeta(p, wasEmpty);
    paintList(p);
  }

  /**
   * Reloads submissions in place using `admin.submissions`.
   * @param {!Object} p The page.
   * @return {!Promise} Settles once repainted.
   */
  async function reloadInPlace(p) {
    var wasEmpty = p.all.length === 0;
    var subRes;
    try {
      subRes = await A.call("admin.submissions", { slug: p.form.slug }, { force: true });
    } catch (e) {
      A.fail(e);
      return;
    }
    if (subRes.form) p.form = subRes.form;
    p.all = subRes.submissions || [];
    p.transfers = subRes.transfers || [];
    invalidateMatching(p);
    R.indexAll(p.form, p.all);
    repaintAllMeta(p, wasEmpty);
    paintTabs(p);
  }

  /**
   * Returns the filtered submissions for page `p`.
   * @param {!Object} p The page.
   * @return {!Array<!Object>} Filtered submissions.
   */
  function filteredOf(p) {
    return R.filtered(p.form, p.all, p.state);
  }

  /**
   * Draws the Responses page, using `res.form` from `admin.submissions` and
   * falling back to `admin.forms.get` only when absent.
   * @param {!Element} mount Where the page goes.
   * @param {string} slug The form.
   * @return {!Promise} Settles once drawn.
   */
  A.views.responses = async function (mount, slug) {
    var subRes = await A.call("admin.submissions", { slug: slug });
    var form = subRes.form || (await A.call("admin.forms.get", { id: slug })).form;
    var p = {
      form,
      all: subRes.submissions || [],
      transfers: subRes.transfers || [],
      tabsBox: h("div"),
      needsBox: h("div"),
      listBox: h("div"),
      matchBox: h("div"),
      stats: h("div", { class: "stats" }),
      boardView: {},
      matchState: null,
    };
    p.content = h("div", null, p.tabsBox, p.needsBox, p.listBox, p.matchBox);
    p.state = {
      q: "",
      status: "all",
      tab: R.hasMatching(p.form) ? "matching" : "list",
      view: App.progress.savedView(p.form.slug),
    };
    Object.assign(p, {
      paint: paintList.bind(null, p),
      refreshNeeds: R.paintNeeds.bind(null, p),
      onStatusChange: onStatusChange.bind(null, p),
      onReviewChange: invalidateMatching.bind(null, p),
      syncSubmissions: syncSubmissions.bind(null, p),
      onDelete: onDelete.bind(null, p),
      reload: reloadInPlace.bind(null, p),
      filtered: filteredOf.bind(null, p),
    });
    R.indexAll(p.form, p.all);
    ui.clear(mount);
    var head = [A.formHead(p.form), A.formTabs(p.form, "responses"), p.stats, R.toolbar(p)];
    mount.append(...head, p.content);
    paintStats(p);
    R.paintNeeds(p);
    paintTabs(p);
  };
})(window.App);
