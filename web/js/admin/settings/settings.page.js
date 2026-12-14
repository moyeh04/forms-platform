/**
 * The settings page of a form: everything an admin can change without
 * touching code, in three tabs. Questions and Timetable are work areas;
 * Setup holds the folded settings. Each panel is drawn by its own part;
 * this page loads the form, places the panels and keeps the save bar.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var ui = App.ui;
  var h = ui.h;
  var icon = ui.icon;

  /** Which sections are open, by form id, so saves keep folds open. */
  var opened = {};

  /**
   * Loads a form and builds its settings state.
   * @param {string} slug The form.
   * @param {function(!Object)=} onFresh Optional background SWR update hook.
   * @return {!Promise<!Object>} The settings page state.
   */
  async function load(slug, onFresh) {
    return A.settingsState(
      await A.call("admin.forms.get", { id: slug }, onFresh ? { onFresh } : undefined),
      slug,
    );
  }

  /**
   * Tells whether a reservation offers no day yet.
   * @param {!Object} f The form.
   * @return {boolean} True when it has no day.
   */
  function noDays(f) {
    return !f.slots.days.length;
  }

  /**
   * Keeps whether a section is open.
   * @param {!Object} open Open sections by title.
   * @param {string} title The section.
   * @param {boolean} isOpen Whether it is open now.
   */
  function remember(open, title, isOpen) {
    open[title] = isOpen;
  }

  /**
   * Draws the panel that deletes the form.
   * @param {!Object} f The form.
   * @return {!Element} The panel.
   */
  function dangerPanel(f) {
    var btn = h(
      "button",
      {
        type: "button",
        class: "btn btn-danger",
        name: "delete-form",
        onclick: () => A.deleteForm(f, () => (window.location.hash = "#/")),
      },
      icon("trash", A.ICON_SIZE.LINE),
      "Delete form",
    );
    var panel = A.panel(
      "Delete this form",
      "The link stops working and the form leaves the dashboard. Its Google" +
        " Sheet moves to the Drive trash for 30 days. To stop new" +
        " registrations but keep everything, set the status to Closed or" +
        " Archived instead.",
      btn,
    );
    panel.classList.add("danger-zone");
    return panel;
  }

  /**
   * Draws the panels of a reservation: its teammates and its timetable.
   *
   * @param {!Object} s The settings page, which keeps them.
   * @param {boolean} linked True when linked live to a parent registration form.
   */
  function reservationPanels(s, linked) {
    if (!linked && s.members) s.teammates = A.teammatesPanel(s);
    s.timetable = A.timetable(s.f, s.res.taken, { today: s.res.today, clockNow: s.res.clockNow });
    s.timetablePanel = A.panel(
      "Timetable",
      "Choose the days, set the hours once, and check the result. Students" +
        " see taken slots crossed out.",
      s.timetable.node,
    );
    s.timetablePanel.summary = s.timetable.summary;
  }

  /**
   * Draws every panel and puts them in their tabs. Linked key-booked
   * reservations omit the redundant Questions tab and show a live-link card.
   * @param {!Object} s The settings page, which keeps the panels.
   * @return {!Array<!Object>} Tabs with `id`, `label`, `panels`, optional `alert`.
   */
  function buildTabs(s) {
    var linked = !!(s.isReservation && s.f.keyBooking?.enabled);
    var [general, who] = [A.generalPanel(s), linked ? null : A.whoPanel(s)];
    s.keyBookingPanel = s.isReservation ? A.keyBookingPanel(s) : null;
    var size = (s.size = s.hasSize ? A.teamSizePanels(s) : null) || {};
    var [editKey, limits, emails] = [A.editKeyPanel(s), A.limitsPanel(s), A.emailsPanel(s)];
    s.editKeyPanel = editKey;
    s.questionsPanel = linked ? null : A.questionsPanel(s);
    if (s.isReservation) reservationPanels(s, linked);
    var review = A.reviewPanel(s);
    var progress = s.f.type === FormType.TEAM_REGISTRATION ? A.progressPanel(s) : null;
    s.marksPanel = s.isReservation ? A.marksPanel(s) : null;
    var ov = A.controlsOverview(s, {
      general,
      editKey,
      emails,
      review,
      progress,
      alerts: size.alertsPanel,
      marks: s.marksPanel,
    });
    s.refreshControls = ov.refresh;
    var setup = [A.linkedBanner(s), ov, general, who, editKey, emails, limits];
    setup.push(size.alertsPanel, review, progress, s.marksPanel, dangerPanel(s.f));
    var qTab = linked
      ? null
      : {
          id: "questions",
          label: "Questions",
          panels: [s.questionsPanel, size.sizePanel, s.teammates?.panel],
        };
    var tTab = s.timetablePanel
      ? {
          id: "timetable",
          label: "Timetable",
          panels: [A.linkedBanner(s), s.timetablePanel, s.keyBookingPanel],
          alert: noDays.bind(null, s.f),
        }
      : null;
    return [qTab, tTab, { id: "settings", label: "Setup", panels: setup }].filter(Boolean);
  }

  /**
   * Links each panel to its tab, pins work areas open, and restores open folds.
   * @param {!Object} s Settings state (`tabs`; sets `sections`).
   */
  function placePanels(s) {
    s.sections = [];
    s.tabs.forEach(function (tab) {
      tab.panels = tab.panels.filter(Boolean);
      tab.panels.forEach((n) => (n.tab = tab));
      s.sections = s.sections.concat(tab.panels);
    });
    if (s.questionsPanel) s.questionsPanel.pin();
    if (s.timetablePanel) s.timetablePanel.pin();
    opened[s.f.id] = opened[s.f.id] || {};
    var open = opened[s.f.id];
    s.sections.forEach(function (n) {
      if (n.pinned) return;
      n.setOpen(!!open[n.panelTitle]);
      n.onToggle = remember.bind(null, open, n.panelTitle);
    });
  }

  /**
   * Shows a tab and redraws the tab bar without reloading the page.
   * @param {!Object} s The settings page: `tabs`, `sections`, `tabBar`.
   * @param {!Object} tab The tab.
   */
  function show(s, tab) {
    s.sections.forEach(function (n) {
      n.hidden = n.tab !== tab;
    });
    var alerts = s.tabs.filter((x) => x.alert?.()).map((x) => x.id);
    ui.clear(s.tabBar);
    s.tabBar.appendChild(
      A.formTabs(
        s.f,
        tab.id,
        function (id) {
          var next = s.tabs.find((x) => x.id === id);
          if (!next) return false;
          A.setHash("#/f/" + encodeURIComponent(s.slug) + "/" + id);
          showTab(s, next);
          return true;
        },
        alerts,
      ),
    );
  }

  /**
   * Re-mounts settings with an updated saved form returned by the server.
   * @param {!Element} mount Where the page goes.
   * @param {!Object} s Current settings state.
   * @param {!Object} form Saved form returned by `admin.forms.update`.
   */
  function applySavedForm(mount, s, form) {
    var nextRes = Object.assign({}, s.res, { form: form });
    A.seed("admin.forms.get", { id: form.slug }, nextRes);
    mountSettings(mount, A.settingsState(nextRes, form.slug), s.activeTab, s.ref);
  }

  /**
   * Restores the last saved snapshot in place without a network reload.
   * @param {!Element} mount Where the page goes.
   * @param {!Object} s Current settings state.
   */
  function discardEdits(mount, s) {
    var prev = JSON.parse(s.savedSnapshot);
    prev.form.status = s.f.status;
    prev.form.updatedAt = s.f.updatedAt;
    mountSettings(mount, A.settingsState(prev, prev.form.slug), s.activeTab, s.ref);
  }

  /**
   * Shows a tab and records its id on `s` so saves stay on the same tab.
   * @param {!Object} s Settings state.
   * @param {!Object} tab Tab descriptor.
   */
  function showTab(s, tab) {
    s.activeTab = tab.id;
    show(s, tab);
  }

  /**
   * Renders the settings panels and save bar into `mount` from a loaded
   * settings state `s`, wiring debounced `input` and immediate `change`/`click`
   * dirty checks.
   * @param {!Element} mount Where the page goes.
   * @param {!Object} s Settings state.
   * @param {string=} activeTab The tab to show.
   * @param {!Object=} ref Mutable holder tracking the latest mounted state.
   */
  function mountSettings(mount, s, activeTab, ref) {
    if (ref) ref.s = s;
    s.ref = ref || null;
    s.activeTab = activeTab;
    s.savedSnapshot = JSON.stringify(s.res);
    s.applySaved = applySavedForm.bind(null, mount, s);
    s.discard = discardEdits.bind(null, mount, s);
    ui.clear(mount);
    var host = h("div");
    s.tabs = buildTabs(s);
    placePanels(s);
    s.tabBar = h("div");
    s.show = showTab.bind(null, s);
    var bar = A.saveBar(s);
    var head = A.formHead(s.f, {
      onStatusSaved: (f) => (
        (s.f.status = f.status),
        (s.f.updatedAt = f.updatedAt),
        s.refreshControls?.()
      ),
      onCategorySaved: (f) => (
        A.applyHeaderCategory(s, f, host),
        s.refreshControls?.(),
        bar.refresh()
      ),
    });
    host.appendChild(head);
    host.addEventListener("input", bar.schedule);
    host.addEventListener("change", bar.refresh);
    host.addEventListener("click", bar.refresh);
    host.appendChild(s.tabBar);
    s.sections.forEach((n) => host.appendChild(n));
    host.appendChild(bar.node);
    mount.appendChild(host);
    s.show(s.tabs.find((tab) => tab.id === activeTab) || s.tabs[s.tabs.length - 1]);
    bar.refresh();
  }

  /**
   * Draws the settings page of a form, applying background SWR updates only
   * while the page has no unsaved edits (checked synchronously) or open dialog.
   * @param {!Element} mount Where the page goes.
   * @param {string} slug The form.
   * @param {string=} startTab The tab to open; Setup when absent.
   * @return {!Promise} Settles once it is drawn.
   */
  A.views.settings = async function (mount, slug, startTab) {
    var ref = { s: null };
    var initial = await load(slug, function (fresh) {
      var cur = ref.s;
      if (!cur || !mount.isConnected || A.unsaved) return;
      if (document.querySelector("dialog[open], details.more[open]")) return;
      if (JSON.stringify(A.settingsPatch(cur)) !== cur.saved) return;
      if (JSON.stringify(fresh) === cur.savedSnapshot) return;
      mountSettings(mount, A.settingsState(fresh, slug), cur.activeTab || startTab, ref);
    });
    if (!mount.isConnected) return;
    await App.loadChunk("timetable");
    if (!mount.isConnected) return;
    mountSettings(mount, initial, startTab, ref);
  };
})(window.App);
