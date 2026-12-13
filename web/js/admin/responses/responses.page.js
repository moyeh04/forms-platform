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
    var tip = "Leaders and members. A student code is counted once.";
    p.stats.append(
      stat(p.all.length, "Total"),
      stat(Rules.countPeople(p.form, p.all), "People", { title: tip, dataset: { stat: "people" } }),
    );
    A.SUB_STATUSES.forEach((st) => {
      var n = p.all.filter((s) => s.status === st).length;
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
        onclick: () => {
          p.state.tab = tab;
          paintTabs(p);
        },
      },
      text,
    );
  }

  /**
   * Draws the filtered submissions for the form's type.
   * @param {!Object} p The page.
   * @return {!Element} The list or empty state.
   */
  function list(p) {
    var rows = p.filtered();
    if (!rows.length) {
      var empty = "No submissions yet. Share the form link to start collecting.";
      return h("div", { class: "empty" }, p.all.length ? "Nothing matches that search." : empty);
    }
    if (p.form.type === FormType.RESERVATION) return R.bookings(p.form, rows, p);
    if (p.form.type === FormType.WHATSAPP_REGISTRATION) return R.registrations(p.form, rows, p);
    if (p.state.view === "progress" && Rules.progressOn(p.form)) return R.progressBoard(p, rows);
    return R.teams(p.form, rows, p);
  }

  /**
   * Redraws only the filtered list without rebuilding needs-you warnings.
   * @param {!Object} p The page.
   */
  function paintList(p) {
    if (App.printSheet) App.printSheet.reset();
    if (R.hasMatching(p.form) && p.state.tab === "matching") return;
    ui.clear(p.listBox);
    p.listBox.appendChild(list(p));
  }

  /**
   * Switches between cached WhatsApp matching and the registrations list.
   * @param {!Object} p The page.
   */
  function paintTabs(p) {
    if (App.printSheet) App.printSheet.reset();
    if (!R.hasMatching(p.form)) {
      p.stats.hidden = p.needsBox.hidden = p.listBox.hidden = false;
      paintList(p);
      return;
    }
    ui.clear(p.tabsBox);
    var bar = h("div", { class: "actions responses-tabs", role: "tablist" });
    bar.append(tabButton(p, "matching", "Match WhatsApp requests"));
    bar.append(tabButton(p, "list", "All registrations"));
    p.tabsBox.appendChild(bar);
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
    if (wasEmpty !== !p.all.length && p.toolbar?.isConnected) p.toolbar.replaceWith(R.toolbar(p));
    paintStats(p);
    R.paintNeeds(p);
  }

  /**
   * Invalidates cached WhatsApp matching state after an edit in All registrations.
   * @param {!Object} p The page.
   */
  function invalidateMatching(p) {
    p.matchState = null;
    p.seedMatching = null;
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
    p.all = p.all.filter((x) => x.id !== s.id);
    p.transfers = p.transfers.filter((t) => t.from !== s.ref && t.to !== s.ref);
    invalidateMatching(p);
    repaintAllMeta(p, wasEmpty);
    paintList(p);
  }

  /**
   * Applies a fresh `admin.submissions` payload onto a mounted page `p`.
   * @param {!Object} p The page.
   * @param {!Object} subRes The `admin.submissions` response.
   */
  function applyResponse(p, subRes) {
    var wasEmpty = p.all.length === 0;
    p.snap = JSON.stringify(subRes);
    if (subRes.form) {
      p.form = subRes.form;
      if (p.head?.isConnected) {
        var next = A.formHead(p.form);
        p.head.replaceWith(next);
        p.head = next;
      }
    }
    p.all = subRes.submissions || [];
    p.transfers = subRes.transfers || [];
    invalidateMatching(p);
    p.seedMatching = subRes.matching || null;
    R.indexAll(p.form, p.all);
    repaintAllMeta(p, wasEmpty);
    paintTabs(p);
  }

  /**
   * Reloads submissions in place using `admin.submissions`.
   * @param {!Object} p The page.
   * @return {!Promise} Settles once repainted.
   */
  async function reloadInPlace(p) {
    try {
      applyResponse(p, await A.call("admin.submissions", { slug: p.form.slug }, { force: true }));
    } catch (e) {
      A.fail(e);
    }
  }

  /**
   * Applies background SWR only when no dialog, progress popover, or active
   * WhatsApp matching edit/selection is open.
   * @param {?Object} p The page.
   * @param {!Object} fresh Fresh `admin.submissions` response.
   */
  function onFreshResponse(p, fresh) {
    if (!p?.content.isConnected) return;
    if (document.querySelector("dialog[open], details.more[open]")) return;
    if (p.matchState?.note || p.matchState?.sel) return;
    if (p.matchBox.querySelector('[name="paste"]')?.value.trim()) return;
    if (JSON.stringify(fresh) !== p.snap) applyResponse(p, fresh);
  }

  /**
   * Builds the page state object from the form and `admin.submissions` answer.
   * @param {!Object} form The form.
   * @param {!Object} subRes The `admin.submissions` payload.
   * @return {!Object} Initialized page state.
   */
  function makePage(form, subRes) {
    var p = {
      form,
      all: subRes.submissions || [],
      transfers: subRes.transfers || [],
      seedMatching: subRes.matching || null,
      snap: JSON.stringify(subRes),
      tabsBox: h("div"),
      needsBox: h("div"),
      listBox: h("div"),
      matchBox: h("div"),
      stats: h("div", { class: "stats" }),
      boardView: {},
      matchState: null,
      state: {
        q: "",
        status: "all",
        tab: R.hasMatching(form) ? "matching" : "list",
        view: App.progress.savedView(form.slug),
      },
    };
    p.content = h("div", null, p.tabsBox, p.needsBox, p.listBox, p.matchBox);
    return Object.assign(p, {
      paint: paintList.bind(null, p),
      refreshNeeds: R.paintNeeds.bind(null, p),
      onStatusChange: onStatusChange.bind(null, p),
      onReviewChange: invalidateMatching.bind(null, p),
      syncSubmissions: syncSubmissions.bind(null, p),
      onDelete: onDelete.bind(null, p),
      reload: reloadInPlace.bind(null, p),
      filtered: () => R.filtered(p.form, p.all, p.state),
    });
  }

  /**
   * Draws the Responses page, using `form` and `matching` returned inline by
   * `admin.submissions` and refreshing seamlessly when background SWR finishes.
   * @param {!Element} mount Where the page goes.
   * @param {string} slug The form.
   * @return {!Promise} Settles once drawn.
   */
  A.views.responses = async function (mount, slug) {
    var p = null;
    var subRes = await A.call(
      "admin.submissions",
      { slug: slug },
      { onFresh: (f) => onFreshResponse(p, f) },
    );
    if (!mount.isConnected) return;
    var form = subRes.form || (await A.call("admin.forms.get", { id: slug })).form;
    if (!mount.isConnected) return;
    p = makePage(form, subRes);
    p.head = A.formHead(p.form);
    R.indexAll(p.form, p.all);
    R.bindPrint(p);
    ui.clear(mount);
    mount.append(p.head, A.formTabs(p.form, "responses"), p.stats, R.toolbar(p), p.content);
    paintStats(p);
    R.paintNeeds(p);
    paintTabs(p);
  };
})(window.App);
