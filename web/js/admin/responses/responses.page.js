/**
 * Admin responses: tinted blocks by team, day, or registration. Search updates
 * only the list container while keeping stats, warnings, and matching intact.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var R = A.responses;
  var ui = App.ui;
  var h = ui.h;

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
        "aria-selected": String(on),
        name: "tab-" + tab,
        onclick: () => ((p.state.tab = tab), paintTabs(p)),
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
    if (p.parentForm && p.state.bookingTab === "unbooked") {
      return R.unbooked(p.form, R.filterUnbooked(p.unbooked || [], p.state.q), p);
    }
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
    bar.append(
      tabButton(p, "matching", "Match WhatsApp requests"),
      tabButton(p, "list", "All registrations"),
    );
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
    R.syncBookingToolbar(p);
    R.paintStats(p);
    R.paintNeeds(p);
  }

  /**
   * Invalidates cached WhatsApp matching state after an edit in All registrations.
   * @param {!Object} p The page.
   */
  function invalidateMatching(p) {
    p.matchState = p.seedMatching = null;
    ui.clear(p.matchBox);
  }

  /**
   * Updates stats and filtered rows in place after a status change.
   * @param {!Object} p The page.
   */
  function onStatusChange(p) {
    if (p.matchState) invalidateMatching(p);
    R.paintStats(p);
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
   * Removes a deleted submission in place (and refreshes unbooked teams when linked).
   * @param {!Object} p The page.
   * @param {!Object} s The deleted submission.
   */
  function onDelete(p, s) {
    var wasEmpty = !p.all.length;
    p.all = p.all.filter((x) => x.id !== s.id);
    p.transfers = p.transfers.filter((t) => t.from !== s.ref && t.to !== s.ref);
    invalidateMatching(p);
    repaintAllMeta(p, wasEmpty);
    paintList(p);
    if (p.parentForm) void reloadInPlace(p);
  }

  /**
   * Applies a fresh `admin.submissions` payload onto a mounted page `p`.
   * @param {!Object} p The page.
   * @param {!Object} subRes The `admin.submissions` response.
   */
  function applyResponse(p, subRes) {
    var wasEmpty = !p.all.length;
    p.rawRes = subRes;
    p.snap = R.responseSnap(subRes);
    if (subRes.form) {
      p.form = subRes.form;
      if (p.head?.isConnected) {
        var next = A.formHead(p.form);
        p.head.replaceWith(next);
        p.head = next;
      }
    }
    p.all = subRes.submissions || [];
    p.unbooked = Array.isArray(subRes.unbooked) ? subRes.unbooked : null;
    p.parentForm = subRes.parentForm || null;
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
   * Applies background SWR when no dialog or active matching edit is open.
   * @param {?Object} p The page.
   * @param {!Object} fresh Fresh `admin.submissions` response.
   */
  function onFresh(p, fresh) {
    if (!p?.content.isConnected || document.querySelector("dialog[open], details.more[open]")) {
      return;
    }
    if (p.matchState?.note || p.matchState?.sel) return;
    if (p.matchBox.querySelector('[name="paste"]')?.value.trim()) return;
    if (R.responseSnap(fresh) !== p.snap) applyResponse(p, fresh);
  }

  /**
   * Builds the page state object from the form and `admin.submissions` answer.
   * @param {!Object} form The form.
   * @param {!Object} subRes The `admin.submissions` payload.
   * @return {!Object} Initialized page state.
   */
  function makePage(form, subRes) {
    var [tabsBox, needsBox, listBox, matchBox] = [h("div"), h("div"), h("div"), h("div")];
    var p = {
      form,
      all: subRes.submissions || [],
      unbooked: Array.isArray(subRes.unbooked) ? subRes.unbooked : null,
      parentForm: subRes.parentForm || null,
      transfers: subRes.transfers || [],
      seedMatching: subRes.matching || null,
      rawRes: subRes,
      snap: R.responseSnap(subRes),
      tabsBox,
      needsBox,
      listBox,
      matchBox,
      stats: h("div", { class: "stats" }),
      boardView: {},
      matchState: null,
      content: h("div", null, tabsBox, needsBox, listBox, matchBox),
      state: {
        q: "",
        status: "all",
        bookingTab: "booked",
        tab: R.hasMatching(form) ? "matching" : "list",
        view: App.progress.savedView(form.slug),
      },
    };
    return Object.assign(p, {
      paint: paintList.bind(null, p),
      refreshNeeds: R.paintNeeds.bind(null, p),
      onStatusChange: onStatusChange.bind(null, p),
      onReviewChange: invalidateMatching.bind(null, p),
      syncSubmissions: syncSubmissions.bind(null, p),
      onDelete: onDelete.bind(null, p),
      onBooked: R.applyBooked.bind(null, p, repaintAllMeta),
      syncSnap: () => (p.snap = R.responseSnap(p.rawRes)),
      reload: reloadInPlace.bind(null, p),
      filtered: () => R.filtered(p.form, p.all, p.state),
    });
  }

  /**
   * Draws the Responses page using inline `form`/`matching` and SWR updates.
   * @param {!Element} mount Where the page goes.
   * @param {string} slug The form.
   * @return {!Promise} Settles once drawn.
   */
  A.views.responses = async function (mount, slug) {
    var p = null;
    var subRes = await A.call("admin.submissions", { slug }, { onFresh: (f) => onFresh(p, f) });
    if (!mount.isConnected) return;
    var form = subRes.form || (await A.call("admin.forms.get", { id: slug })).form;
    if (!mount.isConnected) return;
    p = makePage(form, subRes);
    p.head = A.formHead(p.form);
    R.indexAll(p.form, p.all);
    R.bindPrint(p);
    ui.clear(mount);
    mount.append(p.head, A.formTabs(p.form, "responses"), p.stats, R.toolbar(p), p.content);
    R.paintStats(p);
    R.paintNeeds(p);
    paintTabs(p);
  };
})(window.App);
