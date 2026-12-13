/**
 * Progress board controller shared by the admin dashboard and instructor page:
 * breakpoint/print listener registry, state labels, view switcher, and board
 * host delegating rendering/patching to `progress-table.view.js` and
 * `progress-phone.view.js`.
 */
(function (App) {
  "use strict";

  var ui = App.ui;
  var h = ui.h;
  App.progress = App.progress || {};
  var P = App.progress;

  /** Where the tab keeps whether a form shows Teams or Progress. */
  var VIEW_KEY = "progress-view:";
  /** Viewport media query matching the phone progress layout in progress.css. */
  var PHONE_MEDIA = "(max-width: 900px)";

  var phoneMedia = null;
  var printListening = false;
  var printing = false;
  var activeBoards = [];

  /** Prunes disconnected progress boards from the shared listener registry. */
  function pruneBoards() {
    activeBoards = activeBoards.filter((entry) => entry.node.isConnected);
  }

  /** Repaints every connected board after a breakpoint or print transition. */
  function repaintBoards() {
    pruneBoards();
    activeBoards.forEach((entry) => entry.paint());
  }

  /**
   * Returns the shared phone-breakpoint `MediaQueryList`, wiring one module-
   * level change listener and shared print listeners on first use.
   * @return {?MediaQueryList} The media query list, or null.
   */
  function ensureListeners() {
    if (!phoneMedia && typeof window.matchMedia === "function") {
      phoneMedia = window.matchMedia(PHONE_MEDIA);
      if (phoneMedia?.addEventListener) phoneMedia.addEventListener("change", repaintBoards);
    }
    if (!printListening && typeof window.addEventListener === "function") {
      printListening = true;
      window.addEventListener("beforeprint", function () {
        printing = true;
        repaintBoards();
      });
      window.addEventListener("afterprint", function () {
        printing = false;
        repaintBoards();
      });
    }
    return phoneMedia;
  }

  /** The progress states in order, with their display words. */
  P.STATES = [
    [ProgressState.NOT_YET, "Not yet"],
    [ProgressState.SUBMITTED, "Submitted"],
    [ProgressState.DISCUSSED, "Discussed"],
  ];

  /**
   * Finds the first element matching `selector` whose `dataset[attr]` equals `value`.
   * @param {!Element} root Container to search.
   * @param {string} selector Base CSS selector.
   * @param {string} attr Dataset key.
   * @param {string} value Expected dataset string.
   * @return {?Element} Matching element, or null.
   */
  P.byData = function (root, selector, attr, value) {
    return (
      Array.from(root.querySelectorAll(selector)).find((el) => el.dataset[attr] === value) || null
    );
  };

  /**
   * Gives the word of a progress state.
   * @param {string} s State id.
   * @return {string} Display word.
   */
  P.word = function (s) {
    return P.STATES.find((x) => x[0] === s)[1];
  };

  /**
   * Formats an ISO timestamp as "14 Oct".
   * @param {string} iso ISO timestamp string.
   * @return {string} Day and short month, or ''.
   */
  P.day = function (iso) {
    return iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "";
  };

  /**
   * Reads whether a form showed Teams or Progress last in this tab.
   * @param {string} slug Form slug.
   * @return {string} `'progress'` or `'teams'`.
   */
  P.savedView = function (slug) {
    return App.storage.sessionGet(VIEW_KEY + slug) || "teams";
  };

  /**
   * Draws the Teams | Progress segmented switch; the choice is kept per tab.
   * @param {string} slug Form slug.
   * @param {string} view `'teams'` or `'progress'`.
   * @param {function(string)} pick Callback when switched.
   * @return {!Element} Segmented control.
   */
  P.viewSwitch = function (slug, view, pick) {
    return ui.segmented({
      items: [
        ["teams", "Teams"],
        ["progress", "Progress"],
      ],
      value: view,
      label: "Show",
      namePrefix: "view-",
      onPick: function (v) {
        App.storage.sessionSet(VIEW_KEY + slug, v);
        pick(v);
      },
    });
  };

  /**
   * Wraps milestones into a minimal form shape for Rules progress helpers.
   * @param {!Array<!Object>} milestones Form milestones.
   * @return {!Object} Minimal team registration object.
   */
  P.formOf = function (milestones) {
    return { type: FormType.TEAM_REGISTRATION, progress: { milestones } };
  };

  /**
   * Formats how many milestones a team has discussed ("3 of 6 discussed").
   * @param {!Array<!Object>} milestones Milestones list.
   * @param {?Object} progress Team marks.
   * @return {string} Formatted count.
   */
  P.countText = function (milestones, progress) {
    var c = Rules.progressCount(P.formOf(milestones), progress);
    return c.discussed + " of " + c.total + " discussed";
  };

  /**
   * Counts how many teams have discussed a milestone.
   * @param {!Array<!Object>} teams Teams array.
   * @param {string} id Milestone id.
   * @return {number} Discussed count.
   */
  P.discussedBy = function (teams, id) {
    return teams.filter((t) => Rules.markOf(t.progress, id).s === ProgressState.DISCUSSED).length;
  };

  /**
   * Opens the milestone mark dialog, lazily loading the `marks` chunk if needed.
   * @param {!Object} b Board state.
   * @param {!Object} team Team row.
   * @param {!Object} m Milestone object.
   * @return {!Promise|undefined} Chunk load promise when lazy-loading.
   */
  P.openMark = function (b, team, m) {
    if (P.open) return void P.open(b, team, m);
    return App.loadChunk?.("marks")
      ?.then(() => P.open?.(b, team, m))
      ?.catch(() => ui.toast("Could not open progress editor. Try again.", "err"));
  };

  /**
   * Saves a progress change, lazily loading the `marks` chunk if needed.
   * @param {!Object} b Board state.
   * @param {!Object} team Team row.
   * @param {string} id Milestone id.
   * @param {!Object} change Progress delta.
   * @return {!Promise|undefined} Save promise.
   */
  P.saveChange = function (b, team, id, change) {
    if (P.change) return P.change(b, team, id, change);
    return App.loadChunk?.("marks")
      ?.then(() => P.change?.(b, team, id, change))
      ?.catch(() => ui.toast("Could not save progress. Try again.", "err"));
  };

  /**
   * Draws the progress board for the active viewport breakpoint and patches
   * individual cells or phone lines in place after each mark.
   * @param {!Object} o Board config (`milestones`, `teams`, `canMark`, `save`, `view`).
   * @return {!Element} Board root element.
   */
  P.board = function (o) {
    App.loadChunk?.("marks")?.catch(() => {});
    var b = Object.assign({ queue: {}, view: {} }, o);
    var node = h("div", { class: "progress-board" });
    b.node = node;
    var mq = ensureListeners();
    pruneBoards();

    /**
     * Says whether the phone layout should render right now.
     * @return {boolean} True on narrow viewports outside print mode.
     */
    function isPhone() {
      return !printing && !!mq?.matches;
    }

    /** Draws the active desktop or phone view from current team marks. */
    b.paint = function () {
      ui.clear(node);
      if (!b.teams.length) {
        node.appendChild(ui.empty("No teams to show."));
        return;
      }
      node.appendChild(isPhone() ? P.renderPhone(b) : P.renderTable(b));
    };

    /**
     * Updates one team and milestone in place, falling back to full paint.
     * @param {!Object} team Updated team.
     * @param {string} milestoneId Updated milestone id.
     */
    b.patch = function (team, milestoneId) {
      if (!b.teams.length) {
        b.paint();
        return;
      }
      var ok = (isPhone() ? P.patchPhone : P.patchDesktop)(b, node, team, milestoneId);
      if (!ok) b.paint();
    };

    activeBoards.push({ node, paint: b.paint });
    b.paint();
    return node;
  };
})(window.App);
